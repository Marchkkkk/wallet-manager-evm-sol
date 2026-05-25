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
  /**
   * `true` when `pkVault` holds a private key for this address (i.e. the
   * wallet was added as a private key or upgraded later).
   *
   * TRANSIENT — wiped on every rehydrate alongside the vault itself, since
   * the vault is in-memory only. Never persisted.
   */
  canSign: boolean
}

export interface NetworkData {
  /** Internal chain slug, e.g. 'eth', 'bsc', 'polygon'. */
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
  /** Decimal-formatted amount. */
  amount: string
  /** Raw smallest-unit balance. */
  amountRaw: string
  decimals: number
  /** Token amount × USD price. May be 0 if no price. */
  usdValue: number
  /** Per-token unit price in USD. Null when the provider can't price. */
  usdPrice: number | null
  /** CDN logo URL or null. */
  logo: string | null
  /**
   * Contract address. For native tokens the sentinel
   * '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' is preserved
   * (consumers should check `isNative` for display logic).
   */
  contractAddress: string
  isNative: boolean
  possibleSpam: boolean
  verifiedContract: boolean
}

/** Sort options for the center panel. */
export type SortBy = 'usd-desc' | 'usd-asc' | 'network' | 'token'
