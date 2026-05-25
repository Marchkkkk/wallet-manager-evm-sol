/**
 * Alchemy Portfolio API REST client.
 *
 * Replaces the per-chain Moralis fan-out: every request carries up to
 * 3 wallet addresses × 12 networks, paginated via `pageKey`. Each call costs
 * a flat 360 CU regardless of the (address × network) cartesian size.
 *
 * Endpoint:
 *   POST https://api.g.alchemy.com/data/v1/{API_KEY}/assets/tokens/by-address
 *
 * Auth: the API key is embedded in the URL path; no header auth, and the
 *       value is enforced against an origin allowlist on the Alchemy dashboard.
 * CORS: confirmed `*` on this endpoint. 4xx responses are typically JSON
 *       `{"error":{"message":"..."}}`, but **403 comes back as plain text**
 *       (`"Origin ... is not on whitelist."`). Parse both shapes defensively.
 * Pagination: single global `data.pageKey`; resend in the next body as `pageKey`.
 */

import pLimit from 'p-limit'

import type { Address, NetworkData, TokenBalance } from '@/types'
import type { AlchemyNetwork, Chain } from '@/lib/chains'
import {
  ALCHEMY_NETWORKS,
  CHAINS,
  NATIVE_TOKEN_SENTINEL,
  chainByAlchemyNetwork,
} from '@/lib/chains'

export const ALCHEMY_BASE = 'https://api.g.alchemy.com/data/v1'

/**
 * Wallets per Portfolio API request.
 *
 * Alchemy enforces THREE concurrent limits we have to satisfy:
 *   1. ≤3 addresses per request
 *   2. ≤20 networks per address
 *   3. ≤20 (address × network) "slots" across the WHOLE request — this is
 *      the constraint that bit us. With 12 networks per address, 2 addresses
 *      already produce 24 slots and fail with
 *      `"Maximum number of unique networks is 20"`.
 *
 * Therefore: keep it at **1 wallet per call** so we send 12 ≤ 20 slots
 * deterministically across all input sizes. Each call still costs the same
 * flat 360 CU as before, just less amortised — the free tier (30M CU/mo,
 * 25 RPS) absorbs this easily for typical multi-wallet use.
 */
export const ADDRESSES_PER_BATCH = 1

/** Safety cap on the pageKey pagination loop per batch. */
const MAX_PAGES = 20

/** Concurrency limiter for Alchemy batched calls. */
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
  /** Wallet address echoed back by the API. */
  address: string
  /** Alchemy network slug for the chain this entry belongs to. */
  network: string
  /** `null` when the entry represents the chain's native token. */
  tokenAddress: string | null
  /** Hex wei balance (e.g. `'0x2b75c5dc15a282'`). */
  tokenBalance: string | null
  tokenMetadata?: AlchemyTokenMetadata | null
  tokenPrices?: AlchemyTokenPrice[] | null
  error: string | null
}

export interface AlchemyPortfolioResponse {
  data: {
    tokens: AlchemyToken[]
    pageKey: string | null
  }
}

// ---- Internal helpers ------------------------------------------------------

/** Defensive JSON-body message extraction. Tolerates several wrapper shapes. */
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

/** Build an empty NetworkData entry for `chain`. */
function emptyNetworkData(chain: Chain): NetworkData {
  return {
    chainSlug: chain.slug,
    chainName: chain.name,
    chainHex: chain.hex,
    tokens: [],
    totalUsd: 0,
  }
}

/** Build the canonical 12-entry per-wallet skeleton (one NetworkData per chain). */
function buildEmptyNetworkSkeleton(): NetworkData[] {
  return CHAINS.map((c) => emptyNetworkData(c))
}

// ---- Public mapping --------------------------------------------------------

/**
 * Map a raw `AlchemyToken` into the app's normalized `TokenBalance`.
 * Returns `null` for entries that should be filtered out (errored, zero
 * balance, or unparseable).
 */
