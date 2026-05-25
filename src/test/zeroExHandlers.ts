/**
 * MSW v2 request handlers for the 0x Swap API v2 (allowance-holder endpoints).
 *
 * Mirrors the `makeAlchemyHandlers` pattern: tests pick the mock outcome
 * declaratively via `makeZeroExHandlers({ default: ... })`. For multi-call
 * tests, supply ordered `sequence` / `priceSequence` / `quoteSequence` arrays
 * — each call shifts the head off the matching queue. Once exhausted, the
 * handler falls back to `default` (or a generic success body).
 *
 * Endpoints handled:
 *   GET https://api.0x.org/swap/allowance-holder/price
 *   GET https://api.0x.org/swap/allowance-holder/quote
 *
 * Both endpoints accept the same canonical body fixture. The real /price
 * endpoint omits `transaction` (it's only on /quote), but emitting it
 * unconditionally is harmless — consumers of /price never read it and
 * `ZeroExPriceResponse` doesn't declare it, so TypeScript hides it.
 */

import { http, HttpResponse } from 'msw'

import type { Address, Hex } from 'viem'

export const ZEROX_ALLOWANCE_HOLDER_BASE =
  'https://api.0x.org/swap/allowance-holder'

export const ZEROX_PRICE_URL = `${ZEROX_ALLOWANCE_HOLDER_BASE}/price`
export const ZEROX_QUOTE_URL = `${ZEROX_ALLOWANCE_HOLDER_BASE}/quote`

/**
 * Canonical 0x v2 response body, as written by the allowance-holder
 * `/price` and `/quote` endpoints. We define it here so the MSW factory
 * and downstream tests share one source of truth for the schema.
 *
 * Deliberately excluded (these are NOT in v2; they were the v1 shape):
 *   - `tokenA`
 *   - `price`
 *   - `estimatedPriceImpact`
 */
export interface ZeroExResponseBody {
  blockNumber: string
  buyAmount: string
  sellAmount: string
  minBuyAmount: string
  buyToken: Address
  sellToken: Address
  allowanceTarget: Address | null
  liquidityAvailable: boolean
  fees: {
    integratorFee:
      | { amount: string; token: Address; type: string }
      | null
    zeroExFee:
      | { amount: string; token: Address; type: string }
      | null
    gasFee:
      | { amount: string; token: Address; type: string }
      | null
  }
  issues: {
    allowance: { actual: string; spender: Address } | null
    balance: { token: Address; actual: string; expected: string } | null
    simulationIncomplete: boolean
    invalidSourcesPassed: string[]
  }
  route: {
    fills: Array<{
      from: Address
      to: Address
      source: string
      proportionBps: string
    }>
    tokens: Array<{ address: Address; symbol: string }>
  }
  tokenMetadata: {
    buyToken: { buyTaxBps: string; sellTaxBps: string }
    sellToken: { buyTaxBps: string; sellTaxBps: string }
  }
  totalNetworkFee: string
  /** Present on /quote responses only; omit in /price test fixtures if you care. */
  transaction: {
    to: Address
    data: Hex
    gas: string
    gasPrice: string
    value: string
  }
  zid: string
}

export type ZeroExOutcome =
  | { kind: 'success'; body?: Partial<ZeroExResponseBody> }
  | { kind: 'liquidity-unavailable' }
  | {
      kind: 'error'
      status: number
      body: { message: string; request_id?: string }
    }

export interface ZeroExHandlerOpts {
  /** Applied when no sequence matches. Default: `{ kind: 'success' }`. */
  default?: ZeroExOutcome
  /** Shared FIFO queue consumed by either endpoint. */
  sequence?: ZeroExOutcome[]
  /** /price-only FIFO queue; takes precedence over `sequence` for /price calls. */
  priceSequence?: ZeroExOutcome[]
  /** /quote-only FIFO queue; takes precedence over `sequence` for /quote calls. */
  quoteSequence?: ZeroExOutcome[]
}

