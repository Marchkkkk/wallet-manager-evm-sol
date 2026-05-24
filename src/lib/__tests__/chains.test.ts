import { describe, expect, it } from 'vitest'

import {
  ALCHEMY_CHAINS,
  ALL_CHAIN_SLUGS,
  CHAINS,
  MORALIS_CHAINS,
  chainBySlug,
} from '@/lib/chains'

describe('chains registry', () => {
  it('has 21 chains total (20 moralis + 1 alchemy)', () => {
    expect(CHAINS.length).toBe(21)
    expect(MORALIS_CHAINS.length).toBe(20)
    expect(ALCHEMY_CHAINS.length).toBe(1)
  })

  it('every chain carries a provider discriminator', () => {
    for (const c of CHAINS) {
      expect(c.provider === 'moralis' || c.provider === 'alchemy').toBe(true)
    }
  })

  it('exposes the ZKsync Era entry on the alchemy side', () => {
    const zk = chainBySlug['zksync-era']
    expect(zk).toBeDefined()
    expect(zk.name).toBe('ZKsync Era')
    expect(zk.hex).toBe('0x144')
    expect(zk.provider).toBe('alchemy')
    expect(zk.alchemyNetwork).toBe('zksync-mainnet')

    expect(ALCHEMY_CHAINS).toHaveLength(1)
    expect(ALCHEMY_CHAINS[0]?.slug).toBe('zksync-era')
  })

  it('moralis chains keep their familiar slugs and omit alchemyNetwork', () => {
    const slugs = MORALIS_CHAINS.map((c) => c.slug)
    expect(slugs).toContain('eth')
    expect(slugs).toContain('polygon')
    expect(slugs).not.toContain('zksync-era')
    for (const c of MORALIS_CHAINS) {
      expect(c.provider).toBe('moralis')
      // MoralisChain literals never declare `alchemyNetwork`; verify
      // at runtime that the key isn't present either.
      const record = c as Readonly<Record<string, unknown>>
      expect(record.alchemyNetwork).toBeUndefined()
    }
  })

  it('ALL_CHAIN_SLUGS aligns with CHAINS length', () => {
    expect(ALL_CHAIN_SLUGS.length).toBe(CHAINS.length)
  })
})
