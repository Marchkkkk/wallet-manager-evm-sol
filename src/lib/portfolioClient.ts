/**
 * Multi-provider portfolio orchestrator.
 *
 * Fans out to both Moralis and Alchemy in parallel, then concatenates their
 * per-chain `NetworkData` results into a single array. Neither provider can
 * break the other: both are wrapped in `Promise.allSettled`, and a missing
 * API key on either side degrades to "empty NetworkData entries for those
 * chains" rather than throwing.
 */

import type { Address, NetworkData } from '@/types'
import {
  ALCHEMY_CHAINS,
  MORALIS_CHAINS,
  type Chain,
} from '@/lib/chains'
import { fetchAlchemyAllChains } from '@/lib/alchemyClient'
import { fetchWalletAllChains } from '@/lib/moralisClient'

export interface ApiKeys {
  /** Moralis Web3 Data API key — covers 20 chains. */
  moralisApiKey: string
  /**
   * Alchemy Portfolio API key — covers Alchemy-only chains (currently ZKsync
   * Era). Semantically optional: if empty, Alchemy chains return empty
   * `NetworkData` entries but are still present in the output.
   */
  alchemyApiKey: string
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

function emptyMoralisNetworks(): NetworkData[] {
  return MORALIS_CHAINS.map((c) => emptyNetworkData(c))
}

function emptyAlchemyNetworks(): NetworkData[] {
  return ALCHEMY_CHAINS.map((c) => emptyNetworkData(c))
}

/**
 * Fetch the full cross-provider portfolio for a single wallet.
 *
 * Output ordering: all Moralis chains first (in the order declared in
 * `chains.ts`), then all Alchemy chains. Callers that need a specific UI
 * ordering should re-sort.
 */
export async function fetchWalletPortfolio(args: {
  address: Address
  apiKeys: ApiKeys
  signal?: AbortSignal
}): Promise<NetworkData[]> {
  const { address, apiKeys, signal } = args
  const moralisKey = apiKeys.moralisApiKey.trim()
  const alchemyKey = apiKeys.alchemyApiKey.trim()

  const moralisPromise: Promise<NetworkData[]> =
    moralisKey === ''
      ? Promise.resolve(emptyMoralisNetworks())
      : fetchWalletAllChains({ address, apiKey: moralisKey, signal })

  const alchemyPromise: Promise<NetworkData[]> =
    alchemyKey === ''
      ? Promise.resolve(emptyAlchemyNetworks())
      : fetchAlchemyAllChains({ address, apiKey: alchemyKey, signal })

  const [moralisResult, alchemyResult] = await Promise.allSettled([
    moralisPromise,
    alchemyPromise,
  ])

  const moralisData =
    moralisResult.status === 'fulfilled'
      ? moralisResult.value
      : emptyMoralisNetworks()
  const alchemyData =
    alchemyResult.status === 'fulfilled'
      ? alchemyResult.value
      : emptyAlchemyNetworks()

  return [...moralisData, ...alchemyData]
}
