/**
 * 0x Swap API v2 client (allowance-holder model).
 *
 * Endpoints:
 *   GET https://api.0x.org/swap/allowance-holder/price
 *   GET https://api.0x.org/swap/allowance-holder/quote
 *
 * Headers (BOTH required):
 *   0x-api-key: <key>
 *   0x-version: v2
 *
 * Request shape: query parameters only (no body). One of `sellAmount` /
 * `buyAmount` MUST be provided (NEVER both). `/quote` additionally requires
 * `taker`. Native-asset sentinel is `0xeee…eee` (lowercase compare).
 *
 * Response gotchas vs v1:
 *   - There is NO `tokenA`, NO `price`, NO `estimatedPriceImpact`.
 *   - Insufficient liquidity comes back as HTTP 200 with
 *     `liquidityAvailable: false` — NOT a 4xx. The client converts that
 *     into a `ZeroExError` with `isLiquidity: true` so callers can treat
 *     it uniformly with other failures.
 *   - `allowanceTarget` lives on the quote payload itself; it is also the
 *     spender for the ERC-20 approval flow. Never hard-code the singleton
 *     allowance-holder address — read it back. The exported constant in
 *     this module is for sanity checks only.
 *
 * Supported chains: 8 of our 11. Gnosis (100), Zora (7777777), and ZKsync
 * Era (324) are NOT listed by 0x v2 — early-reject those at the client
 * boundary so the UI gets a clear, synchronous error instead of a 4xx.
 *
 * Reference impl studied: enkryptcom/enKrypt zerox provider.
 */

import type { Address, Hex } from 'viem'

export const ZEROX_BASE = 'https://api.0x.org'

/**
 * Canonical allowance-holder contract. We do NOT bind to this value — every
 * read goes through the quote's `allowanceTarget` field — but exporting it
 * lets sanity tests assert "the canonical address didn't drift under us".
 */
export const ALLOWANCE_HOLDER_ADDRESS =
  '0x0000000000001fF3684f28c67538d4D072C22734' as const

/** chainIds 0x v2 currently supports (allowance-holder). Keep in sync with `Chain.supportsSwap`. */
export const SUPPORTED_0X_CHAIN_IDS = new Set<number>([
  1, 10, 56, 137, 8453, 42161, 43114, 59144,
])

const NATIVE_SENTINEL_LOWER =
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export interface ZeroExErrorOpts {
  zid?: string
}

/**
 * Single error class for every failure path emanating from `swapClient`.
 * Discriminate via the boolean flags rather than `message` parsing.
 *
 * `isLiquidity` is the special case: 0x returns HTTP 200 with
 * `liquidityAvailable: false`. We surface that as an error so the UI can
 * treat it the same as a network failure (disabled CTA, helpful copy).
 */
export class ZeroExError extends Error {
  status: number
  body: unknown
  zid?: string
  isAuth: boolean
  isRateLimit: boolean
  isValidation: boolean
  isLiquidity: boolean
  isServer: boolean

  constructor(
    message: string,
    status: number,
    body: unknown,
    opts: ZeroExErrorOpts = {},
  ) {
    super(message)
    this.name = 'ZeroExError'
    this.status = status
    this.body = body
    this.zid = opts.zid
    this.isAuth = status === 401 || status === 403
    this.isRateLimit = status === 429
    this.isValidation = status === 400 || status === 422
    // We never construct ZeroExError for a literal 2xx response unless it's
    // the special liquidity case — see `parseLiquidityAvailable` below.
    this.isLiquidity = false
    this.isServer = status >= 500 && status < 600
  }
}

// ---------------------------------------------------------------------------
// Response types
// ---------------------------------------------------------------------------

export interface ZeroExIssue {
  allowance: { actual: string; spender: Address } | null
  balance: { token: Address; actual: string; expected: string } | null
  simulationIncomplete: boolean
  invalidSourcesPassed: string[]
}

export interface ZeroExFee {
  amount: string
  token: Address
  type: string
}

export interface ZeroExFees {
  integratorFee: ZeroExFee | null
  zeroExFee: ZeroExFee | null
  gasFee: ZeroExFee | null
}

