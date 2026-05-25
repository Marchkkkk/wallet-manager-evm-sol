import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { Address, Wallet } from '@/types'
import { parseBulkInput } from '@/lib/address'
import {
  clearAll as clearVault,
  hasKey,
  removeKey,
  setKey,
} from '@/lib/pkVault'

/**
 * Persistent state slice. ONLY `apiKey` (Alchemy) and the slim
 * `{ address, label }` projection of `wallets` are written to localStorage —
 * see `partialize` below. Everything else is transient and reset on
 * rehydrate.
 *
 * Phase A: private keys are NEVER persisted. Their existence is reflected
 * in the transient `canSign` flag, which is recomputed (false) on every
 * rehydrate.
 */
export interface WalletState {
  /** Alchemy Portfolio API key (covers all 12 supported chains). */
  apiKey: string
  wallets: Wallet[]
}

export interface WalletActions {
  setApiKey: (key: string) => void
  clearApiKey: () => void

  /**
   * Parse free-form input (comma/whitespace/newline separated), validate,
   * dedupe against both the input itself AND the existing store
   * (case-insensitive), and append the survivors as fresh wallets in the
   * `pending` state.
   *
   * Tokens can be either EVM addresses (0x + 40 hex) or private keys
   * (0x + 64 hex). PKs are derived to their address via viem and stored
   * in the in-memory `pkVault`; the resulting wallet has `canSign: true`.
   *
   * If an incoming PK matches an existing view-only wallet, that wallet
   * is UPGRADED in place — its `canSign` flips to true and its key lands
   * in the vault. Upgrades count towards `signable` so the toast can be
   * informative even when nothing is "added".
   */
  addWallets: (input: string) => {
    added: number
    skipped: number
    invalid: number
    /** Of the surviving entries, how many ended up signable (PK-backed). */
    signable: number
  }

  removeWallet: (address: Address) => void
  clearAllWallets: () => void

  /** Reset a wallet to `pending`, clear its error, and bump `retryNonce`. */
  retryWallet: (address: Address) => void

  /** Bridge entry-point for the React-Query → store sync. Shallow merges `patch`. */
  updateWallet: (address: Address, patch: Partial<Wallet>) => void
}

export type WalletStore = WalletState & WalletActions

/** Subset of `Wallet` that is actually written to localStorage. */
interface PersistedWallet {
  address: Address
  label?: string
}

/** Shape of `partialize(state)` — what gets serialized. */
interface PersistedWalletState {
  apiKey: string
  wallets: PersistedWallet[]
}

const STORAGE_KEY = 'evm-wallet-manager:v1'
const STORAGE_VERSION = 4

/** Factory for a fresh wallet entry — every transient field set to its zero value. */
const createFreshWallet = (
  address: Address,
  label?: string,
  canSign = false,
): Wallet => ({
  address,
  label,
  status: 'pending',
  data: null,
  totalUsd: 0,
  error: undefined,
  retryNonce: 0,
  canSign,
})

function normalizeWallets(maybeWallets: unknown): PersistedWallet[] {
  if (!Array.isArray(maybeWallets)) return []
  const out: PersistedWallet[] = []
  for (const item of maybeWallets) {
    if (item !== null && typeof item === 'object' && 'address' in item) {
      const w = item as { address?: unknown; label?: unknown }
      if (typeof w.address === 'string') {
        const entry: PersistedWallet = { address: w.address as Address }
        if (typeof w.label === 'string') entry.label = w.label
        out.push(entry)
      }
    }
  }
  return out
}

/**
 * Migration:
 *   - v1 (legacy): `{ apiKey: <moralis>, wallets }` — Moralis is gone.
 *     We DROP the old key (forces the user to enter an Alchemy key) and
 *     keep the wallets.
 *   - v2: `{ apiKey: <moralis>, alchemyApiKey: <alchemy>, wallets }` — keep
 *     `alchemyApiKey` as the new `apiKey`.
 *   - v3: pass through (current persisted shape is `{ apiKey, wallets:[{address,label?}] }`).
 *   - v4 (current): identical persisted shape — `canSign` is a TRANSIENT
 *     field, so v3 payloads upgrade losslessly. The bump only encodes that
 *     consumers now expect `canSign: false` on every rehydrated wallet.
 */
