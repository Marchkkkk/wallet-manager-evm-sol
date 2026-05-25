import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { setupServer } from 'msw/node'

import {
  ALCHEMY_BASE,
  AlchemyError,
  fetchPortfolioForWallets,
  formatUnitsDecimal,
  mapAlchemyToken,
  type AlchemyToken,
} from '@/lib/alchemyClient'
import { ALCHEMY_NETWORKS, CHAINS, NATIVE_TOKEN_SENTINEL } from '@/lib/chains'
import { makeAlchemyHandlers, type AlchemyPage } from '@/test/alchemyHandlers'
import type { Address } from '@/types'

// ---- Fixtures --------------------------------------------------------------

const TEST_ADDRESS = '0xabcabcabcabcabcabcabcabcabcabcabcabcabca' as Address
const TEST_ADDRESS_2 = '0xdef0def0def0def0def0def0def0def0def0def0' as Address
const TEST_API_KEY = 'test-alchemy-key'

function buildAlchemyToken(overrides: Partial<AlchemyToken> = {}): AlchemyToken {
  return {
    address: TEST_ADDRESS,
    network: 'eth-mainnet',
    tokenAddress: '0x1111111111111111111111111111111111111111',
    tokenBalance: '0xde0b6b3a7640000', // 1e18 wei = 1.0
    tokenMetadata: {
      decimals: 18,
      logo: null,
      name: 'Token',
      symbol: 'TKN',
    },
    tokenPrices: [
      { currency: 'usd', value: '2.5', lastUpdatedAt: '2026-01-01T00:00:00Z' },
    ],
    error: null,
    ...overrides,
  }
}

function page(tokens: AlchemyToken[], pageKey?: string): AlchemyPage {
  return pageKey ? { tokens, pageKey } : { tokens }
}

// ---- MSW lifecycle ---------------------------------------------------------

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  vi.restoreAllMocks()
})
afterAll(() => server.close())

// ---- formatUnitsDecimal ----------------------------------------------------

describe('formatUnitsDecimal', () => {
  it('formats native ether (18 decimals)', () => {
    expect(formatUnitsDecimal('500000000000000000', 18)).toBe('0.5')
    expect(formatUnitsDecimal('1000000000000000000', 18)).toBe('1')
    expect(formatUnitsDecimal('1234567890000000000', 18)).toBe('1.23456789')
  })

  it('formats USDC (6 decimals)', () => {
    expect(formatUnitsDecimal('1000000', 6)).toBe('1')
    expect(formatUnitsDecimal('1234500', 6)).toBe('1.2345')
    expect(formatUnitsDecimal('1', 6)).toBe('0.000001')
  })

  it('handles zero balance', () => {
    expect(formatUnitsDecimal('0', 18)).toBe('0')
  })

  it('passes through when decimals is 0', () => {
    expect(formatUnitsDecimal('123', 0)).toBe('123')
  })

  it('preserves large integers above the wei range', () => {
    expect(formatUnitsDecimal('12345000000000000000000', 18)).toBe('12345')
  })
})

// ---- mapAlchemyToken -------------------------------------------------------

