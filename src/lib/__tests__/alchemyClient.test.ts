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
  AlchemyError,
  ALCHEMY_BASE,
  fetchAlchemyAllChains,
  fetchAlchemyTokens,
  formatUnitsDecimal,
  mapAlchemyToken,
  type AlchemyToken,
} from '@/lib/alchemyClient'
import {
  ALCHEMY_CHAINS,
  chainBySlug,
  NATIVE_TOKEN_SENTINEL,
} from '@/lib/chains'
import { makeAlchemyHandlers, type AlchemyPage } from '@/test/alchemyHandlers'
import type { Address } from '@/types'

// ---- Fixtures --------------------------------------------------------------

const TEST_ADDRESS = '0xabcabcabcabcabcabcabcabcabcabcabcabcabca' as Address
const TEST_API_KEY = 'test-alchemy-key'
const ZKSYNC = chainBySlug['zksync-era']

function buildAlchemyToken(overrides: Partial<AlchemyToken> = {}): AlchemyToken {
  return {
    address: TEST_ADDRESS,
    network: 'zksync-mainnet',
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
      buildAlchemyToken({
        tokenPrices: [],
      }),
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

// ---- fetchAlchemyTokens ----------------------------------------------------

describe('fetchAlchemyTokens', () => {
  it('happy path: returns the tokens array with metadata', async () => {
    const tokens = [
      buildAlchemyToken({
        tokenAddress: null,
        tokenBalance: '0xde0b6b3a7640000',
        tokenMetadata: { decimals: 18, logo: null, name: 'Ether', symbol: 'ETH' },
        tokenPrices: [{ currency: 'usd', value: '3000', lastUpdatedAt: 'now' }],
      }),
      buildAlchemyToken({
        tokenAddress: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        tokenBalance: '0x5f5e100',
        tokenMetadata: { decimals: 6, logo: null, name: 'USD Coin', symbol: 'USDC' },
      }),
    ]
    server.use(
      ...makeAlchemyHandlers({ default: { kind: 'success', pages: [page(tokens)] } }),
    )

    const raw = await fetchAlchemyTokens({
      address: TEST_ADDRESS,
      chain: ZKSYNC,
      apiKey: TEST_API_KEY,
    })
    expect(raw).toHaveLength(2)
    expect(raw[0]?.tokenAddress).toBeNull()
    expect(raw[1]?.tokenMetadata?.symbol).toBe('USDC')
  })

  it('follows pageKey cursor across multiple pages', async () => {
    const p1 = page(
      [buildAlchemyToken({ tokenAddress: '0x1111111111111111111111111111111111111111' })],
      'cursor-a',
    )
    const p2 = page(
      [buildAlchemyToken({ tokenAddress: '0x2222222222222222222222222222222222222222' })],
      'cursor-b',
    )
    const p3 = page([
      buildAlchemyToken({ tokenAddress: '0x3333333333333333333333333333333333333333' }),
    ])
    server.use(
      ...makeAlchemyHandlers({ default: { kind: 'success', pages: [p1, p2, p3] } }),
    )

    const raw = await fetchAlchemyTokens({
      address: TEST_ADDRESS,
      chain: ZKSYNC,
      apiKey: TEST_API_KEY,
    })
    expect(raw).toHaveLength(3)
    expect(raw.map((t) => t.tokenAddress)).toEqual([
      '0x1111111111111111111111111111111111111111',
      '0x2222222222222222222222222222222222222222',
      '0x3333333333333333333333333333333333333333',
    ])
  })

  it('throws AlchemyError with isAuth=true on 401 (JSON body)', async () => {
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
      await fetchAlchemyTokens({
        address: TEST_ADDRESS,
        chain: ZKSYNC,
        apiKey: 'bad',
      })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(AlchemyError)
    const err = caught as AlchemyError
    expect(err.status).toBe(401)
    expect(err.isAuth).toBe(true)
    expect(err.isRateLimit).toBe(false)
    expect(err.message).toBe('Invalid API key')
  })

  it('throws AlchemyError with isAuth=true on 403 plain text body', async () => {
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
      await fetchAlchemyTokens({
        address: TEST_ADDRESS,
        chain: ZKSYNC,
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

  it('throws AlchemyError with isRateLimit=true on 429', async () => {
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'error',
          status: 429,
          body: { error: { message: 'Too Many Requests' } },
        },
      }),
    )

    let caught: unknown
    try {
      await fetchAlchemyTokens({
        address: TEST_ADDRESS,
        chain: ZKSYNC,
        apiKey: TEST_API_KEY,
      })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(AlchemyError)
    const err = caught as AlchemyError
    expect(err.isRateLimit).toBe(true)
    expect(err.isAuth).toBe(false)
  })

  it('rejects when AbortSignal is already aborted', async () => {
    server.use(
      ...makeAlchemyHandlers({ default: { kind: 'success', pages: [page([])] } }),
    )

    const ctrl = new AbortController()
    ctrl.abort()
    await expect(
      fetchAlchemyTokens({
        address: TEST_ADDRESS,
        chain: ZKSYNC,
        apiKey: TEST_API_KEY,
        signal: ctrl.signal,
      }),
    ).rejects.toThrow()
  })

  it('uses the API key in the URL path (never logs it; verified via observed request URL)', async () => {
    let observedUrl: string | undefined
    server.events.on('request:start', ({ request }) => {
      observedUrl = request.url
    })
    server.use(
      ...makeAlchemyHandlers({ default: { kind: 'success', pages: [page([])] } }),
    )

    await fetchAlchemyTokens({
      address: TEST_ADDRESS,
      chain: ZKSYNC,
      apiKey: 'my-key',
    })
    expect(observedUrl).toBe(
      `${ALCHEMY_BASE}/my-key/assets/tokens/by-address`,
    )
  })
})

// ---- fetchAlchemyAllChains -------------------------------------------------

describe('fetchAlchemyAllChains', () => {
  it('throws AlchemyError when apiKey is empty or whitespace', async () => {
    await expect(
      fetchAlchemyAllChains({ address: TEST_ADDRESS, apiKey: '' }),
    ).rejects.toBeInstanceOf(AlchemyError)

    await expect(
      fetchAlchemyAllChains({ address: TEST_ADDRESS, apiKey: '   ' }),
    ).rejects.toMatchObject({ status: 401, isAuth: true })
  })

  it('returns one NetworkData per alchemy chain on success, with mapped tokens', async () => {
    const tokens = [
      buildAlchemyToken({
        tokenAddress: null,
        tokenBalance: '0xde0b6b3a7640000',
        tokenMetadata: { decimals: 18, logo: null, name: 'Ether', symbol: 'ETH' },
        tokenPrices: [{ currency: 'usd', value: '4000', lastUpdatedAt: 'now' }],
      }),
    ]
    server.use(
      ...makeAlchemyHandlers({ default: { kind: 'success', pages: [page(tokens)] } }),
    )

    const result = await fetchAlchemyAllChains({
      address: TEST_ADDRESS,
      apiKey: TEST_API_KEY,
    })

    expect(result).toHaveLength(ALCHEMY_CHAINS.length)
    const zk = result.find((n) => n.chainSlug === 'zksync-era')
    expect(zk).toBeDefined()
    expect(zk?.chainName).toBe('ZKsync Era')
    expect(zk?.chainHex).toBe('0x144')
    expect(zk?.tokens).toHaveLength(1)
    expect(zk?.tokens[0]?.symbol).toBe('ETH')
    expect(zk?.totalUsd).toBe(4000)
  })

  it('swallows per-chain failures and console.warns without leaking apiKey', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'error',
          status: 500,
          body: { error: { message: 'boom' } },
        },
      }),
    )

    const result = await fetchAlchemyAllChains({
      address: TEST_ADDRESS,
      apiKey: TEST_API_KEY,
    })

    expect(result).toHaveLength(ALCHEMY_CHAINS.length)
    const zk = result.find((n) => n.chainSlug === 'zksync-era')
    expect(zk?.tokens).toEqual([])
    expect(zk?.totalUsd).toBe(0)
    expect(warnSpy).toHaveBeenCalled()
    const warned = warnSpy.mock.calls.flat().join(' ')
    expect(warned).toContain('zksync-era')
    expect(warned).not.toContain(TEST_API_KEY)
  })
})
