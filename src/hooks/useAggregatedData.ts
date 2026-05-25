/**
 * `useAggregatedData` — cross-wallet token aggregation hook.
 *
 * Collapses every `(wallet, chain, token)` triple in the `walletStore` into a
 * canonical per-token row, keyed by `${symbol.toLowerCase()}|${name.toLowerCase()}|${decimals}`.
 *
 * Why include `decimals` in the key:
 *   The same logical token can land on different chains with different decimals
 *   (e.g. some bridged USDC variants). Keying on symbol+name alone would
 *   incorrectly merge them and corrupt the BigInt sum.
 *
 * Why aggregate amounts as BigInt:
 *   Summing decimal-string amounts via `Number` loses precision past ~15
 *   significant digits — unacceptable for chain values that routinely exceed
 *   `Number.MAX_SAFE_INTEGER` at the raw-unit level. BigInt is exact.
 *
 * Source data is filtered to wallets with `status === 'success' && data !== null`,
 * then chains whose slug is in `uiStore.disabledChains` are skipped DURING
 * aggregation only — `chainsInUse` still reports them so the filter chips
 * can show a "(disabled)" affordance.
 */

import { useMemo } from 'react'

import type { TokenBalance } from '@/types'
import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'
import { CHAINS } from '@/lib/chains'
import { formatUnitsDecimal } from '@/lib/alchemyClient'

export interface AggregatedToken {
  /** Stable aggregation key: `${symbol.toLowerCase()}|${name.toLowerCase()}|${decimals}` */
  key: string
  symbol: string
  name: string
  decimals: number
  /** First non-null logo found across all instances. */
  logo: string | null
  /** Unique chain slugs where this token appears (post-disabled-chain filtering). */
  chains: string[]
  /** Total amount as a decimal display string (sum across all wallets/chains). */
  totalAmount: string
  /** Total USD value across all wallets/chains. */
  totalUsd: number
  /** Number of unique wallets holding this token (on any non-disabled chain). */
  walletCount: number
  /** True if ANY contributing instance was flagged `possibleSpam`. */
  possibleSpam: boolean
}

export interface AggregatedData {
  /** Tokens aggregated across all SUCCESS wallets and NON-DISABLED chains, sorted by `totalUsd` desc. */
  tokens: AggregatedToken[]
  /** `tokens` filtered by `uiStore.tokenSearch` (case-insensitive substring on symbol OR name). */
  filteredTokens: AggregatedToken[]
  /** Sum of `totalUsd` across all `filteredTokens`. */
  grandTotalUsd: number
  /** Chains that appear in any success wallet's data — for filter chips. NOT filtered by `disabledChains`. */
  chainsInUse: { slug: string; name: string; hex: string }[]
  /** For each successful wallet, the chain slugs that hold ≥1 token. NOT filtered by `disabledChains`. */
  walletChainsMap: Map<string, string[]>
  /** For each aggregated token key, the wallet addresses contributing to it (respects `disabledChains`). */
  walletsByToken: Map<string, string[]>
}

/** Mutable accumulator for a single `(symbol,name,decimals)` bucket. */
interface AggregationBucket {
  key: string
  symbol: string
  name: string
  decimals: number
  logo: string | null
  chains: Set<string>
  wallets: Set<string>
  amountRawSum: bigint
  totalUsd: number
  possibleSpam: boolean
}

/** Stable canonical key. */
function makeKey(token: TokenBalance): string {
  return `${token.symbol.toLowerCase()}|${token.name.toLowerCase()}|${token.decimals}`
}

