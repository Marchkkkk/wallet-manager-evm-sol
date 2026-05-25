import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'

import { useAggregatedData } from '@/hooks/useAggregatedData'
import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'
import type {
  Address,
  NetworkData,
  TokenBalance,
  Wallet,
  WalletStatus,
} from '@/types'

// ---- Fixture builders ------------------------------------------------------

function makeToken(opts: Partial<TokenBalance> = {}): TokenBalance {
  return {
    symbol: 'TKN',
    name: 'Token',
    amount: '1',
    amountRaw: '1000000000000000000',
    decimals: 18,
    usdValue: 1,
    usdPrice: 1,
    logo: null,
    contractAddress: '0x0000000000000000000000000000000000000000',
    isNative: false,
    possibleSpam: false,
    verifiedContract: true,
    ...opts,
  }
}

function makeNetwork(slug: string, tokens: TokenBalance[]): NetworkData {
  return {
    chainSlug: slug,
    chainName: slug,
    chainHex: '0x0',
    tokens,
    totalUsd: tokens.reduce((acc, t) => acc + t.usdValue, 0),
  }
}

function makeWallet(
  address: string,
  data: NetworkData[] | null = null,
  status: WalletStatus = 'success',
): Wallet {
  return {
    address: address as Address,
    status,
    data,
    totalUsd: data ? data.reduce((acc, n) => acc + n.totalUsd, 0) : 0,
    retryNonce: 0,
    canSign: false,
  }
}

// ---- Setup -----------------------------------------------------------------

beforeEach(() => {
  useWalletStore.setState({ wallets: [] })
  useUiStore.setState({
    tokenSearch: '',
    disabledChains: new Set<string>(),
  })
})

// ---- Tests -----------------------------------------------------------------

