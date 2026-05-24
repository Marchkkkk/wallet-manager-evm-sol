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
  fetchWalletAllChains,
  fetchWalletTokensOnChain,
  mapToken,
  MoralisError,
} from '@/lib/moralisClient'
import { MORALIS_CHAINS, NATIVE_TOKEN_SENTINEL } from '@/lib/chains'
import { makeHandlers } from '@/test/handlers'
import type { Address, MoralisToken, MoralisTokensResponse } from '@/types'

// ---- Test fixtures ---------------------------------------------------------

const TEST_ADDRESS = '0xabcabcabcabcabcabcabcabcabcabcabcabcabca' as Address
const TEST_API_KEY = 'test-api-key'

function buildToken(overrides: Partial<MoralisToken> = {}): MoralisToken {
  return {
    token_address: '0x1111111111111111111111111111111111111111',
    symbol: 'TKN',
    name: 'Token',
    logo: null,
    decimals: 18,
    balance: '1000000000000000000',
    balance_formatted: '1.0',
    possible_spam: false,
    verified_contract: true,
    native_token: false,
    usd_price: 1.5,
    usd_value: 1.5,
    ...overrides,
  }
}

function buildPage(
  result: MoralisToken[],
  cursor: string | null = null,
): MoralisTokensResponse {
  return { cursor, page: 0, page_size: 100, result }
}

// ---- MSW lifecycle ---------------------------------------------------------

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  vi.restoreAllMocks()
})
afterAll(() => server.close())

// ---- Tests -----------------------------------------------------------------

describe('mapToken', () => {
  it('coerces usd_price string to number (live-verified runtime drift)', () => {
    const t = buildToken({ usd_price: '1.0001', usd_value: '5.5' })
    const m = mapToken(t)
    expect(m.usdPrice).toBe(1.0001)
    expect(m.usdValue).toBe(5.5)
  })

  it('returns null usdPrice when null, and 0 usdValue when null', () => {
    const t = buildToken({ usd_price: null, usd_value: null })
    const m = mapToken(t)
    expect(m.usdPrice).toBeNull()
    expect(m.usdValue).toBe(0)
  })

  it('flags native via native_token=true OR sentinel address', () => {
    const viaFlag = mapToken(
      buildToken({ native_token: true, token_address: '0xffffffffffffffffffffffffffffffffffffffff' }),
    )
    const viaSentinel = mapToken(
      buildToken({ native_token: false, token_address: NATIVE_TOKEN_SENTINEL }),
    )
    const notNative = mapToken(
      buildToken({ native_token: false, token_address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }),
    )
    expect(viaFlag.isNative).toBe(true)
    expect(viaSentinel.isNative).toBe(true)
    expect(notNative.isNative).toBe(false)
  })

  it('treats NaN-coerceable strings as 0', () => {
    const t = buildToken({ usd_price: 'not-a-number', usd_value: 'NaN' })
    const m = mapToken(t)
    expect(m.usdPrice).toBe(0)
    expect(m.usdValue).toBe(0)
  })
})

