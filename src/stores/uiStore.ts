import { create } from 'zustand'
import type { SortBy } from '@/types'

/** Transient UI state. NOT persisted — recomputed on each session. */
export interface UiState {
  /** Current sort order for the center panel. */
  sortBy: SortBy
  /** Hide tokens whose USD value is zero (or near-zero). */
  hideZeroBalances: boolean
  /** Currently-focused token key (e.g. `${chainSlug}:${contractAddress}`) or null. */
  selectedTokenKey: string | null
  /** Set of chain slugs the user has explicitly *disabled*. Empty = all enabled. */
  disabledChains: Set<string>
  /** Free-text filter for the token list. */
  tokenSearch: string
  /**
   * Whether the API-key dialog is currently force-open from a settings entry
   * point (gear icon). The dialog ALSO auto-opens when the Moralis key is
   * empty — this flag only tracks user-driven opens for editing.
   */
  apiKeyDialogOpen: boolean
}

export interface UiActions {
  setSortBy: (s: SortBy) => void
  setHideZeroBalances: (v: boolean) => void
  selectToken: (key: string | null) => void
  /** Add slug if absent, remove if present. Produces a new Set (immutable update). */
  toggleChain: (slug: string) => void
  /** Re-enable every chain (clear the disabled set). */
  selectAllChains: () => void
  /** Disable every known chain. Caller supplies the full slug list. */
  deselectAllChains: (allSlugs: string[]) => void
  setTokenSearch: (q: string) => void
  /** Imperatively show / hide the API-key dialog. */
  setApiKeyDialogOpen: (open: boolean) => void
}

export const useUiStore = create<UiState & UiActions>((set) => ({
  // --- state ---
  sortBy: 'usd-desc',
  hideZeroBalances: true,
  selectedTokenKey: null,
  disabledChains: new Set<string>(),
  tokenSearch: '',
  apiKeyDialogOpen: false,

  // --- actions ---
  setSortBy: (sortBy) => set({ sortBy }),
  setHideZeroBalances: (hideZeroBalances) => set({ hideZeroBalances }),
  selectToken: (selectedTokenKey) => set({ selectedTokenKey }),
  setTokenSearch: (tokenSearch) => set({ tokenSearch }),
  setApiKeyDialogOpen: (apiKeyDialogOpen) => set({ apiKeyDialogOpen }),

  toggleChain: (slug) =>
    set((state) => {
      const next = new Set(state.disabledChains)
      if (next.has(slug)) {
        next.delete(slug)
      } else {
        next.add(slug)
      }
      return { disabledChains: next }
    }),

  selectAllChains: () => set({ disabledChains: new Set<string>() }),

  deselectAllChains: (allSlugs) =>
    set({ disabledChains: new Set<string>(allSlugs) }),
}))