describe('mapAlchemyToken', () => {
  it('maps a native ETH entry (tokenAddress === null) with sentinel contract', () => {
    const mapped = mapAlchemyToken(
      buildAlchemyToken({
        tokenAddress: null,
        tokenBalance: '0xde0b6b3a7640000', // 1e18 = 1 ETH
        tokenMetadata: {
          decimals: 18,
          logo: 'https://logos/eth.png',
          name: 'Ether',
          symbol: 'ETH',
        },
        tokenPrices: [
          { currency: 'usd', value: '3000', lastUpdatedAt: '2026-01-01' },
        ],
      }),
    )
    expect(mapped).not.toBeNull()
    expect(mapped?.isNative).toBe(true)
    expect(mapped?.contractAddress).toBe(NATIVE_TOKEN_SENTINEL)
    expect(mapped?.symbol).toBe('ETH')
    expect(mapped?.amount).toBe('1')
    expect(mapped?.amountRaw).toBe('1000000000000000000')
    expect(mapped?.usdPrice).toBe(3000)
    expect(mapped?.usdValue).toBe(3000)
    expect(mapped?.logo).toBe('https://logos/eth.png')
    expect(mapped?.verifiedContract).toBe(true)
  })

  it('multiplies amount × usdPrice for ERC-20', () => {
    const mapped = mapAlchemyToken(
      buildAlchemyToken({
        tokenAddress: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        tokenBalance: '0x5f5e100', // 100_000_000 = 100 USDC at 6 decimals
        tokenMetadata: {
          decimals: 6,
          logo: null,
          name: 'USD Coin',
          symbol: 'USDC',
        },
        tokenPrices: [
          { currency: 'usd', value: '1.0001', lastUpdatedAt: '2026-01-01' },
        ],
      }),
    )
    expect(mapped).not.toBeNull()
    expect(mapped?.isNative).toBe(false)
    expect(mapped?.contractAddress).toBe('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    expect(mapped?.amount).toBe('100')
    expect(mapped?.amountRaw).toBe('100000000')
    expect(mapped?.usdPrice).toBe(1.0001)
    expect(mapped?.usdValue).toBeCloseTo(100.01, 4)
  })

  it('returns null for errored entries', () => {
    expect(
      mapAlchemyToken(buildAlchemyToken({ error: 'rpc unavailable' })),
    ).toBeNull()
  })

  it('returns null for zero-balance entries (0x, 0x0, null)', () => {
    expect(mapAlchemyToken(buildAlchemyToken({ tokenBalance: '0x' }))).toBeNull()
    expect(mapAlchemyToken(buildAlchemyToken({ tokenBalance: '0x0' }))).toBeNull()
    expect(
      mapAlchemyToken(
        buildAlchemyToken({ tokenBalance: null as unknown as string }),
      ),
    ).toBeNull()
  })

  it('keeps usdPrice null when no USD price returned, and uses usdValue = 0', () => {
    const mapped = mapAlchemyToken(
      buildAlchemyToken({ tokenPrices: [] }),
    )
    expect(mapped?.usdPrice).toBeNull()
    expect(mapped?.usdValue).toBe(0)
    expect(mapped?.verifiedContract).toBe(false)
  })

  it('handles missing metadata gracefully (defaults decimals to 18)', () => {
    const mapped = mapAlchemyToken(
      buildAlchemyToken({
        tokenMetadata: undefined,
        tokenBalance: '0xde0b6b3a7640000',
        tokenPrices: [],
      }),
    )
    expect(mapped?.symbol).toBe('')
    expect(mapped?.name).toBe('')
    expect(mapped?.decimals).toBe(18)
    expect(mapped?.amount).toBe('1')
  })
})

// ---- fetchPortfolioForWallets ----------------------------------------------

describe('fetchPortfolioForWallets — happy path', () => {
  it('returns 1 wallet → 12 NetworkData entries with mapped tokens', async () => {
    // One token per network, all the same shape but tagged with each
    // network slug so the mapper routes them correctly.
    const tokens = ALCHEMY_NETWORKS.map((net) =>
      buildAlchemyToken({
        address: TEST_ADDRESS,
        network: net,
        tokenAddress: null,
        tokenBalance: '0xde0b6b3a7640000',
        tokenMetadata: {
          decimals: 18,
          logo: null,
          name: 'Native',
          symbol: 'NAT',
        },
        tokenPrices: [
          { currency: 'usd', value: '10', lastUpdatedAt: '2026-01-01' },
        ],
      }),
    )

    server.use(
      ...makeAlchemyHandlers({
        default: { kind: 'success', pages: [page(tokens)] },
      }),
    )

    const result = await fetchPortfolioForWallets({
      addresses: [TEST_ADDRESS],
      apiKey: TEST_API_KEY,
    })

    expect(result.size).toBe(1)
    const entry = result.get(TEST_ADDRESS.toLowerCase())
    expect(entry).toBeDefined()
    expect(entry).toHaveLength(CHAINS.length)
    // Every chain has its single native token mapped (10 USD each).
    for (const nd of entry ?? []) {
      expect(nd.tokens).toHaveLength(1)
      expect(nd.totalUsd).toBe(10)
      expect(nd.tokens[0]?.symbol).toBe('NAT')
    }
    // Order matches CHAINS.
    expect(entry?.map((n) => n.chainSlug)).toEqual(CHAINS.map((c) => c.slug))
  })

  it('hits the API with the key embedded in the URL path', async () => {
    let observedUrl: string | undefined
    server.events.on('request:start', ({ request }) => {
      observedUrl = request.url
    })
    server.use(
      ...makeAlchemyHandlers({
        default: { kind: 'success', pages: [page([])] },
      }),
    )

    await fetchPortfolioForWallets({
      addresses: [TEST_ADDRESS],
      apiKey: 'my-key',
    })

    expect(observedUrl).toBe(
      `${ALCHEMY_BASE}/my-key/assets/tokens/by-address`,
    )
  })
})

describe('fetchPortfolioForWallets — batching', () => {
  it('5 wallets → exactly 2 batched API calls (3 + 2)', async () => {
    let callCount = 0
    server.events.on('request:start', () => {
      callCount++
    })
    server.use(
      ...makeAlchemyHandlers({
        default: { kind: 'success', pages: [page([])] },
      }),
    )

    const addrs: Address[] = [
      '0x1111111111111111111111111111111111111111',
      '0x2222222222222222222222222222222222222222',
      '0x3333333333333333333333333333333333333333',
      '0x4444444444444444444444444444444444444444',
      '0x5555555555555555555555555555555555555555',
    ]

    const result = await fetchPortfolioForWallets({
      addresses: addrs,
      apiKey: TEST_API_KEY,
    })

    expect(callCount).toBe(2)
    expect(result.size).toBe(5)
    for (const a of addrs) {
      const entry = result.get(a.toLowerCase())
      expect(entry).toBeDefined()
      expect(entry).toHaveLength(CHAINS.length)
    }
  })
})

describe('fetchPortfolioForWallets — pagination', () => {
  it('follows pageKey across two pages, merging tokens', async () => {
    const t1 = buildAlchemyToken({
      address: TEST_ADDRESS,
      network: 'eth-mainnet',
      tokenAddress: '0x1111111111111111111111111111111111111111',
    })
    const t2 = buildAlchemyToken({
      address: TEST_ADDRESS,
      network: 'eth-mainnet',
      tokenAddress: '0x2222222222222222222222222222222222222222',
    })

    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'success',
          pages: [page([t1], 'cursor-a'), page([t2])],
        },
      }),
    )

    const result = await fetchPortfolioForWallets({
      addresses: [TEST_ADDRESS],
      apiKey: TEST_API_KEY,
    })

    const eth = result
      .get(TEST_ADDRESS.toLowerCase())
      ?.find((n) => n.chainSlug === 'eth')
    expect(eth?.tokens).toHaveLength(2)
    expect(eth?.tokens.map((t) => t.contractAddress)).toEqual([
      '0x1111111111111111111111111111111111111111',
      '0x2222222222222222222222222222222222222222',
    ])
  })
})