function migrate(
  persisted: unknown,
  version: number,
): PersistedWalletState {
  if (persisted === null || typeof persisted !== 'object') {
    return { apiKey: '', wallets: [] }
  }
  const ps = persisted as {
    apiKey?: unknown
    alchemyApiKey?: unknown
    wallets?: unknown
  }

  if (version <= 1) {
    // Pre-Alchemy era — wipe the Moralis key.
    return { apiKey: '', wallets: normalizeWallets(ps.wallets) }
  }
  if (version === 2) {
    // The Alchemy key becomes the (only) apiKey now.
    return {
      apiKey:
        typeof ps.alchemyApiKey === 'string' ? ps.alchemyApiKey : '',
      wallets: normalizeWallets(ps.wallets),
    }
  }
  // v3 → v4: no shape change, canSign rebuilt by onRehydrateStorage.
  return {
    apiKey: typeof ps.apiKey === 'string' ? ps.apiKey : '',
    wallets: normalizeWallets(ps.wallets),
  }
}

export const useWalletStore = create<WalletStore>()(
  persist(
    (set) => ({
      apiKey: '',
      wallets: [],

      setApiKey: (key) => set({ apiKey: key }),
      clearApiKey: () => set({ apiKey: '' }),

      addWallets: (input) => {
        const { entries, invalid, duplicates } = parseBulkInput(input)

        let added = 0
        let crossStoreDupes = 0
        let signable = 0

        set((state) => {
          const existingByLower = new Map(
            state.wallets.map((w) => [w.address.toLowerCase(), w]),
          )
          const upgradedAddresses = new Set<string>()
          const toAppend: Wallet[] = []

          for (const entry of entries) {
            const key = entry.address.toLowerCase()
            const existing = existingByLower.get(key)

            if (existing) {
              crossStoreDupes += 1
              // Upgrade view-only → signable if a PK was just provided.
              if (entry.privateKey !== null && !existing.canSign) {
                setKey(entry.address, entry.privateKey)
                upgradedAddresses.add(key)
                signable += 1
              }
              continue
            }

            if (entry.privateKey !== null) {
              setKey(entry.address, entry.privateKey)
              signable += 1
            }
            toAppend.push(
              createFreshWallet(
                entry.address,
                undefined,
                entry.privateKey !== null,
              ),
            )
            existingByLower.set(key, toAppend[toAppend.length - 1] as Wallet)
            added += 1
          }

          const needsUpgradeApply = upgradedAddresses.size > 0
          if (toAppend.length === 0 && !needsUpgradeApply) return state

          // Re-mirror canSign for any wallet whose key is in the vault but
          // whose flag is still false (covers both this-call upgrades and
          // any externally-set keys — e.g. tests).
          const nextWallets = needsUpgradeApply
            ? state.wallets.map((w): Wallet => {
                if (hasKey(w.address) && !w.canSign) {
                  return { ...w, canSign: true }
                }
                return w
              })
            : state.wallets

          return { wallets: [...nextWallets, ...toAppend] }
        })

        return {
          added,
          skipped: duplicates + crossStoreDupes,
          invalid: invalid.length,
          signable,
        }
      },

      removeWallet: (address) => {
        const lower = address.toLowerCase()
        set((state) => {
          const target = state.wallets.find(
            (w) => w.address.toLowerCase() === lower,
          )
          if (target) removeKey(target.address)
          return {
            wallets: state.wallets.filter(
              (w) => w.address.toLowerCase() !== lower,
            ),
          }
        })
      },

      clearAllWallets: () => {
        clearVault()
        set({ wallets: [] })
      },

      retryWallet: (address) => {
        const lower = address.toLowerCase()
        set((state) => ({
          wallets: state.wallets.map((w): Wallet =>
            w.address.toLowerCase() === lower
              ? {
                  ...w,
                  status: 'pending',
                  error: undefined,
                  retryNonce: w.retryNonce + 1,
                  data: null,
                  totalUsd: 0,
                }
              : w,
          ),
        }))
      },

      updateWallet: (address, patch) => {
        const lower = address.toLowerCase()
        set((state) => ({
          wallets: state.wallets.map((w): Wallet =>
            w.address.toLowerCase() === lower ? { ...w, ...patch } : w,
          ),
        }))
      },
    }),
    {
      name: STORAGE_KEY,
      version: STORAGE_VERSION,
      storage: createJSONStorage<PersistedWalletState>(() => localStorage),
      partialize: (state): PersistedWalletState => ({
        apiKey: state.apiKey,
        wallets: state.wallets.map((w) => ({
          address: w.address,
          label: w.label,
        })),
      }),
      migrate,
      /**
       * After persisted JSON is shallow-merged into the live store, the
       * wallets carry ONLY `{ address, label }` (per `partialize`). We
       * rebuild each entry so every transient field is back at its zero
       * value — crucially, `canSign` is forced to `false` because the
       * in-memory pkVault is empty after a reload.
       */
      onRehydrateStorage: () => (state, error) => {
        if (error) return
        if (!state) return
        state.wallets = state.wallets.map((w) =>
          createFreshWallet(w.address, w.label, false),
        )
      },
    },
  ),
)