describe('useAggregatedData', () => {
  it('returns empty result for empty wallet list', () => {
    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens).toEqual([])
    expect(result.current.filteredTokens).toEqual([])
    expect(result.current.grandTotalUsd).toBe(0)
    expect(result.current.chainsInUse).toEqual([])
    expect(result.current.walletChainsMap.size).toBe(0)
    expect(result.current.walletsByToken.size).toBe(0)
  })

  it('aggregates one wallet with native + ERC-20 into two distinct tokens', () => {
    const wallet = makeWallet('0xAAA', [
      makeNetwork('eth', [
        makeToken({
          symbol: 'ETH',
          name: 'Ether',
          decimals: 18,
          amountRaw: '500000000000000000', // 0.5
          amount: '0.5',
          usdValue: 1000,
          usdPrice: 2000,
          isNative: true,
        }),
        makeToken({
          symbol: 'USDC',
          name: 'USD Coin',
          decimals: 6,
          amountRaw: '1000000', // 1
          amount: '1',
          usdValue: 1,
          usdPrice: 1,
        }),
      ]),
    ])
    useWalletStore.setState({ wallets: [wallet] })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens).toHaveLength(2)
    expect(result.current.grandTotalUsd).toBe(1001)

    // Sorted by USD desc — ETH first.
    expect(result.current.tokens[0]?.symbol).toBe('ETH')
    expect(result.current.tokens[0]?.totalAmount).toBe('0.5')
    expect(result.current.tokens[0]?.walletCount).toBe(1)
    expect(result.current.tokens[0]?.chains).toEqual(['eth'])

    expect(result.current.tokens[1]?.symbol).toBe('USDC')
    expect(result.current.tokens[1]?.totalAmount).toBe('1')

    expect(result.current.chainsInUse).toEqual([
      { slug: 'eth', name: 'Ethereum', hex: '0x1' },
    ])
    expect(result.current.walletChainsMap.get('0xAAA')).toEqual(['eth'])
  })

  it('merges same token across two wallets on the same chain (walletCount=2)', () => {
    const tokenA = makeToken({
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      amountRaw: '5000000', // 5
      amount: '5',
      usdValue: 5,
    })
    const tokenB = makeToken({
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      amountRaw: '3000000', // 3
      amount: '3',
      usdValue: 3,
    })

    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [makeNetwork('eth', [tokenA])]),
        makeWallet('0xBBB', [makeNetwork('eth', [tokenB])]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens).toHaveLength(1)
    const usdc = result.current.tokens[0]
    expect(usdc?.totalAmount).toBe('8')
    expect(usdc?.totalUsd).toBe(8)
    expect(usdc?.walletCount).toBe(2)
    expect(usdc?.chains).toEqual(['eth'])

    const holders = result.current.walletsByToken.get(usdc?.key ?? '')
    expect(holders?.sort()).toEqual(['0xAAA', '0xBBB'])
  })

  it('merges same token across different chains into a single row with multi-chain `chains` array', () => {
    const tokenEth = makeToken({
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      amountRaw: '2000000',
      amount: '2',
      usdValue: 2,
    })
    const tokenPoly = makeToken({
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      amountRaw: '7000000',
      amount: '7',
      usdValue: 7,
    })

    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [makeNetwork('eth', [tokenEth])]),
        makeWallet('0xBBB', [makeNetwork('polygon', [tokenPoly])]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens).toHaveLength(1)
    const usdc = result.current.tokens[0]
    expect(usdc?.totalAmount).toBe('9')
    expect(usdc?.totalUsd).toBe(9)
    expect(usdc?.walletCount).toBe(2)
    expect(usdc?.chains.sort()).toEqual(['eth', 'polygon'])
  })

  it('keeps tokens with same symbol but different name SEPARATE (spam disambiguation)', () => {
    const real = makeToken({
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      amountRaw: '1000000',
      usdValue: 1,
    })
    const scam = makeToken({
      symbol: 'USDC',
      name: 'USDC Token', // different name → different key
      decimals: 6,
      amountRaw: '999000000',
      usdValue: 0,
      possibleSpam: true,
    })

    useWalletStore.setState({
      wallets: [makeWallet('0xAAA', [makeNetwork('eth', [real, scam])])],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens).toHaveLength(2)
    const realRow = result.current.tokens.find((t) => t.name === 'USD Coin')
    const scamRow = result.current.tokens.find((t) => t.name === 'USDC Token')
    expect(realRow?.possibleSpam).toBe(false)
    expect(scamRow?.possibleSpam).toBe(true)
  })

  it('excludes tokens with amountRaw === "0"', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'EMPTY',
              name: 'Empty Token',
              amountRaw: '0',
              amount: '0',
              usdValue: 0,
            }),
            makeToken({
              symbol: 'KEEP',
              name: 'Keep Token',
              amountRaw: '1000000000000000000',
              amount: '1',
              usdValue: 1,
            }),
          ]),
        ]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens).toHaveLength(1)
    expect(result.current.tokens[0]?.symbol).toBe('KEEP')
  })

  it('filters tokens by tokenSearch (case-insensitive substring on symbol OR name)', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'USDC',
              name: 'USD Coin',
              decimals: 6,
              amountRaw: '1000000',
              usdValue: 1,
            }),
            makeToken({
              symbol: 'ETH',
              name: 'Ether',
              amountRaw: '1000000000000000000',
              usdValue: 2000,
            }),
            makeToken({
              symbol: 'DAI',
              name: 'Dai Stablecoin',
              amountRaw: '1000000000000000000',
              usdValue: 1,
            }),
          ]),
        ]),
      ],
    })
    useUiStore.setState({ tokenSearch: 'usdc' })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens).toHaveLength(3)
    expect(result.current.filteredTokens).toHaveLength(1)
    expect(result.current.filteredTokens[0]?.symbol).toBe('USDC')
    expect(result.current.grandTotalUsd).toBe(1)
  })

  it('respects disabledChains during aggregation but not in `chainsInUse`', () => {
    // Token only on eth → excluded entirely when eth disabled.
    // Token on eth+polygon → retains polygon contribution only.
    const ethOnly = makeToken({
      symbol: 'ONLYETH',
      name: 'Only Eth',
      amountRaw: '1000000000000000000',
      usdValue: 100,
    })
    const multiEth = makeToken({
      symbol: 'MULTI',
      name: 'Multi',
      decimals: 6,
      amountRaw: '5000000',
      usdValue: 5,
    })
    const multiPoly = makeToken({
      symbol: 'MULTI',
      name: 'Multi',
      decimals: 6,
      amountRaw: '7000000',
      usdValue: 7,
    })

    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [ethOnly, multiEth]),
          makeNetwork('polygon', [multiPoly]),
        ]),
      ],
    })
    useUiStore.setState({ disabledChains: new Set(['eth']) })

    const { result } = renderHook(() => useAggregatedData())

    // ONLYETH is gone, only MULTI survives — and only its polygon side.
    expect(result.current.tokens).toHaveLength(1)
    const multi = result.current.tokens[0]
    expect(multi?.symbol).toBe('MULTI')
    expect(multi?.totalAmount).toBe('7')
    expect(multi?.totalUsd).toBe(7)
    expect(multi?.chains).toEqual(['polygon'])
    expect(multi?.walletCount).toBe(1)

    // `chainsInUse` still surfaces eth so the user can re-enable it via the chip.
    const slugs = result.current.chainsInUse.map((c) => c.slug).sort()
    expect(slugs).toEqual(['eth', 'polygon'])
  })

  it('sorts tokens by totalUsd descending', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'LOW',
              name: 'Low',
              amountRaw: '1000000000000000000',
              usdValue: 1,
            }),
            makeToken({
              symbol: 'HIGH',
              name: 'High',
              amountRaw: '1000000000000000000',
              usdValue: 1000,
            }),
            makeToken({
              symbol: 'MID',
              name: 'Mid',
              amountRaw: '1000000000000000000',
              usdValue: 100,
            }),
          ]),
        ]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens.map((t) => t.symbol)).toEqual([
      'HIGH',
      'MID',
      'LOW',
    ])
  })

  it('breaks USD ties by symbol asc', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'ZZZ',
              name: 'Z',
              amountRaw: '1000000000000000000',
              usdValue: 5,
            }),
            makeToken({
              symbol: 'AAA',
              name: 'A',
              amountRaw: '1000000000000000000',
              usdValue: 5,
            }),
          ]),
        ]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens.map((t) => t.symbol)).toEqual(['AAA', 'ZZZ'])
  })

  it('chainsInUse reflects only chains that actually have wallet data', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({ amountRaw: '1000000000000000000', usdValue: 1 }),
          ]),
          // Polygon network appears but is empty → should NOT contribute to chainsInUse.
          makeNetwork('polygon', []),
        ]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.chainsInUse).toEqual([
      { slug: 'eth', name: 'Ethereum', hex: '0x1' },
    ])
  })

  it('skips non-success wallets and wallets with null data', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', null, 'loading'),
        makeWallet('0xBBB', null, 'error'),
        makeWallet('0xCCC', null, 'success'), // success but no data
        makeWallet('0xDDD', [
          makeNetwork('eth', [
            makeToken({ amountRaw: '1000000000000000000', usdValue: 42 }),
          ]),
        ]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens).toHaveLength(1)
    expect(result.current.grandTotalUsd).toBe(42)
    expect(result.current.walletChainsMap.size).toBe(1)
    expect(result.current.walletChainsMap.has('0xDDD')).toBe(true)
  })

  it('uses first non-null logo encountered', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'USDC',
              name: 'USD Coin',
              decimals: 6,
              amountRaw: '1000000',
              usdValue: 1,
              logo: null,
            }),
          ]),
        ]),
        makeWallet('0xBBB', [
          makeNetwork('polygon', [
            makeToken({
              symbol: 'USDC',
              name: 'USD Coin',
              decimals: 6,
              amountRaw: '2000000',
              usdValue: 2,
              logo: 'https://example.com/usdc.png',
            }),
          ]),
        ]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens[0]?.logo).toBe('https://example.com/usdc.png')
  })

  it('marks possibleSpam true if any instance flagged it', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'X',
              name: 'X',
              amountRaw: '1000000000000000000',
              usdValue: 1,
              possibleSpam: false,
            }),
          ]),
        ]),
        makeWallet('0xBBB', [
          makeNetwork('polygon', [
            makeToken({
              symbol: 'X',
              name: 'X',
              amountRaw: '1000000000000000000',
              usdValue: 1,
              possibleSpam: true,
            }),
          ]),
        ]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens[0]?.possibleSpam).toBe(true)
  })

  it('defensively skips tokens with unparseable amountRaw', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'BAD',
              name: 'Bad',
              amountRaw: 'not-a-number',
              usdValue: 0,
            }),
            makeToken({
              symbol: 'GOOD',
              name: 'Good',
              amountRaw: '1000000000000000000',
              usdValue: 1,
            }),
          ]),
        ]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens.map((t) => t.symbol)).toEqual(['GOOD'])
  })

  it('uses BigInt summation to preserve precision past Number.MAX_SAFE_INTEGER', () => {
    // 10^25 wei (> Number.MAX_SAFE_INTEGER ~ 9.007e15) × 2 = 2 × 10^25
    // Decimal display: 10000000 (with 18 decimals)
    const big = '10000000000000000000000000' // 10^25
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'BIG',
              name: 'Big',
              decimals: 18,
              amountRaw: big,
              usdValue: 1,
            }),
          ]),
        ]),
        makeWallet('0xBBB', [
          makeNetwork('polygon', [
            makeToken({
              symbol: 'BIG',
              name: 'Big',
              decimals: 18,
              amountRaw: big,
              usdValue: 1,
            }),
          ]),
        ]),
      ],
    })

    const { result } = renderHook(() => useAggregatedData())
    expect(result.current.tokens[0]?.totalAmount).toBe('20000000')
  })
})
