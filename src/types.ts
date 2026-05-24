/**
 * Core domain types for the EVM Wallet Manager.
 *
 * Convention: `0x${string}` is the viem-compatible Address type.
 * `string` is used for amount fields because chain values can exceed JS Number
 * precision; consumers parse to BigInt when they need to do math.
 */

export type Address = `0x${string}`

export type WalletStatus = 'pending' | 'loading' | 'success' | 'error'

export interface Wallet {
  /** EIP-55 checksummed address. PERSISTED. */
  address: Address
  /** Display label (optional). PERSISTED if set. */
  label?: string
  /** Lifecycle. TRANSIENT: reset to 'pending' on rehydrate. */
  status: WalletStatus
  /** Successfully-fetched per-network data. TRANSIENT. */
  data: NetworkData[] | null
  /** Sum of all networks' USD totals. TRANSIENT. */
  totalUsd: number
  /** Last error message when status === 'error'. TRANSIENT. */
  error?: string
  /**
   * Monotonically-increasing nonce used to bust the React Query cache
   * when retrying after an error. Included in the queryKey so a fresh
   * fetch is triggered rather than returning the cached error.
   * TRANSIENT.
   */
  retryNonce: number
}

export interface NetworkData {
  /** Moralis chain slug, e.g. 'eth', 'bsc', 'polygon'. */
  chainSlug: string
  /** Human chain name, e.g. 'Ethereum'. */
  chainName: string
  /** Hex chain id, e.g. '0x1'. */
  chainHex: string
  /** All token balances on this chain, including native. */
  tokens: TokenBalance[]
  /** Sum of tokens[].usdValue on this chain. */
  totalUsd: number
}

export interface TokenBalance {
  symbol: string
  name: string
  /** Decimal-formatted amount (from Moralis `balance_formatted`). */
  amount: string
  /** Raw smallest-unit balance (from Moralis `balance`). */
  amountRaw: string
  decimals: number
  /** Token amount × USD price. May be 0 if no price. */
  usdValue: number
  /** Per-token unit price in USD. Null when Moralis can't price. */
  usdPrice: number | null
  /** CDN logo URL or null. */
  logo: string | null
  /**
   * Contract address. For native tokens the Moralis sentinel
   * '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' is preserved
   * (consumers should check `isNative` for display logic).
   */
  contractAddress: string
  isNative: boolean
  possibleSpam: boolean
  verifiedContract: boolean
}

/**
 * Raw shape of a single token entry returned by Moralis
 * `GET /wallets/{address}/tokens`.
 *
 * Per live-probed evidence: schema says `usd_price` is `string`,
 * but runtime returns `number`. Tolerate both at the boundary
 * and coerce to `number | null` in `TokenBalance`.
 */
export interface MoralisToken {
  token_address: string
  symbol: string
  name: string
  logo: string | null
  thumbnail?: string | null
  decimals: number
  balance: string
  balance_formatted: string
  possible_spam?: boolean
  verified_contract?: boolean
  native_token?: boolean
  usd_price?: number | string | null
  usd_price_24hr_percent_change?: number | string | null
  usd_price_24hr_usd_change?: number | string | null
  usd_value?: number | string | null
  usd_value_24hr_usd_change?: number | string | null
  portfolio_percentage?: number
  total_supply?: string | null
  total_supply_formatted?: string | null
  percentage_relative_to_total_supply?: number | null
  security_score?: number | null
}

export interface MoralisTokensResponse {
  cursor: string | null
  page: number
  page_size: number
  block_number?: number | string
  result: MoralisToken[]
}

/** Sort options for the center panel. */
export type SortBy = 'usd-desc' | 'usd-asc' | 'network' | 'token'