const DEFAULT_FROM: Address = '0x1111111111111111111111111111111111111111'
const DEFAULT_TO: Address = '0x2222222222222222222222222222222222222222'

const DEFAULT_SELL_TOKEN: Address =
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' // USDC
const DEFAULT_BUY_TOKEN: Address =
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' // WETH
const DEFAULT_ALLOWANCE_TARGET: Address =
  '0x0000000000001fF3684f28c67538d4D072C22734'

const DEFAULT_TX_TO: Address = '0x0000000000001fF3684f28c67538d4D072C22734'

/** Construct a defaults-overrideable 0x v2 response body fixture. */
export function buildZeroExQuote(
  overrides: Partial<ZeroExResponseBody> = {},
): ZeroExResponseBody {
  return {
    blockNumber: '20000000',
    // USDC: 6 decimals → 1 USDC. ETH: 18 decimals → 0.001 ETH.
    sellAmount: '1000000',
    buyAmount: '1000000000000000',
    minBuyAmount: '990000000000000',
    sellToken: DEFAULT_SELL_TOKEN,
    buyToken: DEFAULT_BUY_TOKEN,
    allowanceTarget: DEFAULT_ALLOWANCE_TARGET,
    liquidityAvailable: true,
    fees: {
      integratorFee: null,
      zeroExFee: null,
      gasFee: null,
    },
    issues: {
      allowance: null,
      balance: null,
      simulationIncomplete: false,
      invalidSourcesPassed: [],
    },
    route: {
      fills: [
        {
          from: DEFAULT_FROM,
          to: DEFAULT_TO,
          source: 'Uniswap_V3',
          proportionBps: '10000',
        },
      ],
      tokens: [
        { address: DEFAULT_SELL_TOKEN, symbol: 'USDC' },
        { address: DEFAULT_BUY_TOKEN, symbol: 'WETH' },
      ],
    },
    tokenMetadata: {
      buyToken: { buyTaxBps: '0', sellTaxBps: '0' },
      sellToken: { buyTaxBps: '0', sellTaxBps: '0' },
    },
    totalNetworkFee: '500000000000000',
    transaction: {
      to: DEFAULT_TX_TO,
      data: '0xdeadbeef',
      gas: '210000',
      gasPrice: '1000000000',
      value: '0',
    },
    zid: '0xtestzid',
    ...overrides,
  }
}

function respond(outcome: ZeroExOutcome): Response {
  if (outcome.kind === 'error') {
    return HttpResponse.json(outcome.body, { status: outcome.status })
  }
  if (outcome.kind === 'liquidity-unavailable') {
    return HttpResponse.json(
      buildZeroExQuote({
        liquidityAvailable: false,
        allowanceTarget: null,
      }),
    )
  }
  return HttpResponse.json(buildZeroExQuote(outcome.body))
}

type Endpoint = 'price' | 'quote'

export function makeZeroExHandlers(
  opts: ZeroExHandlerOpts = {},
): ReturnType<typeof http.get>[] {
  const fallback: ZeroExOutcome = opts.default ?? { kind: 'success' }
  // Clone so callers can reuse the same opts object across tests.
  const sharedQueue = [...(opts.sequence ?? [])]
  const priceQueue = [...(opts.priceSequence ?? [])]
  const quoteQueue = [...(opts.quoteSequence ?? [])]

  const next = (endpoint: Endpoint): ZeroExOutcome => {
    const dedicated = endpoint === 'price' ? priceQueue : quoteQueue
    if (dedicated.length > 0) return dedicated.shift() as ZeroExOutcome
    if (sharedQueue.length > 0) return sharedQueue.shift() as ZeroExOutcome
    return fallback
  }

  return [
    http.get(ZEROX_PRICE_URL, () => respond(next('price'))),
    http.get(ZEROX_QUOTE_URL, () => respond(next('quote'))),
  ]
}

/** Default no-op handlers (returns the canonical success body). */
export const zeroExHandlers = makeZeroExHandlers()
