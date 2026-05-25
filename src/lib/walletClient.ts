/**
 * viem `PublicClient` / `WalletClient` factory, one per (chain × API key).
 *
 * Why a factory?
 *   - viem clients hold connection state and we don't want to re-build the
 *     `http()` transport on every call.
 *   - The RPC URL embeds the Alchemy API key, so rotating the key MUST
 *     invalidate the cache. Cache keys include the key for that reason.
 *
 * Why no `pkVault` import?
 *   - This file deliberately stays PK-agnostic. Callers that already have
 *     an `Account` (which exists because `pkVault.withKey` handed them
 *     `privateKeyToAccount(pk)`) can ask for a wallet client. The private
 *     key never enters this module's surface area — see `txSender.ts` for
 *     the signing flows that wrap `withKey`.
 *
 * Cache eviction:
 *   - {@link resetClientCache} is exported for tests and for the future
 *     "rotate Alchemy key" UI action. We don't auto-evict on apiKey change
 *     because the cache key already includes the apiKey — rotating just
 *     produces a fresh entry; the stale one is GC'd eventually.
 */

import type { Account, PublicClient, WalletClient } from 'viem'
import { createPublicClient, createWalletClient, http } from 'viem'

import type { ChainSlug } from '@/lib/chains'
import { chainBySlug } from '@/lib/chains'
import { VIEM_CHAIN_MAP } from '@/lib/viemChains'

/**
 * Build the canonical Alchemy RPC URL for a given chain + apiKey.
 *
 * Format: `https://${alchemyNetwork}.g.alchemy.com/v2/${apiKey}`.
 * Note that the Portfolio Data API uses a *different* host
 * (`api.g.alchemy.com`); this one is the JSON-RPC node host.
 */
export function getAlchemyRpcUrl(slug: ChainSlug, alchemyApiKey: string): string {
  const chain = chainBySlug[slug]
  if (!chain) throw new Error(`Unsupported chain: ${slug}`)
  return `https://${chain.alchemyNetwork}.g.alchemy.com/v2/${alchemyApiKey}`
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

const publicCache = new Map<string, PublicClient>()
const walletCache = new Map<string, WalletClient>()

function assertApiKey(alchemyApiKey: string): void {
  if (typeof alchemyApiKey !== 'string' || alchemyApiKey.trim() === '') {
    throw new Error('Alchemy API key required')
  }
}

function assertChain(slug: ChainSlug): void {
  if (!VIEM_CHAIN_MAP[slug]) {
    throw new Error(`Unsupported chain: ${slug}`)
  }
}

/**
 * Get (or build + memoize) a read-only `PublicClient` for `(slug, apiKey)`.
 *
 * Cache key: `${slug}|${apiKey}` — account identity does NOT affect reads.
 *
 * @throws if `alchemyApiKey` is empty/whitespace
 * @throws if `slug` isn't in {@link VIEM_CHAIN_MAP}
 */
export function getPublicClient(
  slug: ChainSlug,
  alchemyApiKey: string,
): PublicClient {
  assertApiKey(alchemyApiKey)
  assertChain(slug)

  const cacheKey = `${slug}|${alchemyApiKey}`
  const hit = publicCache.get(cacheKey)
  if (hit) return hit

  const chain = VIEM_CHAIN_MAP[slug]
  const url = getAlchemyRpcUrl(slug, alchemyApiKey)
  const client = createPublicClient({
    chain,
    transport: http(url),
  })
  publicCache.set(cacheKey, client)
  return client
}

/**
 * Get (or build + memoize) a `WalletClient` for `(slug, apiKey, account)`.
 *
 * Cache key includes `account.address` because viem binds the account at
 * client-creation time (so two different signers must produce two clients).
 *
 * @throws if `alchemyApiKey` is empty/whitespace
 * @throws if `slug` isn't in {@link VIEM_CHAIN_MAP}
 */
export function getWalletClient(
  slug: ChainSlug,
  alchemyApiKey: string,
  account: Account,
): WalletClient {
  assertApiKey(alchemyApiKey)
  assertChain(slug)

  const cacheKey = `${slug}|${alchemyApiKey}|${account.address.toLowerCase()}`
  const hit = walletCache.get(cacheKey)
  if (hit) return hit

  const chain = VIEM_CHAIN_MAP[slug]
  const url = getAlchemyRpcUrl(slug, alchemyApiKey)
  const client = createWalletClient({
    chain,
    account,
    transport: http(url),
  })
  walletCache.set(cacheKey, client)
  return client
}

/**
 * Drop every cached `PublicClient` / `WalletClient`. Used by tests for
 * isolation and by the (future) "rotate Alchemy key" UI to make sure no
 * downstream caller sees a stale client.
 */
export function resetClientCache(): void {
  publicCache.clear()
  walletCache.clear()
}