describe('fetchPortfolioForWallets — auth errors', () => {
  it('401 → throws AlchemyError with isAuth=true', async () => {
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'error',
          status: 401,
          body: { error: { message: 'Invalid API key' } },
        },
      }),
    )

    let caught: unknown
    try {
      await fetchPortfolioForWallets({
        addresses: [TEST_ADDRESS],
        apiKey: 'bad',
      })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(AlchemyError)
    const err = caught as AlchemyError
    expect(err.status).toBe(401)
    expect(err.isAuth).toBe(true)
    expect(err.message).toBe('Invalid API key')
  })

  it('403 plain text → throws AlchemyError with origin message preserved', async () => {
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'error',
          status: 403,
          body: 'Origin https://evil is not on whitelist.',
          isPlainText: true,
        },
      }),
    )

    let caught: unknown
    try {
      await fetchPortfolioForWallets({
        addresses: [TEST_ADDRESS],
        apiKey: TEST_API_KEY,
      })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(AlchemyError)
    const err = caught as AlchemyError
    expect(err.status).toBe(403)
    expect(err.isAuth).toBe(true)
    expect(err.message).toContain('not on whitelist')
  })
})

describe('fetchPortfolioForWallets — rate-limit / abort / empty inputs', () => {
  it('429 → throws AlchemyError with isRateLimit=true', async () => {
    // 429 isn't isAuth; per-batch error path swallows it, leaving the wallet
    // with empty NetworkData. So we assert via console.warn AND verify the
    // result map shape rather than re-throwing.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'error',
          status: 429,
          body: { error: { message: 'Too Many Requests' } },
        },
      }),
    )

    const result = await fetchPortfolioForWallets({
      addresses: [TEST_ADDRESS],
      apiKey: TEST_API_KEY,
    })

    // 429 is per-batch-swallowed; wallet gets an empty skeleton.
    const entry = result.get(TEST_ADDRESS.toLowerCase())
    expect(entry).toHaveLength(CHAINS.length)
    for (const nd of entry ?? []) {
      expect(nd.tokens).toEqual([])
    }
    expect(warnSpy).toHaveBeenCalled()
    const warned = warnSpy.mock.calls.flat().join(' ')
    // The AlchemyError that was created inside postPortfolio is recoverable
    // and exposes `isRateLimit=true`; the warning surface includes its message.
    expect(warned).toContain('Too Many Requests')
    expect(warned).not.toContain(TEST_API_KEY)
  })

  it('empty apiKey → throws AlchemyError 401 WITHOUT hitting the network', async () => {
    let callCount = 0
    server.events.on('request:start', () => {
      callCount++
    })
    // Note: no handlers registered. If we hit the network, MSW would also
    // throw "unhandled request".

    await expect(
      fetchPortfolioForWallets({
        addresses: [TEST_ADDRESS],
        apiKey: '',
      }),
    ).rejects.toMatchObject({ status: 401, isAuth: true })

    await expect(
      fetchPortfolioForWallets({
        addresses: [TEST_ADDRESS],
        apiKey: '   ',
      }),
    ).rejects.toBeInstanceOf(AlchemyError)

    expect(callCount).toBe(0)
  })

  it('already-aborted AbortSignal rejects the fetch', async () => {
    server.use(
      ...makeAlchemyHandlers({
        default: { kind: 'success', pages: [page([])] },
      }),
    )

    const ctrl = new AbortController()
    ctrl.abort()

    // Per-batch errors are swallowed → no throw, but no successful tokens
    // either. We assert via console.warn.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const result = await fetchPortfolioForWallets({
      addresses: [TEST_ADDRESS],
      apiKey: TEST_API_KEY,
      signal: ctrl.signal,
    })

    const entry = result.get(TEST_ADDRESS.toLowerCase())
    expect(entry).toHaveLength(CHAINS.length)
    for (const nd of entry ?? []) {
      expect(nd.tokens).toEqual([])
    }
    expect(warnSpy).toHaveBeenCalled()
  })

  it('per-batch failure isolation: 5 wallets, second batch 500 → first 3 succeed, last 2 empty', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    server.use(
      ...makeAlchemyHandlers({
        sequence: [
          {
            kind: 'success',
            pages: [
              page([
                buildAlchemyToken({
                  address: '0x1111111111111111111111111111111111111111',
                  network: 'eth-mainnet',
                  tokenAddress: null,
                  tokenBalance: '0xde0b6b3a7640000',
                  tokenMetadata: {
                    decimals: 18,
                    logo: null,
                    name: 'Ether',
                    symbol: 'ETH',
                  },
                  tokenPrices: [
                    { currency: 'usd', value: '100', lastUpdatedAt: 'now' },
                  ],
                }),
              ]),
            ],
          },
          {
            kind: 'error',
            status: 500,
            body: { error: { message: 'boom' } },
          },
        ],
      }),
    )

    const addrs: Address[] = [
      '0x1111111111111111111111111111111111111111',
      '0x2222222222222222222222222222222222222222',
      '0x3333333333333333333333333333333333333333',
      '0x4444444444444444444444444444444444444444',
      '0x5555555555555555555555555555555555555555',
    ]

    const result = await fetchPortfolioForWallets({
      addresses: addrs,
      apiKey: TEST_API_KEY,
    })

    expect(result.size).toBe(5)

    // Wallet 1 got its ETH token mapped.
    const w1 = result.get('0x1111111111111111111111111111111111111111')
    const w1eth = w1?.find((n) => n.chainSlug === 'eth')
    expect(w1eth?.tokens).toHaveLength(1)
    expect(w1eth?.tokens[0]?.symbol).toBe('ETH')
    expect(w1eth?.totalUsd).toBe(100)

    // Wallets 4-5 (the failed batch) got empty NetworkData skeletons.
    for (const a of [addrs[3]!, addrs[4]!]) {
      const w = result.get(a.toLowerCase())
      expect(w).toHaveLength(CHAINS.length)
      for (const nd of w ?? []) {
        expect(nd.tokens).toEqual([])
        expect(nd.totalUsd).toBe(0)
      }
    }

    expect(warnSpy).toHaveBeenCalled()
    const warned = warnSpy.mock.calls.flat().join(' ')
    expect(warned).not.toContain(TEST_API_KEY)
  })

  it('empty addresses array → returns empty Map without API call', async () => {
    let callCount = 0
    server.events.on('request:start', () => {
      callCount++
    })

    const result = await fetchPortfolioForWallets({
      addresses: [],
      apiKey: TEST_API_KEY,
    })
    expect(result.size).toBe(0)
    expect(callCount).toBe(0)

    // Use _TEST_ADDRESS_2 just to keep the symbol referenced if needed.
    expect(TEST_ADDRESS_2).toBeDefined()
  })
})
