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

import { fetchWalletPortfolio } from '@/lib/portfolioClient'
import {
  ALCHEMY_CHAINS,
  CHAINS,
  MORALIS_CHAINS,
} from '@/lib/chains'
import { makeHandlers } from '@/test/handlers'
import { makeAlchemyHandlers } from '@/test/alchemyHandlers'
import type {
  Address,
  MoralisToken,
  MoralisTokensResponse,
} from '@/types'
import type { AlchemyToken } from '@/lib/alchemyClient'

const TEST_ADDRESS = '0xabcabcabcabcabcabcabcabcabcabcabcabcabca' as Address
const MORALIS_KEY = 'moralis-test-key'
const ALCHEMY_KEY = 'alchemy-test-key'

// ---- Fixtures --------------------------------------------------------------

function buildMoralisToken(overrides: Partial<MoralisToken> = {}): MoralisToken {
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
    usd_price: 2,
    usd_value: 2,
    ...overrides,
  }
}

function buildMoralisPage(
  result: MoralisToken[],
  cursor: string | null = null,
): MoralisTokensResponse {
  return { cursor, page: 0, page_size: 100, result }
}

function buildAlchemyToken(
  overrides: Partial<AlchemyToken> = {},
): AlchemyToken {
  return {
    address: TEST_ADDRESS,
    network: 'zksync-mainnet',
    tokenAddress: null,
    tokenBalance: '0xde0b6b3a7640000',
    tokenMetadata: {
      decimals: 18,
      logo: null,
      name: 'Ether',
      symbol: 'ETH',
    },
    tokenPrices: [
      { currency: 'usd', value: '4000', lastUpdatedAt: '2026-01-01' },
    ],
    error: null,
    ...overrides,
  }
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

describe('fetchWalletPortfolio', () => {
  it('both keys + both providers succeed → 21 NetworkData entries (20 moralis + 1 alchemy)', async () => {
    server.use(
      ...makeHandlers({
        default: {
          kind: 'success',
          pages: [
            buildMoralisPage([
              buildMoralisToken({ symbol: 'A', usd_value: 5, usd_price: 5 }),
            ]),
          ],
        },
      }),
      ...makeAlchemyHandlers({
        default: {
          kind: 'success',
          pages: [{ tokens: [buildAlchemyToken()] }],
        },
      }),
    )

    const result = await fetchWalletPortfolio({
      address: TEST_ADDRESS,
      apiKeys: {
        moralisApiKey: MORALIS_KEY,
        alchemyApiKey: ALCHEMY_KEY,
      },
    })

    expect(result).toHaveLength(CHAINS.length)
    expect(result.length).toBe(MORALIS_CHAINS.length + ALCHEMY_CHAINS.length)

    const slugs = result.map((n) => n.chainSlug)
    expect(slugs).toContain('eth')
    expect(slugs).toContain('zksync-era')

    const eth = result.find((n) => n.chainSlug === 'eth')
    expect(eth?.tokens).toHaveLength(1)
    expect(eth?.tokens[0]?.symbol).toBe('A')
    expect(eth?.totalUsd).toBe(5)

    const zk = result.find((n) => n.chainSlug === 'zksync-era')
    expect(zk?.tokens).toHaveLength(1)
    expect(zk?.tokens[0]?.symbol).toBe('ETH')
    expect(zk?.totalUsd).toBe(4000)
  })

  it('only moralisApiKey → 21 entries; alchemy chains empty without an HTTP call', async () => {
    // Note: NO alchemy handler is registered. If portfolioClient tried to
    // hit Alchemy, MSW would raise "unhandled request" because of
    // `onUnhandledRequest: 'error'`. That's the assertion we want.
    server.use(
      ...makeHandlers({
        default: {
          kind: 'success',
          pages: [
            buildMoralisPage([
              buildMoralisToken({ symbol: 'X', usd_value: 1, usd_price: 1 }),
            ]),
          ],
        },
      }),
    )

    const result = await fetchWalletPortfolio({
      address: TEST_ADDRESS,
      apiKeys: { moralisApiKey: MORALIS_KEY, alchemyApiKey: '' },
    })

    expect(result).toHaveLength(CHAINS.length)
    const eth = result.find((n) => n.chainSlug === 'eth')
    expect(eth?.tokens[0]?.symbol).toBe('X')

    const zk = result.find((n) => n.chainSlug === 'zksync-era')
    expect(zk).toBeDefined()
    expect(zk?.tokens).toEqual([])
    expect(zk?.totalUsd).toBe(0)
  })

  it('only alchemyApiKey → 21 entries; moralis chains empty without an HTTP call', async () => {
    server.use(
      ...makeAlchemyHandlers({
        default: {
          kind: 'success',
          pages: [{ tokens: [buildAlchemyToken()] }],
        },
      }),
    )

    const result = await fetchWalletPortfolio({
      address: TEST_ADDRESS,
      apiKeys: { moralisApiKey: '', alchemyApiKey: ALCHEMY_KEY },
    })

    expect(result).toHaveLength(CHAINS.length)
    const zk = result.find((n) => n.chainSlug === 'zksync-era')
    expect(zk?.tokens).toHaveLength(1)
    expect(zk?.tokens[0]?.symbol).toBe('ETH')

    // Every moralis chain entry exists but has zero tokens.
    for (const c of MORALIS_CHAINS) {
      const entry = result.find((n) => n.chainSlug === c.slug)
      expect(entry).toBeDefined()
      expect(entry?.tokens).toEqual([])
      expect(entry?.totalUsd).toBe(0)
    }
  })

  it('both keys empty → 21 entries all empty, never throws', async () => {
    const result = await fetchWalletPortfolio({
      address: TEST_ADDRESS,
      apiKeys: { moralisApiKey: '', alchemyApiKey: '' },
    })

    expect(result).toHaveLength(CHAINS.length)
    for (const n of result) {
      expect(n.tokens).toEqual([])
      expect(n.totalUsd).toBe(0)
    }

    // Both moralis and alchemy chains represented.
    const slugs = result.map((n) => n.chainSlug)
    expect(slugs).toContain('eth')
    expect(slugs).toContain('zksync-era')
  })

  it('moralis-side errors do not break the alchemy result (provider isolation)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    server.use(
      ...makeHandlers({
        default: { kind: 'error', status: 500, body: { message: 'boom' } },
      }),
      ...makeAlchemyHandlers({
        default: {
          kind: 'success',
          pages: [{ tokens: [buildAlchemyToken()] }],
        },
      }),
    )

    const result = await fetchWalletPortfolio({
      address: TEST_ADDRESS,
      apiKeys: { moralisApiKey: MORALIS_KEY, alchemyApiKey: ALCHEMY_KEY },
    })

    expect(result).toHaveLength(CHAINS.length)
    // Moralis chains all degraded to empty.
    const eth = result.find((n) => n.chainSlug === 'eth')
    expect(eth?.tokens).toEqual([])
    // Alchemy chain still resolved successfully.
    const zk = result.find((n) => n.chainSlug === 'zksync-era')
    expect(zk?.tokens).toHaveLength(1)

    expect(warnSpy).toHaveBeenCalled()
  })
})
