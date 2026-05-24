/**
 * `useWalletBalances` — React Query ⇄ wallet store bridge.
 *
 * Subscribes to per-wallet `useQueries` results and mirrors lifecycle status
 * (`pending` → `loading` → `success` | `error`) plus successful payloads back
 * into the Zustand `walletStore`. Call this exactly ONCE at the top of
 * `<App />` so the bridge is mounted while the app is alive.
 *
 * ## Why a fingerprint dep, not the result/wallet arrays
 *
 *   - `wallets` gets a fresh array identity on every `updateWallet` call
 *     (Zustand re-emits an immutable slice).
 *   - `results` gets a fresh array identity on every render.
 *   Putting either in the effect dep array causes the effect to re-fire on
 *   every render, which itself calls `updateWallet`, which produces another
 *   render. Classic infinite loop.
 *
 *   Instead, we derive a stable string fingerprint of the per-query
 *   `${status}/${fetchStatus}` and depend on THAT. The fingerprint changes
 *   only when an actual lifecycle transition occurs — exactly when the bridge
 *   has work to do.
 *
 * ## Why `useWalletStore.getState()` inside the effect
 *
 *   The captured `wallets` closure might be one render stale by the time the
 *   effect runs (e.g. another component dispatched a `removeWallet` between
 *   render and effect). Reading `getState()` inside the effect always sees
 *   the latest store snapshot, so every `updateWallet` patch is applied to
 *   the live wallet — never a ghost.
 *
 * ## Invariants
 *
 *   1. `updateWallet` is only called when status NEEDS to change
 *      (`w.status !== newStatus`). Re-running the effect with unchanged state
 *      produces zero store writes.
 *   2. `wallets` / `results` arrays NEVER appear in the effect dep array.
 *   3. Empty `apiKey` ⇒ every query is `enabled: false` ⇒ no fetches, no
 *      store writes.
 *   4. `gcTime: Infinity` + `staleTime: Infinity` ⇒ a wallet that has reached
 *      `success`/`error` will never be silently refetched. The only path back
 *      to `pending` is `retryWallet` (which bumps `retryNonce`, changing the
 *      queryKey).
 */

import { useEffect } from 'react'
import { useQueries } from '@tanstack/react-query'

import { useWalletStore } from '@/stores/walletStore'
import { fetchWalletPortfolio } from '@/lib/portfolioClient'
import { MoralisError } from '@/lib/moralisClient'
import { AlchemyError } from '@/lib/alchemyClient'

export function useWalletBalances(): void {
  const wallets = useWalletStore((s) => s.wallets)
  const apiKey = useWalletStore((s) => s.apiKey)
  const alchemyApiKey = useWalletStore((s) => s.alchemyApiKey)

  const results = useQueries({
    queries: wallets.map((wallet) => ({
      queryKey: [
        'wallet-balances',
        wallet.address,
        apiKey,
        alchemyApiKey,
        wallet.retryNonce,
      ] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchWalletPortfolio({
          address: wallet.address,
          apiKeys: { moralisApiKey: apiKey, alchemyApiKey: alchemyApiKey },
          signal,
        }),
      enabled: Boolean(apiKey) && wallet.status === 'pending',
      staleTime: Infinity,
      gcTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnMount: false,
      refetchOnReconnect: false,
      retry: (failureCount: number, error: unknown) => {
        if (failureCount >= 3) return false
        if (error instanceof MoralisError && error.isRateLimit) return true
        if (error instanceof AlchemyError && error.isRateLimit) return true
        return false
      },
      retryDelay: (attempt: number) => Math.min(1000 * 2 ** attempt, 15000),
    })),
  })

  // Stable string derived from per-query lifecycle. Changes ONLY on real
  // status/fetchStatus transitions — not on every render.
  const fingerprint = results
    .map((r) => `${r.status}/${r.fetchStatus}`)
    .join('|')

  useEffect(() => {
    // Read the freshest store snapshot. `wallets` captured at render time may
    // be stale by now if another mutation landed between render and effect.
    const { wallets: currentWallets, updateWallet } =
      useWalletStore.getState()

    results.forEach((r, i) => {
      const w = currentWallets[i]
      if (!w) return

      if (r.isError && r.error instanceof Error && w.status !== 'error') {
        updateWallet(w.address, {
          status: 'error',
          error: r.error.message,
        })
      } else if (r.isSuccess && w.status !== 'success') {
        const data = r.data
        const totalUsd = data.reduce((acc, n) => acc + n.totalUsd, 0)
        updateWallet(w.address, {
          status: 'success',
          data,
          totalUsd,
          error: undefined,
        })
      } else if (r.isFetching && w.status !== 'loading') {
        updateWallet(w.address, {
          status: 'loading',
          error: undefined,
        })
      }
    })
    // `results` is intentionally read but NOT in deps — we depend on the
    // fingerprint string which transitions ONLY when a query actually moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fingerprint])
}
