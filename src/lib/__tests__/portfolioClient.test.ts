import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { setupServer } from 'msw/node'

import {
  fetchPortfoliosForWallets,
  fetchWalletPortfolio,
} from '@/lib/portfolioClient'
import { AlchemyError, type AlchemyToken } from '@/lib/alchemyClient'
import { CHAINS } from '@/lib/chains'
import { cacheClear } from '@/lib/cache'
import { makeAlchemyHandlers, type AlchemyPage } from '@/test/alchemyHandlers'
import type { Address } from '@/types'

// ---- Fixtures --------------------------------------------------------------

const ADDR_A = '0x1111111111111111111111111111111111111111' as Address
const ADDR_B = '0x2222222222222222222222222222222222222222' as Address
const ADDR_C = '0x3333333333333333333333333333333333333333' as Address
const API_KEY = 'test-api-key'

function buildAlchemyToken(overrides: Partial<AlchemyToken> = {}): AlchemyToken {
  return {
    address: ADDR_A,
    network: 'eth-mainnet',
    tokenAddress: null,
    tokenBalance: '0xde0b6b3a7640000', // 1.0 native
    tokenMetadata: {
      decimals: 18,
      logo: null,
      name: 'Ether',
      symbol: 'ETH',
    },
    tokenPrices: [{ currency: 'usd', value: '4000', lastUpdatedAt: 'now' }],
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

beforeEach(() => {
  cacheClear()
  localStorage.clear()
})

afterEach(() => {
  server.resetHandlers()
  vi.restoreAllMocks()
})

afterAll(() => server.close())

// ---- Tests -----------------------------------------------------------------

describe('fetchWalletPortfolio — cache miss', () => {
  it('hits Alchemy on first call, writes cache, returns 12 NetworkData entries', async () => {
    let callCount = 0
    server.events.on('request:start', () => {
      callCount++
    })
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'success',
          pages: [page([buildAlchemyToken({ address: ADDR_A })])],
        },
      }),
    )

    const result = await fetchWalletPortfolio({
      address: ADDR_A,
      apiKey: API_KEY,
    })

    expect(callCount).toBe(1)
    expect(result).toHaveLength(CHAINS.length)
    const eth = result.find((n) => n.chainSlug === 'eth')
    expect(eth?.tokens).toHaveLength(1)
    expect(eth?.tokens[0]?.symbol).toBe('ETH')
    expect(eth?.totalUsd).toBe(4000)
  })
})

describe('fetchWalletPortfolio — cache hit', () => {
  it('does not hit Alchemy on the second call for the same (address, apiKey)', async () => {
    let callCount = 0
    server.events.on('request:start', () => {
      callCount++
    })
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'success',
          pages: [page([buildAlchemyToken({ address: ADDR_A })])],
        },
      }),
    )

    await fetchWalletPortfolio({ address: ADDR_A, apiKey: API_KEY })
    expect(callCount).toBe(1)

    await fetchWalletPortfolio({ address: ADDR_A, apiKey: API_KEY })
    // No second HTTP call — fully resolved from cache.
    expect(callCount).toBe(1)
  })
})

describe('fetchPortfoliosForWallets — multi-wallet all cached', () => {
  it('does not hit Alchemy when every address has a fresh cache entry', async () => {
    let callCount = 0
    server.events.on('request:start', () => {
      callCount++
    })
    server.use(
      ...makeAlchemyHandlers({
        default: { kind: 'success', pages: [page([])] },
      }),
    )

    // Warm the cache with 3 distinct fetches.
    await fetchWalletPortfolio({ address: ADDR_A, apiKey: API_KEY })
    await fetchWalletPortfolio({ address: ADDR_B, apiKey: API_KEY })
    await fetchWalletPortfolio({ address: ADDR_C, apiKey: API_KEY })
    expect(callCount).toBe(3)

    const result = await fetchPortfoliosForWallets({
      addresses: [ADDR_A, ADDR_B, ADDR_C],
      apiKey: API_KEY,
    })

    // No new requests.
    expect(callCount).toBe(3)
    expect(result.size).toBe(3)
  })
})

describe('fetchPortfoliosForWallets — partial cache', () => {
  it('hits Alchemy ONLY for the uncached addresses', async () => {
    // Warm cache for ADDR_A only.
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'success',
          pages: [page([buildAlchemyToken({ address: ADDR_A })])],
        },
      }),
    )
    await fetchWalletPortfolio({ address: ADDR_A, apiKey: API_KEY })

    // Now spy on the network and call for A, B, C.
    let observedBody: unknown
    server.events.on('request:start', async ({ request }) => {
      observedBody = await request.clone().json()
    })

    server.resetHandlers()
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'success',
          pages: [
            page([
              buildAlchemyToken({ address: ADDR_B }),
              buildAlchemyToken({ address: ADDR_C }),
            ]),
          ],
        },
      }),
    )

    // ADDRESSES_PER_BATCH=1 → cache misses fire 1 request per wallet.
    // Track every body sent so we can assert across all of them.
    const observedBodies: Array<{ addresses: Array<{ address: string }> }> = []
    server.events.on('request:start', async ({ request }) => {
      const json = (await request.clone().json()) as {
        addresses: Array<{ address: string }>
      }
      observedBodies.push(json)
    })

    const result = await fetchPortfoliosForWallets({
      addresses: [ADDR_A, ADDR_B, ADDR_C],
      apiKey: API_KEY,
    })

    expect(result.size).toBe(3)
    // The cache-miss path should ONLY query B and C — never A (warmed cache).
    // observedBody is set by the earlier listener too; we re-read via the
    // dedicated bodies array.
    expect(observedBody).toBeDefined()
    const sentAddrs = observedBodies
      .flatMap((b) => b.addresses.map((a) => a.address.toLowerCase()))
      .sort()
    expect(sentAddrs).toEqual([ADDR_B.toLowerCase(), ADDR_C.toLowerCase()])
  })
})

describe('portfolioClient — cache key isolation', () => {
  it('different apiKeys do NOT share cache entries', async () => {
    let callCount = 0
    server.events.on('request:start', () => {
      callCount++
    })
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'success',
          pages: [page([buildAlchemyToken({ address: ADDR_A })])],
        },
      }),
    )

    await fetchWalletPortfolio({ address: ADDR_A, apiKey: 'key-one' })
    expect(callCount).toBe(1)

    // Same address but a DIFFERENT apiKey must miss the cache.
    await fetchWalletPortfolio({ address: ADDR_A, apiKey: 'key-two' })
    expect(callCount).toBe(2)
  })
})

describe('portfolioClient — empty apiKey', () => {
  it('throws AlchemyError 401 without a network call', async () => {
    let callCount = 0
    server.events.on('request:start', () => {
      callCount++
    })

    await expect(
      fetchWalletPortfolio({ address: ADDR_A, apiKey: '' }),
    ).rejects.toBeInstanceOf(AlchemyError)
    await expect(
      fetchWalletPortfolio({ address: ADDR_A, apiKey: '   ' }),
    ).rejects.toMatchObject({ status: 401, isAuth: true })

    expect(callCount).toBe(0)
  })
})
