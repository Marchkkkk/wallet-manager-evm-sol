import { setupServer } from 'msw/node'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest'

import type { Address } from 'viem'

import {
  ALLOWANCE_HOLDER_ADDRESS,
  SUPPORTED_0X_CHAIN_IDS,
  ZeroExError,
  ZEROX_BASE,
  computeUnitPrice,
  getPrice,
  getQuote,
  isNativeToken,
} from '@/lib/swapClient'
import {
  buildZeroExQuote,
  makeZeroExHandlers,
} from '@/test/zeroExHandlers'

// USDC mainnet
const SELL_TOKEN: Address = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
// WETH mainnet
const BUY_TOKEN: Address = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
const TAKER: Address = '0x1111111111111111111111111111111111111111'
const NATIVE: Address = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'

const cfg = { apiKey: 'TEST-KEY' }

describe('ZEROX_BASE / constants', () => {
  it('points at the production 0x base host', () => {
    expect(ZEROX_BASE).toBe('https://api.0x.org')
  })

  it('exports the canonical allowance-holder address for sanity', () => {
    expect(ALLOWANCE_HOLDER_ADDRESS).toBe(
      '0x0000000000001fF3684f28c67538d4D072C22734',
    )
  })

  it('supports exactly the 8 chainIds that 0x v2 covers', () => {
    expect(SUPPORTED_0X_CHAIN_IDS.size).toBe(8)
    for (const id of [1, 10, 56, 137, 8453, 42161, 43114, 59144]) {
      expect(SUPPORTED_0X_CHAIN_IDS.has(id)).toBe(true)
    }
    for (const id of [100, 7777777, 324]) {
      expect(SUPPORTED_0X_CHAIN_IDS.has(id)).toBe(false)
    }
  })
})

describe('isNativeToken', () => {
  it('matches the sentinel regardless of casing', () => {
    expect(isNativeToken(NATIVE)).toBe(true)
    expect(
      isNativeToken('0xEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE'),
    ).toBe(true)
  })

  it('rejects any other address', () => {
    expect(isNativeToken(SELL_TOKEN)).toBe(false)
    expect(isNativeToken(BUY_TOKEN)).toBe(false)
  })
})

