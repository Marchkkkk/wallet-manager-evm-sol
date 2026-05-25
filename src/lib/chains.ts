/**
 * Supported EVM mainnets, all served by the Alchemy Portfolio API.
 *
 * Slug ↔ name ↔ hex id ↔ Alchemy network slug mapping. Used for:
 *   - building Alchemy multi-network request bodies
 *   - rendering chain names in the UI
 *   - showing filter chips
 *   - selecting viem chain objects (see {@link VIEM_CHAIN_MAP})
 *   - gating 0x swap UI per-chain via {@link Chain.supportsSwap}
 *
 * The Alchemy network slug column is authoritative — Alchemy uses its own
 * naming (e.g. `matic-mainnet`, not `polygon-mainnet`). Do not invent new
 * slugs without verifying server-side.
 *
 * `chainId` is the decimal-form of `hex`, duplicated here so consumers
 * (viem, 0x API) don't have to re-parse on every call.
 *
 * `blockTimeMs` is the *typical* average block time used as a default tx
 * receipt-wait budget (multiplied by ~30 elsewhere). It is NOT used to do
 * anything safety-critical; treat as an SLA hint, not a guarantee.
 *
 * `supportsSwap` reflects whether 0x v2 currently lists the chain. Gnosis,
 * Zora, and ZKsync Era are excluded by 0x as of v2 — verify before adding.
 */

export interface Chain {
  /** Internal slug used by the UI / Zustand store / aggregation key. */
  slug: string
  /** Display name. */
  name: string
  /** Hex chain id (e.g. '0x1'). */
  hex: string
  /** Decimal chain id (matches `parseInt(hex, 16)`). */
  chainId: number
  /** Network slug expected by the Alchemy Portfolio API (e.g. 'matic-mainnet'). */
  alchemyNetwork: string
  /** Native token ticker for this chain (e.g. 'ETH', 'POL', 'BNB'). */
  nativeSymbol: string
  /** Native token display name (e.g. 'Ether', 'Polygon', 'BNB'). */
  nativeName: string
  /** Native token decimals — uniform 18 across our supported set. */
  nativeDecimals: number
  /** Typical block time in milliseconds (used as a receipt-wait budget). */
  blockTimeMs: number
  /** Whether 0x v2 allowance-holder swap is supported on this chain. */
  supportsSwap: boolean
  /** Block-explorer base URL for transaction hashes (e.g. `${explorerUrl}/${hash}`). */
  explorerUrl: string
}

