import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { Address, Wallet } from '@/types'
import { dedupeAndValidate, parseBulkAddresses } from '@/lib/address'

/**
 * Persistent state slice. ONLY `apiKey` (Alchemy) and the slim
 * `{ address, label }` projection of `wallets` are written to localStorage —
 * see `partialize` below. Everything else is transient and reset on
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
   */
  addWallets: (input: string) => { added: number; skipped: number; invalid: number }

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
const STORAGE_VERSION = 3

/** Factory for a fresh wallet entry — every transient field set to its zero value. */
const createFreshWallet = (address: Address, label?: string): Wallet => ({
  address,
  label,
  status: 'pending',
  data: null,
  totalUsd: 0,
  error: undefined,
  retryNonce: 0,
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
 *   - v3 (current): pass through.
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
  // v3+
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
        const tokens = parseBulkAddresses(input)
        const { valid, invalid, duplicates } = dedupeAndValidate(tokens)

        let added = 0
        let crossStoreDupes = 0

        set((state) => {
          const existingLower = new Set(
            state.wallets.map((w) => w.address.toLowerCase()),
          )
          const toAppend: Wallet[] = []
          for (const addr of valid) {
            const key = addr.toLowerCase()
            if (existingLower.has(key)) {
              crossStoreDupes += 1
              continue
            }
            existingLower.add(key)
            toAppend.push(createFreshWallet(addr))
            added += 1
          }
          if (toAppend.length === 0) return state
          return { wallets: [...state.wallets, ...toAppend] }
        })

        return {
          added,
          skipped: duplicates + crossStoreDupes,
          invalid: invalid.length,
        }
      },

      removeWallet: (address) => {
        const lower = address.toLowerCase()
        set((state) => ({
          wallets: state.wallets.filter(
            (w) => w.address.toLowerCase() !== lower,
          ),
        }))
      },

      clearAllWallets: () => set({ wallets: [] }),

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
       * wallets carry ONLY `{ address, label }` (per `partialize`). We rebuild
       * each entry so every transient field is back at its zero value before
       * any subscriber reads the rehydrated state.
       */
      onRehydrateStorage: () => (state, error) => {
        if (error) return
        if (!state) return
        state.wallets = state.wallets.map((w) =>
          createFreshWallet(w.address, w.label),
        )
      },
    },
  ),
)
