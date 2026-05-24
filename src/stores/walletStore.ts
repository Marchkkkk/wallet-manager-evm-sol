import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { Address, Wallet } from '@/types'
import { dedupeAndValidate, parseBulkAddresses } from '@/lib/address'

/**
 * Persistent state slice. ONLY `apiKey` (Moralis), `alchemyApiKey` (Alchemy),
 * and the slim `{ address, label }` projection of `wallets` are written to
 * localStorage — see `partialize` below. Everything else is transient and
 * reset on rehydrate.
 */
export interface WalletState {
  /** Moralis Web3 Data API key (covers 20 chains). */
  apiKey: string
  /** Alchemy Portfolio API key (covers ZKsync Era / future Alchemy-only chains). */
  alchemyApiKey: string
  wallets: Wallet[]
}

export interface WalletActions {
  setApiKey: (key: string) => void
  clearApiKey: () => void

  setAlchemyApiKey: (key: string) => void
  clearAlchemyApiKey: () => void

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
  alchemyApiKey: string
  wallets: PersistedWallet[]
}

const STORAGE_KEY = 'evm-wallet-manager:v1'
const STORAGE_VERSION = 2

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

/**
 * v1 → v2 migration: introduces the `alchemyApiKey` field. Any pre-existing
 * persisted shape (or unexpected shape) is normalized into the v2 contract
 * with `alchemyApiKey: ''`.
 */
function migrate(
  persisted: unknown,
  _version: number,
): PersistedWalletState {
  if (persisted !== null && typeof persisted === 'object') {
    const ps = persisted as Partial<PersistedWalletState> & {
      wallets?: unknown
    }
    return {
      apiKey: typeof ps.apiKey === 'string' ? ps.apiKey : '',
      alchemyApiKey:
        typeof ps.alchemyApiKey === 'string' ? ps.alchemyApiKey : '',
      wallets: Array.isArray(ps.wallets)
        ? (ps.wallets as PersistedWallet[])
        : [],
    }
  }
  return { apiKey: '', alchemyApiKey: '', wallets: [] }
}

export const useWalletStore = create<WalletStore>()(
  persist(
    (set) => ({
      apiKey: '',
      alchemyApiKey: '',
      wallets: [],

      setApiKey: (key) => set({ apiKey: key }),
      clearApiKey: () => set({ apiKey: '' }),

      setAlchemyApiKey: (key) => set({ alchemyApiKey: key }),
      clearAlchemyApiKey: () => set({ alchemyApiKey: '' }),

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
        alchemyApiKey: state.alchemyApiKey,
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