describe('computeUnitPrice', () => {
  it('1 USDC (6dec) → 0.001 ETH (18dec) yields ~0.001', () => {
    const price = computeUnitPrice(
      { sellAmount: '1000000', buyAmount: '1000000000000000' },
      6,
      18,
    )
    expect(price).toBeCloseTo(0.001, 8)
  })

  it('returns 0 when sellAmount is "0"', () => {
    expect(
      computeUnitPrice({ sellAmount: '0', buyAmount: '1' }, 18, 18),
    ).toBe(0)
  })

  it('handles very large bigint inputs without overflowing', () => {
    // 1 WETH (18 dec) → 4000 USDC (6 dec) = 4000 USDC per WETH.
    const price = computeUnitPrice(
      {
        sellAmount: '1000000000000000000',
        buyAmount: '4000000000',
      },
      18,
      6,
    )
    expect(price).toBeCloseTo(4000, 6)
  })

  it('returns 0 for malformed numeric strings', () => {
    expect(
      computeUnitPrice({ sellAmount: 'NaN', buyAmount: '1' }, 18, 18),
    ).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Validation paths (no MSW needed)
// ---------------------------------------------------------------------------

describe('getQuote — synchronous validation', () => {
  it('throws synchronously without taker', async () => {
    await expect(
      getQuote(
        // @ts-expect-error — deliberately missing taker
        {
          chainId: 1,
          sellToken: SELL_TOKEN,
          buyToken: BUY_TOKEN,
          sellAmount: 100n,
        },
        cfg,
      ),
    ).rejects.toThrow(ZeroExError)
  })
})

describe('common synchronous validation', () => {
  it('throws when both sellAmount and buyAmount are provided', async () => {
    await expect(
      getPrice(
        {
          chainId: 1,
          sellToken: SELL_TOKEN,
          buyToken: BUY_TOKEN,
          sellAmount: 100n,
          buyAmount: 200n,
        },
        cfg,
      ),
    ).rejects.toThrowError(/sellAmount OR buyAmount/i)
  })

  it('throws when neither sellAmount nor buyAmount are provided', async () => {
    await expect(
      getPrice(
        {
          chainId: 1,
          sellToken: SELL_TOKEN,
          buyToken: BUY_TOKEN,
        },
        cfg,
      ),
    ).rejects.toThrowError(/one of sellAmount or buyAmount/i)
  })

  it('throws synchronously for an unsupported chainId (e.g. Gnosis 100)', async () => {
    await expect(
      getPrice(
        {
          chainId: 100,
          sellToken: SELL_TOKEN,
          buyToken: BUY_TOKEN,
          sellAmount: 100n,
        },
        cfg,
      ),
    ).rejects.toThrowError(/does not support/i)
  })

  it('throws synchronously on empty apiKey (no network call)', async () => {
    await expect(
      getPrice(
        {
          chainId: 1,
          sellToken: SELL_TOKEN,
          buyToken: BUY_TOKEN,
          sellAmount: 100n,
        },
        { apiKey: '' },
      ),
    ).rejects.toThrowError(/api key required/i)
  })

  it('whitespace-only apiKey is rejected just like empty', async () => {
    await expect(
      getPrice(
        {
          chainId: 1,
          sellToken: SELL_TOKEN,
          buyToken: BUY_TOKEN,
          sellAmount: 100n,
        },
        { apiKey: '   ' },
      ),
    ).rejects.toThrowError(/api key required/i)
  })
})

// ---------------------------------------------------------------------------
// MSW-mocked happy + error paths
// ---------------------------------------------------------------------------

describe('getPrice — MSW happy path', () => {
  const server = setupServer(...makeZeroExHandlers())
  beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers(...makeZeroExHandlers())
  })
  afterAll(() => {
    server.close()
  })

  it('returns the canonical schema; computeUnitPrice matches', async () => {
    const res = await getPrice(
      {
        chainId: 1,
        sellToken: SELL_TOKEN,
        buyToken: BUY_TOKEN,
        sellAmount: 1_000_000n, // 1 USDC
      },
      cfg,
    )
    expect(res.liquidityAvailable).toBe(true)
    expect(res.sellAmount).toBe('1000000')
    expect(res.buyAmount).toBe('1000000000000000')
    expect(res.allowanceTarget).toBe(ALLOWANCE_HOLDER_ADDRESS)
    expect(res.issues).toBeDefined()
    expect(res.fees).toBeDefined()
    expect(typeof res.zid).toBe('string')

    expect(computeUnitPrice(res, 6, 18)).toBeCloseTo(0.001, 8)
  })

  it('sends required headers and well-formed query parameters', async () => {
    const captured: { url: string; headers: Headers }[] = []
    const listener = ({ request }: { request: Request }): void => {
      captured.push({ url: request.url, headers: request.headers })
    }
    server.events.on('request:start', listener)
    try {
      await getPrice(
        {
          chainId: 1,
          sellToken: SELL_TOKEN,
          buyToken: BUY_TOKEN,
          sellAmount: 1_000_000n,
          slippageBps: 50,
        },
        cfg,
      )
    } finally {
      server.events.removeListener('request:start', listener)
    }

    expect(captured).toHaveLength(1)
    const cap = captured[0] as { url: string; headers: Headers }
    expect(cap.headers.get('0x-api-key')).toBe('TEST-KEY')
    expect(cap.headers.get('0x-version')).toBe('v2')

    const url = new URL(cap.url)
    expect(url.pathname).toBe('/swap/allowance-holder/price')
    expect(url.searchParams.get('chainId')).toBe('1')
    expect(url.searchParams.get('sellToken')).toBe(SELL_TOKEN)
    expect(url.searchParams.get('buyToken')).toBe(BUY_TOKEN)
    expect(url.searchParams.get('sellAmount')).toBe('1000000')
    expect(url.searchParams.get('slippageBps')).toBe('50')
    expect(url.searchParams.get('taker')).toBeNull()
  })
})

describe('getQuote — MSW happy path', () => {
  const server = setupServer(...makeZeroExHandlers())
  beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers(...makeZeroExHandlers())
  })
  afterAll(() => {
    server.close()
  })

  it('returns the canonical schema including transaction', async () => {
    const res = await getQuote(
      {
        chainId: 1,
        sellToken: SELL_TOKEN,
        buyToken: BUY_TOKEN,
        sellAmount: 1_000_000n,
        taker: TAKER,
      },
      cfg,
    )
    expect(res.transaction).toBeDefined()
    expect(res.transaction.to).toMatch(/^0x[0-9a-fA-F]{40}$/)
    expect(res.transaction.data).toMatch(/^0x/)
    expect(typeof res.transaction.gas).toBe('string')
    expect(typeof res.transaction.value).toBe('string')
  })

  it('forwards `taker` in the query string', async () => {
    const seen: string[] = []
    const listener = ({ request }: { request: Request }): void => {
      seen.push(request.url)
    }
    server.events.on('request:start', listener)
    try {
      await getQuote(
        {
          chainId: 1,
          sellToken: SELL_TOKEN,
          buyToken: BUY_TOKEN,
          sellAmount: 1_000_000n,
          taker: TAKER,
        },
        cfg,
      )
    } finally {
      server.events.removeListener('request:start', listener)
    }
    expect(seen).toHaveLength(1)
    const url = new URL(seen[0] as string)
    expect(url.pathname).toBe('/swap/allowance-holder/quote')
    expect(url.searchParams.get('taker')).toBe(TAKER)
  })
})

