/**
 * `useWalletBalances` — React Query ⇄ wallet store bridge.
 *
 * Subscribes to per-wallet `useQueries` results and mirrors lifecycle status
 * (`pending` → `loading` → `success` | `error`) plus successful payloads back
 * into the Zustand `walletStore`. Call this exactly ONCE at the top of
 * `<App />` so the bridge is mounted while the app is alive.
 *
 * ## DataLoader-style batcher
 *
 *   Each wallet still owns its own React Query entry (so status / retry /
 *   error tracking remains per-wallet). The query function does NOT call
 *   Alchemy directly — instead it pushes its address into a module-scoped
 *   pending batch and waits. A 50ms debounce window collects every queryFn
 *   call from the same render tick, then issues ONE call to
 *   `fetchPortfoliosForWallets` that resolves all pending promises.
 *
 *   Result: N wallets → 1 (or ⌈N/3⌉ batched) Alchemy request instead of N.
 *
 * ## Why a fingerprint dep, not the result/wallet arrays
 *
 *   - `wallets` gets a fresh array identity on every `updateWallet` call.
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
 */

import { useEffect } from 'react'
import { useQueries } from '@tanstack/react-query'

import { useWalletStore } from '@/stores/walletStore'
import { fetchPortfoliosForWallets } from '@/lib/portfolioClient'
import { AlchemyError } from '@/lib/alchemyClient'
import type { Address, NetworkData } from '@/types'

// ---------------------------------------------------------------------------
// Batcher (module-scoped)
// ---------------------------------------------------------------------------

interface PendingRequest {
  address: Address
  resolve: (data: NetworkData[]) => void
  reject: (err: unknown) => void
}

let pendingBatch: PendingRequest[] = []
let batchTimer: ReturnType<typeof setTimeout> | null = null
let currentApiKey = ''

/** ms window during which concurrent queryFn calls coalesce into one batch. */
const BATCH_WINDOW_MS = 50

/**
 * Schedule `address` for inclusion in the next batched Alchemy call. Returns
 * a promise that resolves with this wallet's `NetworkData[]` once the batch
 * fires.
 *
 * If `apiKey` changes mid-batch (e.g. user edited their key while a fetch
 * was pending), the existing pending requests are rejected with a retriable
 * error so React Query will refetch them under the new key.
 */
export function scheduleBatch(args: {
  address: Address
  apiKey: string
  signal?: AbortSignal
}): Promise<NetworkData[]> {
  // Defensive: if a different key arrives mid-batch, drain the existing
  // batch with an error rather than mixing keys in one request.
  if (currentApiKey && currentApiKey !== args.apiKey) {
    const drained = pendingBatch
    pendingBatch = []
    if (batchTimer) {
      clearTimeout(batchTimer)
      batchTimer = null
    }
    const err = new Error('API key changed during batch')
    for (const req of drained) req.reject(err)
  }
  currentApiKey = args.apiKey

  return new Promise<NetworkData[]>((resolve, reject) => {
    const entry: PendingRequest = {
      address: args.address,
      resolve,
      reject,
    }
    pendingBatch.push(entry)

    if (args.signal) {
      args.signal.addEventListener(
        'abort',
        () => {
          reject(args.signal?.reason ?? new Error('aborted'))
        },
        { once: true },
      )
    }

    if (!batchTimer) {
      batchTimer = setTimeout(() => {
        void flushBatch()
      }, BATCH_WINDOW_MS)
    }
  })
}

async function flushBatch(): Promise<void> {
  const batch = pendingBatch
  pendingBatch = []
  batchTimer = null
  if (batch.length === 0) {
    currentApiKey = ''
    return
  }

  const apiKey = currentApiKey
  currentApiKey = ''

  try {
    const result = await fetchPortfoliosForWallets({
      addresses: batch.map((b) => b.address),
      apiKey,
    })
    for (const req of batch) {
      const data = result.get(req.address.toLowerCase()) ?? []
      req.resolve(data)
    }
  } catch (err) {
    for (const req of batch) req.reject(err)
  }
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useWalletBalances(): void {
  const wallets = useWalletStore((s) => s.wallets)
  const apiKey = useWalletStore((s) => s.apiKey)

  const results = useQueries({
    queries: wallets.map((wallet) => ({
      queryKey: [
        'wallet-portfolio',
        wallet.address,
        apiKey,
        wallet.retryNonce,
      ] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        scheduleBatch({ address: wallet.address, apiKey, signal }),
      enabled: Boolean(apiKey) && wallet.status === 'pending',
      staleTime: Infinity,
      gcTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnMount: false,
      refetchOnReconnect: false,
      retry: (failureCount: number, error: unknown) => {
        if (failureCount >= 3) return false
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