export function mapAlchemyToken(t: AlchemyToken): TokenBalance | null {
  // Only drop when there's an ACTUAL error string. Alchemy sometimes omits
  // the field entirely (`undefined`) — that's a normal successful token,
  // NOT a failure. Treating undefined as an error was dropping every
  // legitimate token and showing wallets as $0.00.
  if (typeof t.error === 'string' && t.error.length > 0) return null

  const rawDec = hexToDec(t.tokenBalance)
  if (rawDec === null || rawDec === '0') return null

  const meta = t.tokenMetadata ?? null
  const isNative = t.tokenAddress === null

  // For native tokens, Alchemy returns tokenMetadata with all-null fields
  // (it doesn't know the chain's native symbol). Fall back to the chain
  // registry so the UI shows ETH/POL/BNB/AVAX/xDAI instead of "Native".
  const chain = chainByAlchemyNetwork[t.network as AlchemyNetwork]
  const nativeFallback = isNative && chain
    ? {
        decimals: chain.nativeDecimals,
        symbol: chain.nativeSymbol,
        name: chain.nativeName,
      }
    : null

  const decimals =
    typeof meta?.decimals === 'number'
      ? meta.decimals
      : (nativeFallback?.decimals ?? 18)
  const symbol = meta?.symbol ?? nativeFallback?.symbol ?? ''
  const name = meta?.name ?? nativeFallback?.name ?? ''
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

// ---- Low-level POST --------------------------------------------------------

/**
 * Single Portfolio API POST. Used internally — call `fetchPortfolioForWallets`
 * for the high-level multi-wallet + auto-paginated wrapper.
 */
async function postPortfolio(args: {
  addresses: Address[]
  networks: AlchemyNetwork[]
  apiKey: string
  pageKey?: string
  signal?: AbortSignal
}): Promise<AlchemyPortfolioResponse> {
  const { addresses, networks, apiKey, pageKey, signal } = args
  const url = `${ALCHEMY_BASE}/${encodeURIComponent(apiKey)}/assets/tokens/by-address`

  const body: Record<string, unknown> = {
    addresses: addresses.map((address) => ({ address, networks })),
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
    // 403 returns plain text ("Origin ... is not on whitelist."), most other
    // 4xx come back as JSON. Probe both.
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

  const data = (await res.json()) as Partial<AlchemyPortfolioResponse>
  const tokens = Array.isArray(data.data?.tokens) ? data.data.tokens : []
  const pageKeyOut = data.data?.pageKey ?? null
  return { data: { tokens, pageKey: pageKeyOut } }
}

// ---- High-level orchestrator -----------------------------------------------

/** Chunk an array into fixed-size groups. */
function chunk<T>(arr: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size))
  }
  return out
}

/**
 * Fetch ALL tokens (native + ERC-20) for `addresses` across every Alchemy
 * network in {@link ALCHEMY_NETWORKS}.
 *
 * Strategy:
 *   - Chunk `addresses` into groups of {@link ADDRESSES_PER_BATCH}.
 *   - For each chunk: one POST carrying the full network list, paginated to
 *     exhaustion via `pageKey`.
 *   - Concurrency-gated by {@link alchemyLimit} so we never blow the 25 RPS
 *     ceiling.
 *
 * Per-batch failures are SWALLOWED (logged via `console.warn`); the wallets
 * in that batch receive the canonical 12-entry empty skeleton. ONLY an auth
 * failure (401/403) is allowed to propagate — those are user-actionable.
 *
 * Returns a `Map<lowercase-address, NetworkData[]>` covering every input
 * address. Each address always maps to a 12-entry array, in `CHAINS` order,
 * with `{ tokens: [], totalUsd: 0 }` for chains that returned nothing.
 *
 * Throws `AlchemyError` immediately when `apiKey` is empty / whitespace,
 * without making any network call.
 */