describe('error paths via MSW', () => {
  it('401 → ZeroExError with isAuth=true', async () => {
    const server = setupServer(
      ...makeZeroExHandlers({
        default: {
          kind: 'error',
          status: 401,
          body: { message: 'Invalid API key', request_id: 'req-1' },
        },
      }),
    )
    server.listen({ onUnhandledRequest: 'error' })
    try {
      await expect(
        getPrice(
          {
            chainId: 1,
            sellToken: SELL_TOKEN,
            buyToken: BUY_TOKEN,
            sellAmount: 1_000_000n,
          },
          cfg,
        ),
      ).rejects.toMatchObject({
        name: 'ZeroExError',
        status: 401,
        isAuth: true,
        isRateLimit: false,
        isValidation: false,
        zid: 'req-1',
      })
    } finally {
      server.close()
    }
  })

  it('429 → ZeroExError with isRateLimit=true', async () => {
    const server = setupServer(
      ...makeZeroExHandlers({
        default: {
          kind: 'error',
          status: 429,
          body: { message: 'rate limited' },
        },
      }),
    )
    server.listen({ onUnhandledRequest: 'error' })
    try {
      await expect(
        getPrice(
          {
            chainId: 1,
            sellToken: SELL_TOKEN,
            buyToken: BUY_TOKEN,
            sellAmount: 1_000_000n,
          },
          cfg,
        ),
      ).rejects.toMatchObject({
        status: 429,
        isRateLimit: true,
        isAuth: false,
      })
    } finally {
      server.close()
    }
  })

  it('400 validation → isValidation=true', async () => {
    const server = setupServer(
      ...makeZeroExHandlers({
        default: {
          kind: 'error',
          status: 400,
          body: { message: 'invalid token pair' },
        },
      }),
    )
    server.listen({ onUnhandledRequest: 'error' })
    try {
      await expect(
        getPrice(
          {
            chainId: 1,
            sellToken: SELL_TOKEN,
            buyToken: BUY_TOKEN,
            sellAmount: 1_000_000n,
          },
          cfg,
        ),
      ).rejects.toMatchObject({
        status: 400,
        isValidation: true,
      })
    } finally {
      server.close()
    }
  })

  it('500 → isServer=true', async () => {
    const server = setupServer(
      ...makeZeroExHandlers({
        default: {
          kind: 'error',
          status: 500,
          body: { message: 'internal' },
        },
      }),
    )
    server.listen({ onUnhandledRequest: 'error' })
    try {
      await expect(
        getPrice(
          {
            chainId: 1,
            sellToken: SELL_TOKEN,
            buyToken: BUY_TOKEN,
            sellAmount: 1_000_000n,
          },
          cfg,
        ),
      ).rejects.toMatchObject({
        status: 500,
        isServer: true,
      })
    } finally {
      server.close()
    }
  })
})

describe('liquidityAvailable: false branch', () => {
  it('throws ZeroExError with isLiquidity=true on 200 + liquidityAvailable: false', async () => {
    const server = setupServer(
      ...makeZeroExHandlers({
        default: { kind: 'liquidity-unavailable' },
      }),
    )
    server.listen({ onUnhandledRequest: 'error' })
    try {
      await expect(
        getPrice(
          {
            chainId: 1,
            sellToken: SELL_TOKEN,
            buyToken: BUY_TOKEN,
            sellAmount: 1_000_000n,
          },
          cfg,
        ),
      ).rejects.toMatchObject({
        name: 'ZeroExError',
        status: 200,
        isLiquidity: true,
      })
    } finally {
      server.close()
    }
  })
})

describe('AbortSignal handling', () => {
  it('rejects when the signal is aborted mid-flight', async () => {
    const server = setupServer(
      ...makeZeroExHandlers({
        default: { kind: 'success', body: buildZeroExQuote() },
      }),
    )
    server.listen({ onUnhandledRequest: 'error' })
    try {
      const controller = new AbortController()
      const promise = getPrice(
        {
          chainId: 1,
          sellToken: SELL_TOKEN,
          buyToken: BUY_TOKEN,
          sellAmount: 1_000_000n,
        },
        { apiKey: 'KEY', signal: controller.signal },
      )
      controller.abort()
      await expect(promise).rejects.toThrow()
    } finally {
      server.close()
    }
  })
})
