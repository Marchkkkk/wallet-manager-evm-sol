/**
 * Alchemy Portfolio API REST client.
 *
 * Used for chains that Moralis does NOT serve — currently only ZKsync Era.
 * Endpoint:
 *   POST https://api.g.alchemy.com/data/v1/{API_KEY}/assets/tokens/by-address
 *
 * Auth: the API key is embedded in the URL path; there is no header auth.
 * CORS: confirmed `*` on this endpoint. Error responses on auth failure
 *       (403) come back as PLAIN TEXT, e.g. "Origin ... is not on whitelist.";
 *       4xx responses are usually JSON `{"error":{"message":"..."}}`.
 * Pagination: `data.pageKey` cursor; resend in the request body as `pageKey`.
 */

import pLimit from 'p-limit'

import type { Address, NetworkData, TokenBalance } from '@/types'
import type { Chain } from '@/lib/chains'
import { ALCHEMY_CHAINS, NATIVE_TOKEN_SENTINEL } from '@/lib/chains'

export const ALCHEMY_BASE = 'https://api.g.alchemy.com/data/v1'

/** Concurrency limiter for Alchemy calls — kept separate from Moralis. */
export const alchemyLimit = pLimit(3)

export class AlchemyError extends Error {
  status: number
  body: unknown
  isRateLimit: boolean
  isAuth: boolean

  constructor(message: string, status: number, body: unknown) {
    super(message)
    this.name = 'AlchemyError'
    this.status = status
    this.body = body
    this.isRateLimit = status === 429
    this.isAuth = status === 401 || status === 403
  }
}

// ---- Raw API shapes --------------------------------------------------------

interface AlchemyTokenPrice {
  currency: string
  value: string
  lastUpdatedAt: string
}

interface AlchemyTokenMetadata {
  decimals: number | null
  logo: string | null
  name: string | null
  symbol: string | null
}

export interface AlchemyToken {
  address: string
  network: string
  /** `null` when the entry represents the chain's native token. */
  tokenAddress: string | null
  /** Hex wei (e.g. `'0x2b75c5dc15a282'`). */
  tokenBalance: string | null
  tokenMetadata?: AlchemyTokenMetadata | null
  tokenPrices?: AlchemyTokenPrice[] | null
  error: string | null
}

interface AlchemyResponseData {
  tokens: AlchemyToken[]
  /** Optional cursor. Absent on the last page. */
  pageKey?: string
}

interface AlchemyResponse {
  data: AlchemyResponseData
}

// ---- Internal helpers ------------------------------------------------------

/** Defensive JSON-body message extraction. Tolerates wrapping shapes. */
function extractAlchemyMessage(body: unknown): string | undefined {
  if (body !== null && typeof body === 'object' && 'error' in body) {
    const err = (body as { error: unknown }).error
    if (typeof err === 'string') return err
    if (err !== null && typeof err === 'object' && 'message' in err) {
      const m = (err as { message: unknown }).message
      if (typeof m === 'string') return m
    }
  }
  if (body !== null && typeof body === 'object' && 'message' in body) {
    const m = (body as { message: unknown }).message
    if (typeof m === 'string') return m
  }
  return undefined
}

/**
 * Convert a raw decimal-string balance + decimals to a stripped decimal
 * display string. Equivalent in spirit to `viem.formatUnits` but with
 * trailing-zero strip.
 *
 * Examples:
 *   formatUnitsDecimal('500000000000000000', 18) === '0.5'
 *   formatUnitsDecimal('1000000', 6)             === '1'
 *   formatUnitsDecimal('0', 18)                  === '0'
 *   formatUnitsDecimal('123', 0)                 === '123'
 */
export function formatUnitsDecimal(rawDec: string, decimals: number): string {
  if (decimals <= 0) return rawDec
  const padded = rawDec.padStart(decimals + 1, '0')
  const intPart = padded.slice(0, padded.length - decimals)
  const fracPart = padded.slice(padded.length - decimals).replace(/0+$/, '')
  return fracPart ? `${intPart}.${fracPart}` : intPart
}

/** Convert hex (with or without `0x`) to a decimal string. Returns null on parse error. */
function hexToDec(hex: string | null | undefined): string | null {
  if (hex == null) return null
  if (hex === '0x' || hex === '0x0' || hex === '') return null
  try {
    const n = BigInt(hex)
    return n.toString(10)
  } catch {
    return null
  }
}

// ---- Public API ------------------------------------------------------------

/**
 * Map a raw `AlchemyToken` into the app's normalized `TokenBalance`.
 * Returns `null` for entries that should be filtered out (errored, zero
 * balance, or unparseable).
 */
