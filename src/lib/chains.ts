/**
 * Supported EVM mainnets, all served by the Alchemy Portfolio API.
 *
 * Slug ↔ name ↔ hex id ↔ Alchemy network slug mapping. Used for:
 *   - building Alchemy multi-network request bodies
 *   - rendering chain names in the UI
 *   - showing filter chips
 *
 * The Alchemy network slug column is authoritative — Alchemy uses its own
 * naming (e.g. `matic-mainnet`, not `polygon-mainnet`). Do not invent new
 * slugs without verifying server-side.
 */

export interface Chain {
  /** Internal slug used by the UI / Zustand store / aggregation key. */
  slug: string
  /** Display name. */
  name: string
  /** Hex chain id (e.g. '0x1'). */
  hex: string
  /** Network slug expected by the Alchemy Portfolio API (e.g. 'matic-mainnet'). */
  alchemyNetwork: string
}

export const CHAINS = [
  { slug: 'eth',         name: 'Ethereum',        hex: '0x1',     alchemyNetwork: 'eth-mainnet'    },
  { slug: 'polygon',     name: 'Polygon',         hex: '0x89',    alchemyNetwork: 'matic-mainnet'  },
  { slug: 'bsc',         name: 'BNB Smart Chain', hex: '0x38',    alchemyNetwork: 'bnb-mainnet'    },
  { slug: 'avalanche',   name: 'Avalanche',       hex: '0xa86a',  alchemyNetwork: 'avax-mainnet'   },
  { slug: 'arbitrum',    name: 'Arbitrum One',    hex: '0xa4b1',  alchemyNetwork: 'arb-mainnet'    },
  { slug: 'optimism',    name: 'Optimism',        hex: '0xa',     alchemyNetwork: 'opt-mainnet'    },
  { slug: 'base',        name: 'Base',            hex: '0x2105',  alchemyNetwork: 'base-mainnet'   },
  { slug: 'linea',       name: 'Linea',           hex: '0xe708',  alchemyNetwork: 'linea-mainnet'  },
  { slug: 'gnosis',      name: 'Gnosis',          hex: '0x64',    alchemyNetwork: 'gnosis-mainnet' },
  { slug: 'ronin',       name: 'Ronin',           hex: '0x7e4',   alchemyNetwork: 'ronin-mainnet'  },
  { slug: 'monad',       name: 'Monad',           hex: '0x8f',    alchemyNetwork: 'monad-mainnet'  },
  { slug: 'zksync-era',  name: 'ZKsync Era',      hex: '0x144',   alchemyNetwork: 'zksync-mainnet' },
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

/** Sentinel contract address used for native tokens (lowercase). */
export const NATIVE_TOKEN_SENTINEL =
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
