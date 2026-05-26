/**
 * `useBatchableTokens` — derive the cross-wallet "batch sweep" candidate list.
 *
 * Why this is a separate hook (vs. reusing {@link useAggregatedData}):
 *
 *   The token-explorer aggregator groups by `(symbol, name, decimals)` so
 *   USDC-on-Ethereum and USDC-on-Polygon collapse into one display row. That
 *   is correct for "portfolio totals" but DANGEROUS for batch send: a sweep
 *   needs a single chain + contract address to be valid. The user explicitly
 *   asked for "USDT BEP20" and "USDT ERC20" to be separate options, so the
 *   identity here is `(chainSlug, contractAddress.toLowerCase())`.
 *
 * Why we filter out spam:
 *   `possibleSpam` from Alchemy flags dust/airdrop tokens. Including them
 *   would tempt the user to sweep ⊕ them, which usually fails (revert on
 *   transfer) and burns gas. Skipping them is the conservative default.
 *
 * Why native is treated as a sweep candidate:
 *   The user might genuinely want to consolidate ETH across N wallets to a
 *   single destination. Each contributing wallet still has to reserve its
 *   own gas (the destination wallet doesn't help pay) — that's handled in
 *   the preview step, NOT here. The hook just surfaces the candidates.
 *
 * Why we sum USD across holders even when usdPrice is null on some:
 *   `usdValue` is already 0 in that case (see TokenBalance shape), so the
 *   sum stays consistent with what the cards already display. We do NOT
 *   try to re-derive USD by mixing prices across wallets — that would be a
 *   source of subtle accounting drift.
 */

import { useMemo } from 'react'

import type { Address, NetworkData, TokenBalance, Wallet } from '@/types'
import { useWalletStore } from '@/stores/walletStore'
import { chainBySlug, type ChainSlug } from '@/lib/chains'
import { formatUnitsDecimal } from '@/lib/alchemyClient'

/**
 * A single wallet's contribution to a batchable token.
 *
 * `amountRaw` keeps the on-chain integer for the eventual `parseUnits`
 * round-trip (and to avoid lossy floats when summing across many wallets).
 * `amount` and `usdValue` are display-only mirrors of the wallet's row.
 */
export interface BatchableHolder {
  walletAddress: Address
  /** Raw token amount in smallest units (BigInt-safe string). */
  amountRaw: string
  /** Display-formatted amount (token's decimals applied). */
  amount: string
  /** USD value for this holder's contribution (0 if no price). */
  usdValue: number
  /** Original token row from the wallet's NetworkData. */
  token: TokenBalance
}

/**
 * A token + chain pair that is sweepable across one or more `canSign`
 * wallets. Same symbol on different chains is intentionally a separate
 * entry (see module doc).
 */
export interface BatchableToken {
  /** Stable unique key: `${chainSlug}:${contractAddress.toLowerCase()}` */
  key: string
  chainSlug: string
  chainName: string
  /** Native ticker of the chain (e.g. "ETH"), surfaced for gas-warning UI. */
  nativeSymbol: string
  symbol: string
  name: string
  decimals: number
  logo: string | null
  /** Lowercased contract address. NATIVE_TOKEN_SENTINEL for native. */
  contractAddress: string
  isNative: boolean
  /** Contributing wallets, sorted by `usdValue` descending. */
  holders: BatchableHolder[]
  /** Sum of holders' decimal amounts (display string). */
  totalAmount: string
  /** Sum of holders' USD values (display number). */
  totalUsd: number
}

interface Bucket {
  key: string
  chainSlug: string
  chainName: string
  nativeSymbol: string
  symbol: string
  name: string
  decimals: number
  logo: string | null
  contractAddress: string
  isNative: boolean
  holders: BatchableHolder[]
  amountRawSum: bigint
  totalUsd: number
}

/**
 * Decide whether a wallet contributes ANY rows to the batchable list.
 *
 * The three conditions are independent — a wallet without signing power
 * can't broadcast, a non-success wallet hasn't got fresh data, and a
 * `null` data block means the bridge hasn't populated it yet.
 */