export function mapAlchemyToken(t: AlchemyToken): TokenBalance | null {
  if (t.error !== null) return null

  const rawDec = hexToDec(t.tokenBalance)
  if (rawDec === null || rawDec === '0') return null

  const meta = t.tokenMetadata ?? null
  const decimals = typeof meta?.decimals === 'number' ? meta.decimals : 18
  const symbol = meta?.symbol ?? ''
  const name = meta?.name ?? ''
  const logo = meta?.logo ?? null

  const usdEntry = t.tokenPrices?.find((p) => p.currency === 'usd')
  let usdPrice: number | null = null
  if (usdEntry) {
    const parsed = parseFloat(usdEntry.value)
    usdPrice = Number.isFinite(parsed) ? parsed : null
  }

  const amount = formatUnitsDecimal(rawDec, decimals)
  const amountNum = parseFloat(amount)
  const usdValue =
    usdPrice !== null && Number.isFinite(amountNum) ? amountNum * usdPrice : 0

  const isNative = t.tokenAddress === null
  const contractAddress = isNative
    ? NATIVE_TOKEN_SENTINEL
    : (t.tokenAddress as string)

  return {
    symbol,
    name,
    amount,
    amountRaw: rawDec,
    decimals,
    usdValue,
    usdPrice,
    logo,
    contractAddress,
    isNative,
    possibleSpam: false,
    verifiedContract: Boolean(symbol && name && usdPrice !== null),
  }
}

/**
 * Fetch ALL token balances (native + ERC-20) for `address` on a single
 * Alchemy chain. Follows `pageKey` pagination defensively (capped at 10
 * pages). Throws `AlchemyError` on non-2xx. Honors `AbortSignal` end-to-end.
 */
export async function fetchAlchemyTokens(args: {
  address: Address
  chain: Chain
  apiKey: string
  signal?: AbortSignal
}): Promise<AlchemyToken[]> {
  const { address, chain, apiKey, signal } = args
  if (chain.provider !== 'alchemy' || !chain.alchemyNetwork) {
    throw new AlchemyError(
      `Chain '${chain.slug}' is not an alchemy-provider chain`,
      0,
      null,
    )
  }

  const url = `${ALCHEMY_BASE}/${encodeURIComponent(apiKey)}/assets/tokens/by-address`
  const all: AlchemyToken[] = []
  const MAX_PAGES = 10
  let pageKey: string | undefined

  for (let page = 0; page < MAX_PAGES; page++) {
    const body: Record<string, unknown> = {
      addresses: [{ address, networks: [chain.alchemyNetwork] }],
      withMetadata: true,
      withPrices: true,
      includeNativeTokens: true,
      includeErc20Tokens: true,
    }
    if (pageKey) body.pageKey = pageKey

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    })

    if (!res.ok) {
      // 403 returns plain text ("Origin ... is not on whitelist."), the
      // rest of 4xx are usually JSON. Probe both.
      const text = await res.text().catch(() => '')
      let parsed: unknown
      let message: string | undefined
      try {
        parsed = text === '' ? null : (JSON.parse(text) as unknown)
        message = extractAlchemyMessage(parsed)
      } catch {
        parsed = text
        if (text.trim() !== '') message = text
      }
      throw new AlchemyError(
        message ?? `HTTP ${res.status}`,
        res.status,
        parsed,
      )
    }

    const data = (await res.json()) as AlchemyResponse
    if (data.data && Array.isArray(data.data.tokens)) {
      all.push(...data.data.tokens)
    }
    const nextKey = data.data?.pageKey
    if (!nextKey) break
    pageKey = nextKey
  }

  return all
}

/**
 * Fan out to every Alchemy-provider chain in parallel, gated by
 * `alchemyLimit(3)`. Per-chain failures are SWALLOWED and `console.warn`'d;
 * the chain entry becomes `{ ..., tokens: [], totalUsd: 0 }`. Throws only
 * when `apiKey` is empty / whitespace-only (401-like `AlchemyError`).
 */
export async function fetchAlchemyAllChains(args: {
  address: Address
  apiKey: string
  signal?: AbortSignal
}): Promise<NetworkData[]> {
  const { address, apiKey, signal } = args

  if (!apiKey || apiKey.trim() === '') {
    throw new AlchemyError('API key required', 401, null)
  }

  const tasks = ALCHEMY_CHAINS.map((chain) =>
    alchemyLimit(async (): Promise<NetworkData> => {
      try {
        const raw = await fetchAlchemyTokens({
          address,
          chain,
          apiKey,
          signal,
        })
        const tokens: TokenBalance[] = []
        for (const t of raw) {
          const mapped = mapAlchemyToken(t)
          if (mapped) tokens.push(mapped)
        }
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
        console.warn(`[alchemy] ${chain.slug} failed: ${reason}`)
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
