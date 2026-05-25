/**
 * Portfolio fetch orchestrator.
 *
 * Thin wrapper over the Alchemy Portfolio API + a localStorage TTL cache.
 * The cache key is `${apiKeyHash}|${address.toLowerCase()}` so different
 * keys don't share entries and the raw secret never appears in storage.
 *
 * Single-wallet vs multi-wallet:
 *   - `fetchWalletPortfolio` is the public single-wallet entry; useful for
 *     ad-hoc / one-off calls. Uses the cache.
 *   - `fetchPortfoliosForWallets` is the multi-wallet variant the
 *     DataLoader-style batcher in `useWalletBalances` calls. It cache-checks
 *     every address first and only hits Alchemy for the uncached ones.
 */

import type { Address, NetworkData } from '@/types'
import { CHAINS, type Chain } from '@/lib/chains'
import { fetchPortfolioForWallets } from '@/lib/alchemyClient'
import { cacheGet, cacheSet } from '@/lib/cache'

/**
 * Cache TTL for portfolio responses. 90s ≫ a hard reload but well short of
 * "stale data" for token balances.
 */
export const CACHE_TTL_MS = 90_000

/**
 * Build a cache key. We never put the raw API key into storage — we hash it
 * via FNV-1a so collisions between different keys are vanishingly unlikely
 * while leaking nothing useful to an attacker with storage access.
 */
function fnv1a(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

function makeKey(apiKey: string, address: string): string {
  return `${fnv1a(apiKey)}|${address.toLowerCase()}`
}

function emptyNetworkData(chain: Chain): NetworkData {
  return {
    chainSlug: chain.slug,
    chainName: chain.name,
    chainHex: chain.hex,
    tokens: [],
    totalUsd: 0,
  }
}

function buildEmptySkeleton(): NetworkData[] {
  return CHAINS.map((c) => emptyNetworkData(c))
}

/**
 * Multi-wallet portfolio fetch with cache. Cache-checks every address;
 * makes a single batched Alchemy call (with auto-pagination) for any
 * remaining cache misses; writes successes back into the cache.
 *
 * Auth failures (401/403) bubble out as `AlchemyError`. Per-batch transient
 * failures inside Alchemy are swallowed and surface as the empty 12-entry
 * skeleton for the affected wallets.
 */
export async function fetchPortfoliosForWallets(args: {
  addresses: Address[]
  apiKey: string
  signal?: AbortSignal
}): Promise<Map<string, NetworkData[]>> {
  const { addresses, apiKey, signal } = args
  const out = new Map<string, NetworkData[]>()
  if (addresses.length === 0) return out

  // 1. Resolve cache hits.
  const misses: Address[] = []
  for (const addr of addresses) {
    const lower = addr.toLowerCase()
    const cached = cacheGet<NetworkData[]>(makeKey(apiKey, lower), CACHE_TTL_MS)
    if (cached) {
      out.set(lower, cached)
    } else {
      misses.push(addr)
    }
  }

  // 2. Fetch the misses (if any).
  if (misses.length > 0) {
    const fetched = await fetchPortfolioForWallets({
      addresses: misses,
      apiKey,
      signal,
    })

    for (const addr of misses) {
      const lower = addr.toLowerCase()
      const data = fetched.get(lower) ?? buildEmptySkeleton()
      out.set(lower, data)
      cacheSet<NetworkData[]>(makeKey(apiKey, lower), data)
    }
  }

  return out
}

/**
 * Single-wallet portfolio fetch with cache. Delegates to
 * `fetchPortfoliosForWallets` so the cache + auth-error semantics stay
 * identical.
 */
export async function fetchWalletPortfolio(args: {
  address: Address
  apiKey: string
  signal?: AbortSignal
}): Promise<NetworkData[]> {
  const { address, apiKey, signal } = args
  const result = await fetchPortfoliosForWallets({
    addresses: [address],
    apiKey,
    signal,
  })
  return result.get(address.toLowerCase()) ?? buildEmptySkeleton()
}