export interface ZeroExRouteFill {
  from: Address
  to: Address
  source: string
  proportionBps: string
}

export interface ZeroExRouteToken {
  address: Address
  symbol: string
}

export interface ZeroExTokenMetadata {
  buyToken: { buyTaxBps: string; sellTaxBps: string }
  sellToken: { buyTaxBps: string; sellTaxBps: string }
}

export interface ZeroExPriceResponse {
  blockNumber: string
  buyAmount: string
  sellAmount: string
  minBuyAmount: string
  buyToken: Address
  sellToken: Address
  allowanceTarget: Address | null
  liquidityAvailable: boolean
  fees: ZeroExFees
  issues: ZeroExIssue
  route: { fills: ZeroExRouteFill[]; tokens: ZeroExRouteToken[] }
  tokenMetadata: ZeroExTokenMetadata
  totalNetworkFee: string
  zid: string
}

export interface ZeroExTransaction {
  to: Address
  data: Hex
  gas: string
  gasPrice: string
  value: string
}

export interface ZeroExQuoteResponse extends ZeroExPriceResponse {
  transaction: ZeroExTransaction
}

// ---------------------------------------------------------------------------
// Request types
// ---------------------------------------------------------------------------

export interface CommonParams {
  chainId: number
  sellToken: Address
  buyToken: Address
  /** Either `sellAmount` OR `buyAmount` — never both, never neither. */
  sellAmount?: bigint
  buyAmount?: bigint
  taker?: Address
  /** Slippage in basis points (0–10000). 0x defaults to 100 if unset. */
  slippageBps?: number
}

export interface ZeroExClientConfig {
  apiKey: string
  signal?: AbortSignal
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function validateAmounts(params: Pick<CommonParams, 'sellAmount' | 'buyAmount'>): void {
  const sellSet = params.sellAmount !== undefined
  const buySet = params.buyAmount !== undefined
  if (sellSet && buySet) {
    throw new ZeroExError(
      'Provide either sellAmount OR buyAmount, never both',
      400,
      null,
    )
  }
  if (!sellSet && !buySet) {
    throw new ZeroExError(
      'Provide one of sellAmount or buyAmount',
      400,
      null,
    )
  }
}

function validateChainId(chainId: number): void {
  if (!SUPPORTED_0X_CHAIN_IDS.has(chainId)) {
    throw new ZeroExError(
      `0x v2 does not support chainId ${chainId}`,
      400,
      null,
    )
  }
}

function validateApiKey(apiKey: string): void {
  if (typeof apiKey !== 'string' || apiKey.trim() === '') {
    throw new ZeroExError('0x API key required', 401, null)
  }
}

/** Build a query-string URL from the canonical 0x v2 request params. */
function buildUrl(endpoint: 'price' | 'quote', params: CommonParams): URL {
  const url = new URL(`${ZEROX_BASE}/swap/allowance-holder/${endpoint}`)
  url.searchParams.set('chainId', String(params.chainId))
  url.searchParams.set('sellToken', params.sellToken)
  url.searchParams.set('buyToken', params.buyToken)
  if (params.sellAmount !== undefined) {
    url.searchParams.set('sellAmount', params.sellAmount.toString())
  }
  if (params.buyAmount !== undefined) {
    url.searchParams.set('buyAmount', params.buyAmount.toString())
  }
  if (params.taker !== undefined) {
    url.searchParams.set('taker', params.taker)
  }
  if (params.slippageBps !== undefined) {
    url.searchParams.set('slippageBps', String(params.slippageBps))
  }
  return url
}

interface ZeroExErrorBody {
  message?: string
  request_id?: string
}

/** Defensive error-body parse — server may return non-JSON in pathological cases. */
function extractZeroExError(body: unknown): { message?: string; zid?: string } {
  if (body !== null && typeof body === 'object') {
    const b = body as ZeroExErrorBody
    return {
      message: typeof b.message === 'string' ? b.message : undefined,
      zid: typeof b.request_id === 'string' ? b.request_id : undefined,
    }
  }
  return {}
}

async function callZeroEx<TResp extends ZeroExPriceResponse>(
  endpoint: 'price' | 'quote',
  params: CommonParams,
  cfg: ZeroExClientConfig,
): Promise<TResp> {
  validateApiKey(cfg.apiKey)
  validateChainId(params.chainId)
  validateAmounts(params)

  const url = buildUrl(endpoint, params)

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      '0x-api-key': cfg.apiKey,
      '0x-version': 'v2',
    },
    signal: cfg.signal,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let parsed: unknown = null
    try {
      parsed = text === '' ? null : JSON.parse(text)
    } catch {
      parsed = text
    }
    const { message, zid } = extractZeroExError(parsed)
    throw new ZeroExError(
      message ?? `0x ${endpoint} HTTP ${res.status}`,
      res.status,
      parsed,
      { zid },
    )
  }

  const body = (await res.json()) as TResp
  if (body.liquidityAvailable === false) {
    const err = new ZeroExError('No liquidity available', 200, body, {
      zid: body.zid,
    })
    err.isLiquidity = true
    throw err
  }

  return body
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Indicative pricing — no signature required, no transaction returned.
 * Used to populate the swap UI with a live quote before the user commits.
 *
 * All argument-validation errors surface as a *rejection*, never a sync
 * throw, so callers can write `.catch(...)` uniformly.
 */
