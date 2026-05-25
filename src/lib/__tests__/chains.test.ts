import { describe, expect, it } from 'vitest'

import {
  ALCHEMY_NETWORKS,
  ALL_CHAIN_SLUGS,
  CHAINS,
  NATIVE_TOKEN_SENTINEL,
  chainByAlchemyNetwork,
  chainBySlug,
} from '@/lib/chains'

describe('chains registry', () => {
  it('has exactly 12 chains', () => {
    expect(CHAINS.length).toBe(12)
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
      'ronin',
      'monad',
      'zksync-era',
    ])
  })

  it('drops the 9 unsupported chains entirely', () => {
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
    expect(chainBySlug['ronin'].alchemyNetwork).toBe('ronin-mainnet')
    expect(chainBySlug['monad'].alchemyNetwork).toBe('monad-mainnet')
    expect(chainBySlug['zksync-era'].alchemyNetwork).toBe('zksync-mainnet')
  })

  it('ALCHEMY_NETWORKS aligns with CHAINS and contains all 12 slugs', () => {
    expect(ALCHEMY_NETWORKS.length).toBe(12)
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
})