describe('fetchWalletTokensOnChain', () => {
  it('happy path: returns the result array, ready to map', async () => {
    const tokens: MoralisToken[] = [
      buildToken({
        token_address: NATIVE_TOKEN_SENTINEL,
        symbol: 'ETH',
        name: 'Ether',
        decimals: 18,
        balance: '1709495362615127',
        balance_formatted: '0.001709495362615127',
        native_token: true,
        usd_price: 3119.4,
        usd_value: 5.33,
        logo: 'https://logos.example/eth.png',
      }),
      buildToken({
        token_address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        symbol: 'USDC',
        name: 'USD Coin',
        decimals: 6,
        balance: '100000000',
        balance_formatted: '100.0',
        usd_price: 1,
        usd_value: 100,
      }),
      buildToken({
        token_address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        symbol: 'DAI',
        name: 'Dai Stablecoin',
        decimals: 18,
        balance: '50000000000000000000',
        balance_formatted: '50.0',
        usd_price: 1,
        usd_value: 50,
      }),
    ]
    server.use(
      ...makeHandlers({
        default: { kind: 'success', pages: [buildPage(tokens)] },
      }),
    )

    const raw = await fetchWalletTokensOnChain({
      address: TEST_ADDRESS,
      chainSlug: 'eth',
      apiKey: TEST_API_KEY,
    })
    expect(raw).toHaveLength(3)

    const mapped = raw.map(mapToken)
    expect(mapped[0].isNative).toBe(true)
    expect(mapped[0].symbol).toBe('ETH')
    expect(mapped[0].usdPrice).toBe(3119.4)
    expect(mapped[0].usdValue).toBe(5.33)
    expect(mapped[0].logo).toBe('https://logos.example/eth.png')

    expect(mapped[1].isNative).toBe(false)
    expect(mapped[1].symbol).toBe('USDC')
    expect(mapped[1].decimals).toBe(6)
    expect(mapped[1].amount).toBe('100.0')
    expect(mapped[1].amountRaw).toBe('100000000')

    expect(mapped[2].symbol).toBe('DAI')
    expect(mapped[2].usdValue).toBe(50)
  })

  it('follows cursor pagination across pages', async () => {
    const page1 = buildPage(
      [buildToken({ token_address: '0x1111111111111111111111111111111111111111', symbol: 'A' })],
      'cursor-1',
    )
    const page2 = buildPage(
      [buildToken({ token_address: '0x2222222222222222222222222222222222222222', symbol: 'B' })],
      'cursor-2',
    )
    const page3 = buildPage(
      [buildToken({ token_address: '0x3333333333333333333333333333333333333333', symbol: 'C' })],
      null,
    )
    server.use(
      ...makeHandlers({
        default: { kind: 'success', pages: [page1, page2, page3] },
      }),
    )

    const result = await fetchWalletTokensOnChain({
      address: TEST_ADDRESS,
      chainSlug: 'eth',
      apiKey: TEST_API_KEY,
    })
    expect(result).toHaveLength(3)
    expect(result.map((t) => t.symbol)).toEqual(['A', 'B', 'C'])
  })

  it('throws MoralisError with isAuth=true on 401', async () => {
    server.use(
      ...makeHandlers({
        default: {
          kind: 'error',
          status: 401,
          body: { message: 'Token is invalid format' },
        },
      }),
    )

    let caught: unknown
    try {
      await fetchWalletTokensOnChain({
        address: TEST_ADDRESS,
        chainSlug: 'eth',
        apiKey: 'bad-key',
      })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(MoralisError)
    const err = caught as MoralisError
    expect(err.status).toBe(401)
    expect(err.isAuth).toBe(true)
    expect(err.isRateLimit).toBe(false)
    expect(err.message).toBe('Token is invalid format')
  })

  it('throws MoralisError with isRateLimit=true on 429', async () => {
    server.use(
      ...makeHandlers({
        default: {
          kind: 'error',
          status: 429,
          body: { message: 'Too many requests' },
        },
      }),
    )

    let caught: unknown
    try {
      await fetchWalletTokensOnChain({
        address: TEST_ADDRESS,
        chainSlug: 'eth',
        apiKey: TEST_API_KEY,
      })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(MoralisError)
    const err = caught as MoralisError
    expect(err.status).toBe(429)
    expect(err.isRateLimit).toBe(true)
    expect(err.isAuth).toBe(false)
    expect(err.message).toBe('Too many requests')
  })

  it('rejects when AbortSignal is already aborted', async () => {
    server.use(
      ...makeHandlers({
        default: { kind: 'success', pages: [buildPage([])] },
      }),
    )

    const ctrl = new AbortController()
    ctrl.abort()
    await expect(
      fetchWalletTokensOnChain({
        address: TEST_ADDRESS,
        chainSlug: 'eth',
        apiKey: TEST_API_KEY,
        signal: ctrl.signal,
      }),
    ).rejects.toThrow()
  })
})

describe('fetchWalletAllChains', () => {
  it('throws MoralisError when apiKey is empty or whitespace', async () => {
    await expect(
      fetchWalletAllChains({ address: TEST_ADDRESS, apiKey: '' }),
    ).rejects.toBeInstanceOf(MoralisError)

    await expect(
      fetchWalletAllChains({ address: TEST_ADDRESS, apiKey: '   ' }),
    ).rejects.toMatchObject({ status: 401, isAuth: true })
  })

  it('swallows per-chain failures and console.warns', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const successTokens = [
      buildToken({ symbol: 'X', usd_value: 10, usd_price: 10 }),
    ]
    server.use(
      ...makeHandlers({
        byChain: {
          eth: { kind: 'error', status: 500, body: { message: 'boom' } },
        },
        default: {
          kind: 'success',
          pages: [buildPage(successTokens)],
        },
      }),
    )

    const result = await fetchWalletAllChains({
      address: TEST_ADDRESS,
      apiKey: TEST_API_KEY,
    })

    // fetchWalletAllChains is scoped to MORALIS_CHAINS only (Alchemy chains
    // like ZKsync Era are served by a different client).
    expect(result).toHaveLength(MORALIS_CHAINS.length)
    expect(result.map((n) => n.chainSlug)).not.toContain('zksync-era')

    const eth = result.find((n) => n.chainSlug === 'eth')
    expect(eth).toBeDefined()
    expect(eth?.tokens).toEqual([])
    expect(eth?.totalUsd).toBe(0)

    const bsc = result.find((n) => n.chainSlug === 'bsc')
    expect(bsc?.tokens).toHaveLength(1)
    expect(bsc?.tokens[0].symbol).toBe('X')

    expect(warnSpy).toHaveBeenCalled()
    const warned = warnSpy.mock.calls.flat().join(' ')
    expect(warned).toContain('eth')
    expect(warned).not.toContain(TEST_API_KEY)
  })

  it('sums totalUsd per chain', async () => {
    const tokens = [
      buildToken({ symbol: 'A', usd_value: 1, usd_price: 1 }),
      buildToken({ symbol: 'B', usd_value: 2, usd_price: 2 }),
      buildToken({ symbol: 'C', usd_value: 3, usd_price: 3 }),
    ]
    server.use(
      ...makeHandlers({
        byChain: {
          bsc: { kind: 'success', pages: [buildPage(tokens)] },
        },
        default: { kind: 'success', pages: [buildPage([])] },
      }),
    )

    const result = await fetchWalletAllChains({
      address: TEST_ADDRESS,
      apiKey: TEST_API_KEY,
    })

    const bsc = result.find((n) => n.chainSlug === 'bsc')
    expect(bsc).toBeDefined()
    expect(bsc?.totalUsd).toBe(6)
    expect(bsc?.tokens.map((t) => t.symbol)).toEqual(['A', 'B', 'C'])

    const empty = result.find((n) => n.chainSlug === 'polygon')
    expect(empty?.tokens).toEqual([])
    expect(empty?.totalUsd).toBe(0)
  })
})