export async function getPrice(
  params: CommonParams,
  cfg: ZeroExClientConfig,
): Promise<ZeroExPriceResponse> {
  return callZeroEx<ZeroExPriceResponse>('price', params, cfg)
}

/**
 * Firm executable quote — REQUIRES `taker` (the signer address) and returns
 * a ready-to-broadcast `transaction` object. The caller signs it with
 * `walletClient.sendTransaction({ to, data, value, gas, ... })`.
 *
 * All argument-validation errors surface as a *rejection*, never a sync
 * throw, so callers can write `.catch(...)` uniformly.
 */
export async function getQuote(
  params: CommonParams & { taker: Address },
  cfg: ZeroExClientConfig,
): Promise<ZeroExQuoteResponse> {
  if (!params.taker) {
    throw new ZeroExError('taker is required for /quote', 400, null)
  }
  return callZeroEx<ZeroExQuoteResponse>('quote', params, cfg)
}

// ---------------------------------------------------------------------------
// Derived helpers
// ---------------------------------------------------------------------------

/**
 * Compute the unit price (`buyAmount / sellAmount`) as a plain `number`,
 * decimal-aware on both sides.
 *
 * Edge cases:
 *   - `sellAmount === '0'` → returns 0 (we deliberately don't propagate NaN
 *     so callers can show a price of "—" without extra checks).
 *   - Very large bigints don't overflow: we shift down to a 1e18-stable
 *     intermediate before going through `Number`.
 */
export function computeUnitPrice(
  quote: Pick<ZeroExPriceResponse, 'buyAmount' | 'sellAmount'>,
  sellDecimals: number,
  buyDecimals: number,
): number {
  let sellBig: bigint
  let buyBig: bigint
  try {
    sellBig = BigInt(quote.sellAmount)
    buyBig = BigInt(quote.buyAmount)
  } catch {
    return 0
  }
  if (sellBig === 0n) return 0

  // Compute (buy / 10^buyDec) / (sell / 10^sellDec) without losing precision
  // for normal token sizes. Scale to 1e18 fixed-point first, then divide,
  // then convert to Number.
  const SCALE = 10n ** 18n
  const scaledBuy = (buyBig * SCALE) / 10n ** BigInt(buyDecimals)
  const scaledSell = (sellBig * SCALE) / 10n ** BigInt(sellDecimals)
  if (scaledSell === 0n) {
    // Buy amount drowned us out; fall back to a Number divide.
    const sellNum = Number(sellBig) / 10 ** sellDecimals
    const buyNum = Number(buyBig) / 10 ** buyDecimals
    return sellNum > 0 ? buyNum / sellNum : 0
  }
  const ratioScaled = (scaledBuy * SCALE) / scaledSell
  return Number(ratioScaled) / 1e18
}

/** Lowercase comparison helper for native-token sentinel detection. */
export function isNativeToken(address: Address): boolean {
  return address.toLowerCase() === NATIVE_SENTINEL_LOWER
}
