/**
 * Tests for `useBatchableTokens`.
 *
 * Strategy:
 *   The hook is a `useMemo` over `useWalletStore.wallets`, so we exercise
 *   it by hydrating the store directly via `setState` and rendering the
 *   hook with `renderHook`. No DOM, no MSW — pure data shaping.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'

import { useBatchableTokens } from '@/hooks/useBatchableTokens'
import { useWalletStore } from '@/stores/walletStore'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'
import type { Address, NetworkData, TokenBalance, Wallet } from '@/types'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const WALLET_A: Address = '0x1111111111111111111111111111111111111111'
const WALLET_B: Address = '0x2222222222222222222222222222222222222222'
const WALLET_C: Address = '0x3333333333333333333333333333333333333333'

const USDT_ETH: Address = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
const USDT_BSC: Address = '0x55d398326f99059fF775485246999027B3197955'
const USDC_ETH: Address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

function makeToken(overrides: Partial<TokenBalance> = {}): TokenBalance {
  return {
    symbol: 'USDT',
    name: 'Tether USD',
    amount: '100',
    amountRaw: '100000000', // 100 * 10^6
    decimals: 6,
    usdValue: 100,
    usdPrice: 1,
    logo: 'https://logo.example/usdt.png',
    contractAddress: USDT_ETH,
    isNative: false,
    possibleSpam: false,
    verifiedContract: true,
    ...overrides,
  }
}

function makeNative(overrides: Partial<TokenBalance> = {}): TokenBalance {
  return {
    symbol: 'ETH',
    name: 'Ether',
    amount: '1',
    amountRaw: '1000000000000000000',
    decimals: 18,
    usdValue: 3000,
    usdPrice: 3000,
    logo: null,
    contractAddress: NATIVE_TOKEN_SENTINEL,
    isNative: true,
    possibleSpam: false,
    verifiedContract: true,
    ...overrides,
  }
}

function makeNetwork(
  chainSlug: string,
  chainName: string,
  chainHex: string,
  tokens: TokenBalance[],
): NetworkData {
  return {
    chainSlug,
    chainName,
    chainHex,
    tokens,
    totalUsd: tokens.reduce((s, t) => s + t.usdValue, 0),
  }
}

function makeWallet(
  address: Address,
  data: NetworkData[] | null,
  overrides: Partial<Wallet> = {},
): Wallet {
  return {
    address,
    status: 'success',
    data,
    totalUsd: data?.reduce((s, n) => s + n.totalUsd, 0) ?? 0,
    retryNonce: 0,
    canSign: true,
    ...overrides,
  }
}

function setWallets(wallets: Wallet[]): void {
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: '',
    wallets,
  })
}

beforeEach(() => {
  localStorage.clear()
  setWallets([])
})

afterEach(() => {
  cleanup()
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useBatchableTokens — empty cases', () => {
  it('returns [] when there are no wallets', () => {
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toEqual([])
  })

  it('returns [] when wallets exist but none satisfy canSign', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [makeToken()]),
      ], { canSign: false }),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toEqual([])
  })

  it('excludes wallets whose status is loading / error / pending', () => {
    setWallets([
      makeWallet(WALLET_A, null, { status: 'loading' }),
      makeWallet(WALLET_B, null, { status: 'error', error: 'boom' }),
      makeWallet(WALLET_C, null, { status: 'pending' }),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toEqual([])
  })
})

describe('useBatchableTokens — single wallet single token', () => {
  it('produces one BatchableToken with one holder', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [makeToken()]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(1)
    const t = result.current[0]
    if (!t) throw new Error('missing token')
    expect(t.key).toBe(`eth:${USDT_ETH.toLowerCase()}`)
    expect(t.symbol).toBe('USDT')
    expect(t.chainSlug).toBe('eth')
    expect(t.chainName).toBe('Ethereum')
    expect(t.nativeSymbol).toBe('ETH')
    expect(t.holders).toHaveLength(1)
    expect(t.holders[0]?.walletAddress).toBe(WALLET_A)
    expect(t.holders[0]?.amount).toBe('100')
    expect(t.holders[0]?.amountRaw).toBe('100000000')
    expect(t.holders[0]?.usdValue).toBe(100)
    expect(t.totalUsd).toBe(100)
    expect(t.totalAmount).toBe('100')
    expect(t.decimals).toBe(6)
  })
})

describe('useBatchableTokens — multi-wallet grouping', () => {
  it('groups two wallets holding USDT on Ethereum into one token, two holders', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [makeToken()]),
      ]),
      makeWallet(WALLET_B, [
        makeNetwork('eth', 'Ethereum', '0x1', [
          makeToken({ amount: '250', amountRaw: '250000000', usdValue: 250 }),
        ]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(1)
    const t = result.current[0]
    if (!t) throw new Error('missing token')
    expect(t.holders).toHaveLength(2)
    expect(t.totalAmount).toBe('350')
    expect(t.totalUsd).toBe(350)
    // Sorted by usdValue desc: 250 first.
    expect(t.holders[0]?.walletAddress).toBe(WALLET_B)
    expect(t.holders[0]?.usdValue).toBe(250)
    expect(t.holders[1]?.walletAddress).toBe(WALLET_A)
  })

  it('keeps USDT-on-Ethereum SEPARATE from USDT-on-BSC (chain identity is part of the key)', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [makeToken()]),
        makeNetwork('bsc', 'BNB Smart Chain', '0x38', [
          makeToken({
            contractAddress: USDT_BSC,
            amount: '50',
            amountRaw: '50000000000000000000', // BSC USDT is 18 decimals in real life
            decimals: 18,
            usdValue: 50,
          }),
        ]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(2)
    const keys = result.current.map((t) => t.key).sort()
    expect(keys).toEqual([
      `bsc:${USDT_BSC.toLowerCase()}`,
      `eth:${USDT_ETH.toLowerCase()}`,
    ])
    // Different chain names + native symbols surface.
    const eth = result.current.find((t) => t.chainSlug === 'eth')
    const bsc = result.current.find((t) => t.chainSlug === 'bsc')
    expect(eth?.nativeSymbol).toBe('ETH')
    expect(bsc?.nativeSymbol).toBe('BNB')
  })
})

describe('useBatchableTokens — native handling', () => {
  it('treats native tokens as batchable (isNative: true)', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [makeNative()]),
      ]),
      makeWallet(WALLET_B, [
        makeNetwork('eth', 'Ethereum', '0x1', [
          makeNative({
            amount: '2',
            amountRaw: '2000000000000000000',
            usdValue: 6000,
          }),
        ]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(1)
    const t = result.current[0]
    if (!t) throw new Error('missing token')
    expect(t.isNative).toBe(true)
    expect(t.contractAddress).toBe(NATIVE_TOKEN_SENTINEL)
    expect(t.holders).toHaveLength(2)
    expect(t.totalAmount).toBe('3')
  })
})

describe('useBatchableTokens — exclusions', () => {
  it('excludes view-only wallets (canSign: false)', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [makeToken()]),
      ]),
      makeWallet(WALLET_B, [
        makeNetwork('eth', 'Ethereum', '0x1', [
          makeToken({ amount: '99', amountRaw: '99000000' }),
        ]),
      ], { canSign: false }),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(1)
    const t = result.current[0]
    if (!t) throw new Error('missing token')
    expect(t.holders).toHaveLength(1)
    expect(t.holders[0]?.walletAddress).toBe(WALLET_A)
  })

  it('excludes possibleSpam tokens', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [
          makeToken(), // real USDT
          makeToken({
            symbol: 'SPAM',
            name: 'Spam Airdrop',
            contractAddress:
              '0xdeadbeef00000000000000000000000000000000' as Address,
            possibleSpam: true,
          }),
        ]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(1)
    expect(result.current[0]?.symbol).toBe('USDT')
  })

  it('excludes zero-balance rows', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [
          makeToken(),
          makeToken({
            symbol: 'ZERO',
            contractAddress:
              '0xabcabcabcabcabcabcabcabcabcabcabcabcabca' as Address,
            amount: '0',
            amountRaw: '0',
            usdValue: 0,
          }),
        ]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(1)
    expect(result.current[0]?.symbol).toBe('USDT')
  })
})

describe('useBatchableTokens — sorting', () => {
  it('sorts tokens by totalUsd descending, then symbol asc', () => {
    // Two tokens on Ethereum: USDC (high USD) and USDT (low USD).
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [
          makeToken({ amount: '10', amountRaw: '10000000', usdValue: 10 }),
          makeToken({
            symbol: 'USDC',
            name: 'USD Coin',
            contractAddress: USDC_ETH,
            amount: '5000',
            amountRaw: '5000000000',
            usdValue: 5000,
          }),
        ]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(2)
    expect(result.current[0]?.symbol).toBe('USDC')
    expect(result.current[1]?.symbol).toBe('USDT')
  })

  it('breaks USD ties alphabetically by symbol', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [
          makeToken({
            symbol: 'BBB',
            contractAddress:
              '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Address,
            usdValue: 100,
          }),
          makeToken({
            symbol: 'AAA',
            contractAddress:
              '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Address,
            usdValue: 100,
          }),
        ]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current.map((t) => t.symbol)).toEqual(['AAA', 'BBB'])
  })
})

describe('useBatchableTokens — defensive parsing', () => {
  it('skips token rows with a non-numeric amountRaw rather than crashing', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [
          makeToken({ amountRaw: 'not-a-number' }),
          makeToken({
            symbol: 'GOOD',
            contractAddress:
              '0xdeadbeef00000000000000000000000000000001' as Address,
          }),
        ]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(1)
    expect(result.current[0]?.symbol).toBe('GOOD')
  })

  it('skips network rows whose chainSlug is not in chainBySlug', () => {
    setWallets([
      makeWallet(WALLET_A, [
        makeNetwork('eth', 'Ethereum', '0x1', [makeToken()]),
        makeNetwork('mystery-chain', 'Mystery', '0xff', [
          makeToken({ symbol: 'MYST' }),
        ]),
      ]),
    ])
    const { result } = renderHook(() => useBatchableTokens())
    expect(result.current).toHaveLength(1)
    expect(result.current[0]?.chainSlug).toBe('eth')
  })
})
