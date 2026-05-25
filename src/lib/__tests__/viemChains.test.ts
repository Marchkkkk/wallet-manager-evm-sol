import { describe, expect, it } from 'vitest'

import { ALL_CHAIN_SLUGS, chainBySlug } from '@/lib/chains'
import { VIEM_CHAIN_MAP } from '@/lib/viemChains'

describe('VIEM_CHAIN_MAP', () => {
  it('covers every internal ChainSlug', () => {
    for (const slug of ALL_CHAIN_SLUGS) {
      expect(VIEM_CHAIN_MAP[slug]).toBeDefined()
    }
  })

  it('every viem entry has the same chainId as our registry', () => {
    for (const slug of ALL_CHAIN_SLUGS) {
      expect(VIEM_CHAIN_MAP[slug].id).toBe(chainBySlug[slug].chainId)
    }
  })

  it('uses viem `mainnet` for our `eth` slug (NOT a hypothetical `ethereum`)', () => {
    expect(VIEM_CHAIN_MAP['eth'].id).toBe(1)
    expect(VIEM_CHAIN_MAP['eth'].name.toLowerCase()).toContain('ethereum')
  })

  it('uses viem `zksync` (NOT `zksyncEra`) for our `zksync-era` slug', () => {
    expect(VIEM_CHAIN_MAP['zksync-era'].id).toBe(324)
  })
})