export function useAggregatedData(): AggregatedData {
  const wallets = useWalletStore((s) => s.wallets)
  const tokenSearch = useUiStore((s) => s.tokenSearch)
  const disabledChains = useUiStore((s) => s.disabledChains)
  const minUsdValue = useUiStore((s) => s.minUsdValue)

  return useMemo<AggregatedData>(() => {
    const buckets = new Map<string, AggregationBucket>()
    const walletChainsMap = new Map<string, string[]>()
    const chainsInUseSet = new Set<string>()

    for (const wallet of wallets) {
      if (wallet.status !== 'success' || wallet.data === null) continue

      const walletChains: string[] = []

      for (const network of wallet.data) {
        // `chainsInUse` + `walletChainsMap` track raw presence, regardless of
        // whether the chain is currently disabled — otherwise toggling a chain
        // off would also hide its filter chip.
        if (network.tokens.length > 0) {
          chainsInUseSet.add(network.chainSlug)
          walletChains.push(network.chainSlug)
        }

        // Aggregation respects disabled chains.
        if (disabledChains.has(network.chainSlug)) continue

        for (const token of network.tokens) {
          if (token.amountRaw === '0') continue

          let rawAmount: bigint
          try {
            rawAmount = BigInt(token.amountRaw)
          } catch {
            // Malformed raw amount (e.g. "1.5" or "abc"). Skip defensively
            // rather than corrupt the whole bucket's sum.
            continue
          }
          if (rawAmount === 0n) continue

          const key = makeKey(token)
          let bucket = buckets.get(key)
          if (!bucket) {
            bucket = {
              key,
              symbol: token.symbol,
              name: token.name,
              decimals: token.decimals,
              logo: token.logo,
              chains: new Set<string>(),
              wallets: new Set<string>(),
              amountRawSum: 0n,
              totalUsd: 0,
              possibleSpam: false,
            }
            buckets.set(key, bucket)
          }

          if (bucket.logo === null && token.logo !== null) {
            bucket.logo = token.logo
          }
          bucket.chains.add(network.chainSlug)
          bucket.wallets.add(wallet.address)
          bucket.amountRawSum += rawAmount
          bucket.totalUsd += token.usdValue
          if (token.possibleSpam) bucket.possibleSpam = true
        }
      }

      walletChainsMap.set(wallet.address, walletChains)
    }

    const tokens: AggregatedToken[] = []
    const walletsByToken = new Map<string, string[]>()

    for (const bucket of buckets.values()) {
      tokens.push({
        key: bucket.key,
        symbol: bucket.symbol,
        name: bucket.name,
        decimals: bucket.decimals,
        logo: bucket.logo,
        chains: Array.from(bucket.chains),
        totalAmount: formatUnitsDecimal(
          bucket.amountRawSum.toString(),
          bucket.decimals,
        ),
        totalUsd: bucket.totalUsd,
        walletCount: bucket.wallets.size,
        possibleSpam: bucket.possibleSpam,
      })
      walletsByToken.set(bucket.key, Array.from(bucket.wallets))
    }

    // Sort by totalUsd desc, ties broken by symbol asc.
    tokens.sort((a, b) => {
      if (b.totalUsd !== a.totalUsd) return b.totalUsd - a.totalUsd
      return a.symbol.localeCompare(b.symbol)
    })

    const q = tokenSearch.trim().toLowerCase()
    const filteredTokens = tokens.filter((t) => {
      if (t.totalUsd < minUsdValue) return false
      if (q !== '') {
        if (
          !t.symbol.toLowerCase().includes(q) &&
          !t.name.toLowerCase().includes(q)
        ) {
          return false
        }
      }
      return true
    })

    const grandTotalUsd = filteredTokens.reduce(
      (sum, t) => sum + t.totalUsd,
      0,
    )

    // Build `chainsInUse` by walking the canonical CHAINS list — this guards
    // against any stray slug that isn't actually defined as a Chain, and gives
    // us name + hex for free.
    const chainsInUse = CHAINS.filter((c) => chainsInUseSet.has(c.slug))
      .map((c) => ({ slug: c.slug, name: c.name, hex: c.hex }))
      .sort((a, b) => a.name.localeCompare(b.name))

    return {
      tokens,
      filteredTokens,
      grandTotalUsd,
      chainsInUse,
      walletChainsMap,
      walletsByToken,
    }
  }, [wallets, tokenSearch, disabledChains, minUsdValue])
}
