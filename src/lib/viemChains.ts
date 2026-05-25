/**
 * Map our internal {@link ChainSlug} values to viem's pre-built `Chain`
 * objects. Kept in a dedicated module so `chains.ts` stays free of viem
 * imports (it's also consumed by tests and by code that has no viem
 * dependency).
 *
 * viem named export caveats:
 *   - `mainnet` is the export name for Ethereum mainnet (NOT `ethereum`).
 *   - `zksync` is the export name for ZKsync Era (NOT `zksyncEra`).
 *   - All other slugs map 1:1 to their viem export names.
 *
 * The map is exhaustive: TypeScript fails the build if a new {@link ChainSlug}
 * is added to `chains.ts` without a matching entry here.
 */

import type { Chain as ViemChain } from 'viem'
import {
  arbitrum,
  avalanche,
  base,
  bsc,
  gnosis,
  linea,
  mainnet,
  optimism,
  polygon,
  zksync,
  zora,
} from 'viem/chains'

import type { ChainSlug } from '@/lib/chains'

export const VIEM_CHAIN_MAP: Record<ChainSlug, ViemChain> = {
  eth: mainnet,
  polygon,
  bsc,
  avalanche,
  arbitrum,
  optimism,
  base,
  linea,
  gnosis,
  zora,
  'zksync-era': zksync,
}