export async function fetchPortfolioForWallets(args: {
  addresses: Address[]
  apiKey: string
  signal?: AbortSignal
}): Promise<Map<string, NetworkData[]>> {
  const { addresses, apiKey, signal } = args

  if (!apiKey || apiKey.trim() === '') {
    throw new AlchemyError('API key required', 401, null)
  }

  const out = new Map<string, NetworkData[]>()
  if (addresses.length === 0) return out

  // Dedupe input case-insensitively. React Query in StrictMode / concurrent
  // mode can invoke queryFn twice for the same wallet, so the batcher may
  // hand us `[wallet, wallet]`. Without dedup we'd send the address twice
  // to Alchemy and push every token into the same skeleton twice (visible
  // as "Native" / "MEME" appearing 2x in the UI and React key warnings).
  const seen = new Set<string>()
  const uniqueAddresses: Address[] = []
  for (const a of addresses) {
    const lower = a.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    uniqueAddresses.push(a)
  }

  // Pre-populate every requested address with the per-chain skeleton so the
  // caller never has to handle missing keys.
  for (const addr of uniqueAddresses) {
    out.set(addr.toLowerCase(), buildEmptyNetworkSkeleton())
  }

  const networks = ALCHEMY_NETWORKS as unknown as AlchemyNetwork[]
  const batches = chunk(uniqueAddresses, ADDRESSES_PER_BATCH)
  let firstError: AlchemyError | null = null

  const tasks = batches.map((batch) =>
    alchemyLimit(async (): Promise<void> => {
      // If an earlier batch already failed, skip — we're about to re-throw.
      if (firstError) return

      const collected: AlchemyToken[] = []
      let pageKey: string | undefined

      try {
        for (let page = 0; page < MAX_PAGES; page++) {
          const res = await postPortfolio({
            addresses: batch,
            networks,
            apiKey,
            pageKey,
            signal,
          })
          collected.push(...res.data.tokens)
          const nextKey = res.data.pageKey
          if (!nextKey) break
          pageKey = nextKey
        }
      } catch (err) {
        // ALL errors propagate — auth (401/403), validation (400 "network
        // not enabled"), rate limit (429), server (5xx). Silently swallowing
        // produced confusing "success with $0.00" wallet cards that gave
        // users no idea their Alchemy app was misconfigured.
        if (err instanceof AlchemyError) {
          if (!firstError) firstError = err
        } else {
          const msg = err instanceof Error ? err.message : String(err)
          if (!firstError) firstError = new AlchemyError(msg, 0, null)
        }
        const reason = err instanceof Error ? err.message : String(err)
        const lower = batch.map((a) => a.toLowerCase()).join(',')
        console.warn(`[alchemy] batch [${lower}] failed: ${reason}`)
        return
      }

      // Successful batch: route tokens to (address, network) → NetworkData.
      let droppedUnknownNetwork = 0
      let droppedTokenError = 0
      let mappedCount = 0

      for (const t of collected) {
        // Per-token error (e.g. network not enabled for this app).
        // `error` is `string | null | undefined` in real responses — only
        // a NON-EMPTY string represents an actual failure.
        if (typeof t.error === 'string' && t.error.length > 0) {
          droppedTokenError++
          console.warn(
            `[alchemy] token error on ${t.network} for ${t.address}: ${t.error}`,
          )
          continue
        }

        const addrLower = t.address.toLowerCase()
        const targetNetworks = out.get(addrLower)
        if (!targetNetworks) continue

        const chain = chainByAlchemyNetwork[t.network as AlchemyNetwork]
        if (!chain) {
          droppedUnknownNetwork++
          console.warn(
            `[alchemy] unknown network "${t.network}" — token dropped (add to chains.ts to support)`,
          )
          continue
        }

        const nd = targetNetworks.find((n) => n.chainSlug === chain.slug)
        if (!nd) continue

        const mapped = mapAlchemyToken(t)
        if (mapped !== null) {
          nd.tokens.push(mapped)
          mappedCount++
        }
      }

      if (mappedCount === 0 && collected.length > 0) {
        console.warn(
          `[alchemy] batch [${batch.map((a) => a.toLowerCase()).join(',')}]: received ${collected.length} entries but mapped 0 tokens (errors=${droppedTokenError}, unknown-networks=${droppedUnknownNetwork}). Check Alchemy dashboard → Networks tab.`,
        )
      } else if (mappedCount === 0 && collected.length === 0) {
        console.info(
          `[alchemy] batch [${batch.map((a) => a.toLowerCase()).join(',')}]: API returned 0 entries — wallets may genuinely be empty, OR networks are not enabled on your Alchemy app.`,
        )
      }
    }),
  )

  await Promise.all(tasks)

  if (firstError) throw firstError

  // Recompute totalUsd now that all tokens have landed.
  for (const networks of out.values()) {
    for (const nd of networks) {
      nd.totalUsd = nd.tokens.reduce((sum, t) => sum + t.usdValue, 0)
    }
  }

  return out
}