function isEligibleWallet(w: Wallet): boolean {
  return w.canSign === true && w.status === 'success' && w.data !== null
}

/**
 * Decide whether a single token row from a wallet's data should
 * contribute to a batch group.
 */
function isEligibleToken(t: TokenBalance): boolean {
  if (t.amountRaw === '0') return false
  if (t.possibleSpam) return false
  return true
}

/**
 * Derive the batch-sweep candidate list from the live wallet store.
 *
 * Pure data transformation — no side effects, no fetches. Recomputes when
 * `wallets` reference changes (zustand snapshot equality).
 */
export function useBatchableTokens(): BatchableToken[] {
  const wallets = useWalletStore((s) => s.wallets)

  return useMemo<BatchableToken[]>(() => {
    const buckets = new Map<string, Bucket>()

    for (const wallet of wallets) {
      if (!isEligibleWallet(wallet)) continue
      const data = wallet.data
      if (data === null) continue // re-check for TS narrowing

      for (const network of data) {
        const chain = chainBySlug[network.chainSlug as ChainSlug]
        // Defensive: ignore any chain slug we don't recognise — the rest
        // of the app would already render it as "unknown" anyway.
        if (!chain) continue

        for (const token of network.tokens) {
          if (!isEligibleToken(token)) continue

          // Skip rows with a malformed raw amount rather than poisoning
          // the bucket sum with NaN-like values.
          let rawAmount: bigint
          try {
            rawAmount = BigInt(token.amountRaw)
          } catch {
            continue
          }
          if (rawAmount === 0n) continue

          const contractLower = token.contractAddress.toLowerCase()
          const key = `${network.chainSlug}:${contractLower}`

          let bucket = buckets.get(key)
          if (!bucket) {
            bucket = {
              key,
              chainSlug: network.chainSlug,
              chainName: network.chainName,
              nativeSymbol: chain.nativeSymbol,
              symbol: token.symbol,
              name: token.name,
              decimals: token.decimals,
              logo: token.logo,
              contractAddress: contractLower,
              isNative: token.isNative,
              holders: [],
              amountRawSum: 0n,
              totalUsd: 0,
            }
            buckets.set(key, bucket)
          } else if (bucket.logo === null && token.logo !== null) {
            // First wallet missing the logo, subsequent one has it — adopt.
            bucket.logo = token.logo
          }

          bucket.holders.push({
            walletAddress: wallet.address,
            amountRaw: token.amountRaw,
            amount: token.amount,
            usdValue: token.usdValue,
            token,
          })
          bucket.amountRawSum += rawAmount
          bucket.totalUsd += token.usdValue
        }
      }
    }

    const out: BatchableToken[] = []
    for (const bucket of buckets.values()) {
      // Holders sorted by USD value descending so the preview shows the
      // biggest contributors first.
      bucket.holders.sort((a, b) => b.usdValue - a.usdValue)
      out.push({
        key: bucket.key,
        chainSlug: bucket.chainSlug,
        chainName: bucket.chainName,
        nativeSymbol: bucket.nativeSymbol,
        symbol: bucket.symbol,
        name: bucket.name,
        decimals: bucket.decimals,
        logo: bucket.logo,
        contractAddress: bucket.contractAddress,
        isNative: bucket.isNative,
        holders: bucket.holders,
        totalAmount: formatUnitsDecimal(
          bucket.amountRawSum.toString(),
          bucket.decimals,
        ),
        totalUsd: bucket.totalUsd,
      })
    }

    // Sort by total USD desc, tiebreak alphabetical symbol asc.
    out.sort((a, b) => {
      if (b.totalUsd !== a.totalUsd) return b.totalUsd - a.totalUsd
      return a.symbol.localeCompare(b.symbol)
    })

    return out
  }, [wallets])
}

// Re-export the Network typedef so consumers don't have to dual-import it
// alongside the hook's return shape.
export type { NetworkData }
