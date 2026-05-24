/**
 * Moralis Web3 Data API REST client.
 *
 * Browser-direct fetch is officially supported by Moralis (CORS `*` on v2.2);
 * no proxy required. Auth is via the `X-API-Key` header (no `Bearer` prefix).
 *
 * Type trap: `usd_price` / `usd_value` are advertised as `string` in the OpenAPI
 * schema but the live API returns `number` (and occasionally `null`). We coerce
 * defensively at the mapping boundary.
 */

import pLimit from 'p-limit'

import type {
  Address,
  MoralisToken,
  MoralisTokensResponse,
  NetworkData,
  TokenBalance,
} from '@/types'
import type { ChainSlug } from '@/lib/chains'
import { MORALIS_CHAINS, NATIVE_TOKEN_SENTINEL } from '@/lib/chains'

export const MORALIS_BASE = 'https://deep-index.moralis.io/api/v2.2'

/** Shared concurrency limiter across all Moralis calls (free-tier safe). */
export const moralisLimit = pLimit(5)

export class MoralisError extends Error {
  status: number
  body: unknown
  isRateLimit: boolean
  isAuth: boolean

  constructor(message: string, status: number, body: unknown) {
    super(message)
    this.name = 'MoralisError'
    this.status = status
    this.body = body
    this.isRateLimit = status === 429
    this.isAuth = status === 401
  }
}

/**
 * Coerce a Moralis numeric-ish field to a finite `number`.
 *
 * - `number` → unchanged when finite, else 0
 * - `string` → `parseFloat`; NaN → 0
 * - everything else → 0
 */
function coerceNum(x: unknown): number {
  const n =
    typeof x === 'string'
      ? parseFloat(x)
      : typeof x === 'number'
        ? x
        : 0
  return Number.isFinite(n) ? n : 0
}

/** Best-effort extraction of a `message` string from an unknown JSON body. */
function extractMessage(body: unknown): string | undefined {
  if (body !== null && typeof body === 'object' && 'message' in body) {
    const m = (body as { message: unknown }).message
    if (typeof m === 'string') return m
  }
  return undefined
}

/** Map a raw `MoralisToken` to the app's `TokenBalance` shape. */
export function mapToken(t: MoralisToken): TokenBalance {
  const isNative =
    t.native_token === true ||
    t.token_address.toLowerCase() === NATIVE_TOKEN_SENTINEL

  const usdPrice = t.usd_price == null ? null : coerceNum(t.usd_price)
  const usdValue = coerceNum(t.usd_value)

  return {
    symbol: t.symbol,
    name: t.name,
    amount: t.balance_formatted,
    amountRaw: t.balance,
    decimals: t.decimals,
    usdValue,
    usdPrice,
    logo: t.logo ?? null,
    contractAddress: t.token_address,
    isNative,
    possibleSpam: t.possible_spam === true,
    verifiedContract: t.verified_contract === true,
  }
}

/**
 * Fetch ALL token balances for `address` on `chainSlug`, following pagination.
 *
 * Throws `MoralisError` on non-2xx. Honors `AbortSignal` end-to-end.
 */
export async function fetchWalletTokensOnChain(args: {
  address: Address
  chainSlug: ChainSlug
  apiKey: string
  signal?: AbortSignal
}): Promise<MoralisToken[]> {
  const { address, chainSlug, apiKey, signal } = args
  const encodedAddress = encodeURIComponent(address)
  const all: MoralisToken[] = []

  let cursor = ''
  // Loop while the previous response carried a truthy non-empty cursor.
  // `cursor: null | ""` both terminate the chain.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const url = new URL(`${MORALIS_BASE}/wallets/${encodedAddress}/tokens`)
    url.searchParams.set('chain', chainSlug)
    url.searchParams.set('exclude_spam', 'true')
    if (cursor) url.searchParams.set('cursor', cursor)

    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'X-API-Key': apiKey,
        Accept: 'application/json',
      },
      signal,
    })

    if (!res.ok) {
      let body: unknown = {}
      try {
        body = await res.json()
      } catch {
        body = {}
      }
      const message = extractMessage(body) ?? `HTTP ${res.status}`
      throw new MoralisError(message, res.status, body)
    }

    const data = (await res.json()) as MoralisTokensResponse
    if (Array.isArray(data.result)) all.push(...data.result)

    const nextCursor = data.cursor
    if (!nextCursor) break
    cursor = nextCursor
  }

  return all
}

/**
 * Fetch token balances across all MORALIS-provider chains in parallel, gated
 * by the shared `moralisLimit(5)`. Alchemy-only chains (e.g. ZKsync Era) are
 * NOT included here — see `fetchAlchemyAllChains` / `fetchWalletPortfolio`.
 *
 * Per-chain failures are SWALLOWED and `console.warn`'d; the chain entry
 * becomes `{ ..., tokens: [], totalUsd: 0 }`. The only condition that throws
 * is an empty / whitespace-only `apiKey` (returns 401-like MoralisError).
 */
export async function fetchWalletAllChains(args: {
  address: Address
  apiKey: string
  signal?: AbortSignal
}): Promise<NetworkData[]> {
  const { address, apiKey, signal } = args

  if (!apiKey || apiKey.trim() === '') {
    throw new MoralisError('API key required', 401, null)
  }

  const tasks = MORALIS_CHAINS.map((chain) =>
    moralisLimit(async (): Promise<NetworkData> => {
      try {
        const raw = await fetchWalletTokensOnChain({
          address,
          chainSlug: chain.slug,
          apiKey,
          signal,
        })
        const tokens = raw.map(mapToken)
        const totalUsd = tokens.reduce((acc, t) => acc + t.usdValue, 0)
        return {
          chainSlug: chain.slug,
          chainName: chain.name,
          chainHex: chain.hex,
          tokens,
          totalUsd,
        }
      } catch (err) {
        // Never log the apiKey. Stringify the error message only.
        const reason = err instanceof Error ? err.message : String(err)
        console.warn(`[moralis] ${chain.slug} failed: ${reason}`)
        return {
          chainSlug: chain.slug,
          chainName: chain.name,
          chainHex: chain.hex,
          tokens: [],
          totalUsd: 0,
        }
      }
    }),
  )

  return Promise.all(tasks)
}