export const CHAINS = [
  { slug: 'eth',         name: 'Ethereum',        hex: '0x1',      chainId: 1,        alchemyNetwork: 'eth-mainnet',    nativeSymbol: 'ETH',  nativeName: 'Ether',     nativeDecimals: 18, blockTimeMs: 12000, supportsSwap: true,  explorerUrl: 'https://etherscan.io/tx' },
  { slug: 'polygon',     name: 'Polygon',         hex: '0x89',     chainId: 137,      alchemyNetwork: 'matic-mainnet',  nativeSymbol: 'POL',  nativeName: 'Polygon',   nativeDecimals: 18, blockTimeMs: 2000,  supportsSwap: true,  explorerUrl: 'https://polygonscan.com/tx' },
  { slug: 'bsc',         name: 'BNB Smart Chain', hex: '0x38',     chainId: 56,       alchemyNetwork: 'bnb-mainnet',    nativeSymbol: 'BNB',  nativeName: 'BNB',       nativeDecimals: 18, blockTimeMs: 3000,  supportsSwap: true,  explorerUrl: 'https://bscscan.com/tx' },
  { slug: 'avalanche',   name: 'Avalanche',       hex: '0xa86a',   chainId: 43114,    alchemyNetwork: 'avax-mainnet',   nativeSymbol: 'AVAX', nativeName: 'Avalanche', nativeDecimals: 18, blockTimeMs: 2000,  supportsSwap: true,  explorerUrl: 'https://snowtrace.io/tx' },
  { slug: 'arbitrum',    name: 'Arbitrum One',    hex: '0xa4b1',   chainId: 42161,    alchemyNetwork: 'arb-mainnet',    nativeSymbol: 'ETH',  nativeName: 'Ether',     nativeDecimals: 18, blockTimeMs: 250,   supportsSwap: true,  explorerUrl: 'https://arbiscan.io/tx' },
  { slug: 'optimism',    name: 'Optimism',        hex: '0xa',      chainId: 10,       alchemyNetwork: 'opt-mainnet',    nativeSymbol: 'ETH',  nativeName: 'Ether',     nativeDecimals: 18, blockTimeMs: 2000,  supportsSwap: true,  explorerUrl: 'https://optimistic.etherscan.io/tx' },
  { slug: 'base',        name: 'Base',            hex: '0x2105',   chainId: 8453,     alchemyNetwork: 'base-mainnet',   nativeSymbol: 'ETH',  nativeName: 'Ether',     nativeDecimals: 18, blockTimeMs: 2000,  supportsSwap: true,  explorerUrl: 'https://basescan.org/tx' },
  { slug: 'linea',       name: 'Linea',           hex: '0xe708',   chainId: 59144,    alchemyNetwork: 'linea-mainnet',  nativeSymbol: 'ETH',  nativeName: 'Ether',     nativeDecimals: 18, blockTimeMs: 12000, supportsSwap: true,  explorerUrl: 'https://lineascan.build/tx' },
  { slug: 'gnosis',      name: 'Gnosis',          hex: '0x64',     chainId: 100,      alchemyNetwork: 'gnosis-mainnet', nativeSymbol: 'xDAI', nativeName: 'xDAI',      nativeDecimals: 18, blockTimeMs: 5000,  supportsSwap: false, explorerUrl: 'https://gnosisscan.io/tx' },
  { slug: 'zora',        name: 'Zora',            hex: '0x76adf1', chainId: 7777777,  alchemyNetwork: 'zora-mainnet',   nativeSymbol: 'ETH',  nativeName: 'Ether',     nativeDecimals: 18, blockTimeMs: 2000,  supportsSwap: false, explorerUrl: 'https://explorer.zora.energy/tx' },
  { slug: 'zksync-era',  name: 'ZKsync Era',      hex: '0x144',    chainId: 324,      alchemyNetwork: 'zksync-mainnet', nativeSymbol: 'ETH',  nativeName: 'Ether',     nativeDecimals: 18, blockTimeMs: 1000,  supportsSwap: false, explorerUrl: 'https://explorer.zksync.io/tx' },
] as const satisfies readonly Chain[]

export type ChainSlug = (typeof CHAINS)[number]['slug']
export type AlchemyNetwork = (typeof CHAINS)[number]['alchemyNetwork']

/** O(1) lookup by internal slug. */
export const chainBySlug: Record<ChainSlug, Chain> = Object.fromEntries(
  CHAINS.map((c) => [c.slug, c]),
) as Record<ChainSlug, Chain>

/** O(1) lookup by Alchemy network slug — used to map API responses back to chains. */
export const chainByAlchemyNetwork: Record<AlchemyNetwork, Chain> =
  Object.fromEntries(
    CHAINS.map((c) => [c.alchemyNetwork, c]),
  ) as Record<AlchemyNetwork, Chain>

export const ALL_CHAIN_SLUGS: readonly ChainSlug[] = CHAINS.map((c) => c.slug)

/** All Alchemy network slugs — the full network list sent on every batched call. */
export const ALCHEMY_NETWORKS: readonly AlchemyNetwork[] = CHAINS.map(
  (c) => c.alchemyNetwork,
)

/** Slugs of chains that 0x v2 supports. Convenience derivative of `Chain.supportsSwap`. */
export const SWAP_SUPPORTED_SLUGS: readonly ChainSlug[] = CHAINS.filter(
  (c) => c.supportsSwap,
).map((c) => c.slug)

/** Sentinel contract address used for native tokens (lowercase). */
export const NATIVE_TOKEN_SENTINEL =
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
