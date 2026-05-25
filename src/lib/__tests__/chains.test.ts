import { describe, expect, it } from 'vitest'

import {
  ALCHEMY_NETWORKS,
  ALL_CHAIN_SLUGS,
  CHAINS,
  NATIVE_TOKEN_SENTINEL,
  SWAP_SUPPORTED_SLUGS,
  chainByAlchemyNetwork,
  chainBySlug,
} from '@/lib/chains'

describe('chains registry', () => {
  it('has exactly 11 chains', () => {
    expect(CHAINS.length).toBe(11)
  })

  it('preserves the exact declared order', () => {
    expect(CHAINS.map((c) => c.slug)).toEqual([
      'eth',
      'polygon',
      'bsc',
      'avalanche',
      'arbitrum',
      'optimism',
      'base',
      'linea',
      'gnosis',
      'zora',
      'zksync-era',
    ])
  })

  it('drops Moralis-only / dropped chains entirely', () => {
    const slugs = new Set<string>(CHAINS.map((c) => c.slug))
    for (const dropped of [
      'fantom',
      'cronos',
      'chiliz',
      'moonbeam',
      'moonriver',
      'flow',
      'lisk',
      'pulse',
      'sei',
      'ronin',
      'monad',
    ]) {
      expect(slugs.has(dropped)).toBe(false)
    }
  })

  it('maps every internal slug to its expected Alchemy network slug', () => {
    expect(chainBySlug['eth'].alchemyNetwork).toBe('eth-mainnet')
    expect(chainBySlug['polygon'].alchemyNetwork).toBe('matic-mainnet')
    expect(chainBySlug['bsc'].alchemyNetwork).toBe('bnb-mainnet')
    expect(chainBySlug['avalanche'].alchemyNetwork).toBe('avax-mainnet')
    expect(chainBySlug['arbitrum'].alchemyNetwork).toBe('arb-mainnet')
    expect(chainBySlug['optimism'].alchemyNetwork).toBe('opt-mainnet')
    expect(chainBySlug['base'].alchemyNetwork).toBe('base-mainnet')
    expect(chainBySlug['linea'].alchemyNetwork).toBe('linea-mainnet')
    expect(chainBySlug['gnosis'].alchemyNetwork).toBe('gnosis-mainnet')
    expect(chainBySlug['zora'].alchemyNetwork).toBe('zora-mainnet')
    expect(chainBySlug['zksync-era'].alchemyNetwork).toBe('zksync-mainnet')
  })

  it('ALCHEMY_NETWORKS aligns with CHAINS and contains all 11 slugs', () => {
    expect(ALCHEMY_NETWORKS.length).toBe(11)
    expect(ALCHEMY_NETWORKS).toEqual(CHAINS.map((c) => c.alchemyNetwork))
  })

  it('chainByAlchemyNetwork resolves back to the original chain entry', () => {
    for (const c of CHAINS) {
      const looked = chainByAlchemyNetwork[c.alchemyNetwork]
      expect(looked).toBeDefined()
      expect(looked.slug).toBe(c.slug)
    }
  })

  it('ALL_CHAIN_SLUGS aligns with CHAINS length', () => {
    expect(ALL_CHAIN_SLUGS.length).toBe(CHAINS.length)
    expect(ALL_CHAIN_SLUGS).toEqual(CHAINS.map((c) => c.slug))
  })

  it('exposes the native-token sentinel constant', () => {
    expect(NATIVE_TOKEN_SENTINEL).toBe(
      '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    )
  })

  it('every chain has chainId === parseInt(hex, 16)', () => {
    for (const c of CHAINS) {
      expect(c.chainId).toBe(parseInt(c.hex, 16))
    }
  })

  it('every chain has a strictly positive blockTimeMs', () => {
    for (const c of CHAINS) {
      expect(typeof c.blockTimeMs).toBe('number')
      expect(c.blockTimeMs).toBeGreaterThan(0)
    }
  })

  it('every chain has an https:// explorerUrl', () => {
    for (const c of CHAINS) {
      expect(c.explorerUrl.startsWith('https://')).toBe(true)
    }
  })

  it('supportsSwap is true exactly for the 8 0x-supported chains', () => {
    const supported = new Set(
      CHAINS.filter((c) => c.supportsSwap).map((c) => c.slug),
    )
    expect(supported).toEqual(
      new Set([
        'eth',
        'polygon',
        'bsc',
        'avalanche',
        'arbitrum',
        'optimism',
        'base',
        'linea',
      ]),
    )

    const unsupported = new Set(
      CHAINS.filter((c) => !c.supportsSwap).map((c) => c.slug),
    )
    expect(unsupported).toEqual(new Set(['gnosis', 'zora', 'zksync-era']))
  })

  it('SWAP_SUPPORTED_SLUGS matches the supportsSwap=true subset', () => {
    expect(new Set(SWAP_SUPPORTED_SLUGS)).toEqual(
      new Set(CHAINS.filter((c) => c.supportsSwap).map((c) => c.slug)),
    )
    expect(SWAP_SUPPORTED_SLUGS.length).toBe(8)
  })
})
