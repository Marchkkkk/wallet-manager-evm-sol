/**
 * Supported EVM mainnets, fanned out across TWO portfolio data providers:
 *
 *   - 20 chains via Moralis (`provider: 'moralis'`)
 *   - 1 chain via Alchemy  (`provider: 'alchemy'`) — currently ZKsync Era,
 *     which Moralis does NOT support.
 *
 * Slug ↔ name ↔ hex id mapping. Used for:
 *   - building per-chain provider requests
 *   - rendering chain names in the UI
 *   - showing filter chips
 */

export interface Chain {
  /** Per-chain slug used in the URL/query of the relevant provider. */
  slug: string
  /** Display name. */
  name: string
  /** Hex chain id (e.g. '0x1'). */
  hex: string
  /** Which portfolio data provider serves this chain. */
  provider: 'moralis' | 'alchemy'
  /** For Alchemy chains, the network slug expected in the request body (e.g. 'zksync-mainnet'). */
  alchemyNetwork?: string
}

export const CHAINS = [
  { slug: 'eth',        name: 'Ethereum',         hex: '0x1',     provider: 'moralis' },
  { slug: 'polygon',    name: 'Polygon',          hex: '0x89',    provider: 'moralis' },
  { slug: 'bsc',        name: 'BNB Smart Chain',  hex: '0x38',    provider: 'moralis' },
  { slug: 'avalanche',  name: 'Avalanche',        hex: '0xa86a',  provider: 'moralis' },
  { slug: 'fantom',     name: 'Fantom',           hex: '0xfa',    provider: 'moralis' },
  { slug: 'cronos',     name: 'Cronos',           hex: '0x19',    provider: 'moralis' },
  { slug: 'arbitrum',   name: 'Arbitrum One',     hex: '0xa4b1',  provider: 'moralis' },
  { slug: 'optimism',   name: 'Optimism',         hex: '0xa',     provider: 'moralis' },
  { slug: 'base',       name: 'Base',             hex: '0x2105',  provider: 'moralis' },
  { slug: 'linea',      name: 'Linea',            hex: '0xe708',  provider: 'moralis' },
  { slug: 'gnosis',     name: 'Gnosis',           hex: '0x64',    provider: 'moralis' },
  { slug: 'chiliz',     name: 'Chiliz',           hex: '0x15b38', provider: 'moralis' },
  { slug: 'moonbeam',   name: 'Moonbeam',         hex: '0x504',   provider: 'moralis' },
  { slug: 'moonriver',  name: 'Moonriver',        hex: '0x505',   provider: 'moralis' },
  { slug: 'flow',       name: 'Flow EVM',         hex: '0x2eb',   provider: 'moralis' },
  { slug: 'ronin',      name: 'Ronin',            hex: '0x7e4',   provider: 'moralis' },
  { slug: 'lisk',       name: 'Lisk',             hex: '0x46f',   provider: 'moralis' },
  { slug: 'pulse',      name: 'PulseChain',       hex: '0x171',   provider: 'moralis' },
  { slug: 'sei',        name: 'Sei EVM',          hex: '0x531',   provider: 'moralis' },
  { slug: 'monad',      name: 'Monad',            hex: '0x8f',    provider: 'moralis' },
  { slug: 'zksync-era', name: 'ZKsync Era',       hex: '0x144',   provider: 'alchemy', alchemyNetwork: 'zksync-mainnet' },
] as const satisfies readonly Chain[]

export type ChainSlug = (typeof CHAINS)[number]['slug']

/** Per-provider narrowed chain types — preserves literal slug typing. */
export type MoralisChain = Extract<(typeof CHAINS)[number], { provider: 'moralis' }>
export type AlchemyChain = Extract<(typeof CHAINS)[number], { provider: 'alchemy' }>

/** O(1) lookup by slug. */
export const chainBySlug: Record<ChainSlug, Chain> = Object.fromEntries(
  CHAINS.map((c) => [c.slug, c]),
) as Record<ChainSlug, Chain>

export const ALL_CHAIN_SLUGS: readonly ChainSlug[] = CHAINS.map((c) => c.slug)

/** Subset of `CHAINS` served by Moralis. Used by `fetchWalletAllChains`. */
export const MORALIS_CHAINS: readonly MoralisChain[] = CHAINS.filter(
  (c): c is MoralisChain => c.provider === 'moralis',
)

/** Subset of `CHAINS` served by Alchemy. Used by `fetchAlchemyAllChains`. */
export const ALCHEMY_CHAINS: readonly AlchemyChain[] = CHAINS.filter(
  (c): c is AlchemyChain => c.provider === 'alchemy',
)

/** Moralis native-token sentinel contract address (lowercase). */
export const NATIVE_TOKEN_SENTINEL =
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
