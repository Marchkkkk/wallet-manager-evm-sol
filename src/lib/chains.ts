/**
 * Supported Moralis EVM mainnets (live-verified against the v2.2 OpenAPI enum).
 *
 * Slug ↔ name ↔ hex id mapping. Used for:
 *   - building per-chain Moralis requests
 *   - rendering chain names in the UI
 *   - showing filter chips
 */

export interface Chain {
  /** Moralis chain slug used in `?chain=...` query param. */
  slug: string
  /** Display name. */
  name: string
  /** Hex chain id (e.g. '0x1'). */
  hex: string
}

export const CHAINS = [
  { slug: 'eth',       name: 'Ethereum',         hex: '0x1' },
  { slug: 'polygon',   name: 'Polygon',          hex: '0x89' },
  { slug: 'bsc',       name: 'BNB Smart Chain',  hex: '0x38' },
  { slug: 'avalanche', name: 'Avalanche',        hex: '0xa86a' },
  { slug: 'fantom',    name: 'Fantom',           hex: '0xfa' },
  { slug: 'cronos',    name: 'Cronos',           hex: '0x19' },
  { slug: 'arbitrum',  name: 'Arbitrum One',     hex: '0xa4b1' },
  { slug: 'optimism',  name: 'Optimism',         hex: '0xa' },
  { slug: 'base',      name: 'Base',             hex: '0x2105' },
  { slug: 'linea',     name: 'Linea',            hex: '0xe708' },
  { slug: 'gnosis',    name: 'Gnosis',           hex: '0x64' },
  { slug: 'chiliz',    name: 'Chiliz',           hex: '0x15b38' },
  { slug: 'moonbeam',  name: 'Moonbeam',         hex: '0x504' },
  { slug: 'moonriver', name: 'Moonriver',        hex: '0x505' },
  { slug: 'flow',      name: 'Flow EVM',         hex: '0x2eb' },
  { slug: 'ronin',     name: 'Ronin',            hex: '0x7e4' },
  { slug: 'lisk',      name: 'Lisk',             hex: '0x46f' },
  { slug: 'pulse',     name: 'PulseChain',       hex: '0x171' },
  { slug: 'sei',       name: 'Sei EVM',          hex: '0x531' },
  { slug: 'monad',     name: 'Monad',            hex: '0x8f' },
] as const satisfies readonly Chain[]

export type ChainSlug = (typeof CHAINS)[number]['slug']

/** O(1) lookup by slug. */
export const chainBySlug: Record<ChainSlug, Chain> = Object.fromEntries(
  CHAINS.map((c) => [c.slug, c]),
) as Record<ChainSlug, Chain>

export const ALL_CHAIN_SLUGS: readonly ChainSlug[] = CHAINS.map((c) => c.slug)

/** Moralis native-token sentinel contract address (lowercase). */
export const NATIVE_TOKEN_SENTINEL =
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
