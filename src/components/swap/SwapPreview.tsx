import * as React from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react'
import { formatUnits, parseUnits } from 'viem'

import type {
  Address,
  NetworkData,
  TokenBalance,
  Wallet,
} from '@/types'
import type { ChainSlug } from '@/lib/chains'
import {
  NATIVE_TOKEN_SENTINEL,
  chainBySlug,
} from '@/lib/chains'
import {
  ZeroExError,
  computeUnitPrice,
  getQuote,
  type ZeroExQuoteResponse,
} from '@/lib/swapClient'
import { humanizeViemError } from '@/lib/txSender'
import { formatTokenAmount, formatUsd } from '@/lib/format'
import { useWalletStore } from '@/stores/walletStore'
import { cn } from '@/lib/utils'

import { AddressDisplay } from '@/components/shared/AddressDisplay'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'

import type { SwapDraft } from '@/components/swap/SwapForm'

/** Quote-validity window. After this many ms the quote is considered stale. */
const QUOTE_TTL_MS = 30_000
/** Last `STALE_WARN_MS` of the window shows the amber "stale" warning. */
const STALE_WARN_MS = 5_000

export interface SwapPreviewProps {
  wallet: Wallet
  draft: SwapDraft
  onBack: () => void
  /** User clicked Approve — caller handles approve-then-requote-then-swap. */
  onApprove: (quote: ZeroExQuoteResponse) => void
  /** User clicked Swap — allowance already OK, broadcast directly. */
  onSwap: (quote: ZeroExQuoteResponse) => void
}

type FetchState =
  | { kind: 'loading' }
  | { kind: 'ok'; quote: ZeroExQuoteResponse; fetchedAt: number }
  | { kind: 'liquidity' }
  | { kind: 'auth' }
  | { kind: 'error'; message: string }

/** Locate the native token row so we can derive USD prices. */
function findNativeToken(network: NetworkData | null): TokenBalance | null {
  if (network === null) return null
  return network.tokens.find((t) => t.isNative) ?? null
}

/**
 * Step 2 of the swap flow: fetch a firm 0x quote, render the cost summary,
 * gate on approval, and surface a refresh countdown.
 *
 * Side-effects:
 *   - On mount: calls `getQuote` (no signing). Result lands in `FetchState`.
 *   - On "Refresh quote" click: re-fetches, resets `fetchedAt`.
 *   - Ticks `now` every 250 ms while a quote is live so the countdown stays
 *     accurate without re-fetching.
 *
 * Failure modes (each rendered inline, never a toast):
 *   - `ZeroExError.isLiquidity` → "No route available for this size."
 *   - `ZeroExError.isAuth`      → "0x API key rejected. Update in Settings."
 *   - anything else             → humanized error + Refresh
 *
 * Confirmation flow:
 *   - `quote.issues.allowance !== null` → "Approve {symbol}" + disabled "Swap"
 *   - `quote.issues.allowance === null` → single "Swap" button
 *   - Either button is disabled while the countdown reaches zero.
 */
export function SwapPreview({
  wallet,
  draft,
  onBack,
  onApprove,
  onSwap,
}: SwapPreviewProps): React.ReactElement {
  const zeroExApiKey = useWalletStore((s) => s.zeroExApiKey)

  // Resolve the chain + native token for label/USD derivation.
  const network: NetworkData | null = React.useMemo(() => {
    if (wallet.data === null) return null
    return (
      wallet.data.find((n) => n.chainSlug === draft.chainSlug) ?? null
    )
  }, [wallet.data, draft.chainSlug])

  const chain =
    network === null
      ? null
      : chainBySlug[network.chainSlug as ChainSlug] ?? null

  const nativeToken = findNativeToken(network)
  const nativeUsdPrice = nativeToken?.usdPrice ?? null

  const [state, setState] = React.useState<FetchState>({ kind: 'loading' })

  // Generation counter so stale fetches don't clobber later state.
  const genRef = React.useRef<number>(0)

  /**
   * Fire the actual /quote call. Used both at mount and on user-driven
   * refresh. Each call bumps the generation token so previous fetches
   * become no-ops.
   */
  const fetchQuote = React.useCallback((): void => {
    if (chain === null) {
      setState({
        kind: 'error',
        message: 'Chain not supported in this build.',
      })
      return
    }
    if (zeroExApiKey.trim() === '') {
      setState({
        kind: 'error',
        message: '0x API key required to fetch swap quotes.',
      })
      return
    }

    let sellAmountUnits: bigint
    try {
      sellAmountUnits = parseUnits(draft.sellAmount, draft.sellTokenDecimals)
    } catch (err) {
      setState({
        kind: 'error',
        message: `Invalid amount: ${humanizeViemError(err)}`,
      })
      return
    }

    const myGen = genRef.current + 1
    genRef.current = myGen
    setState({ kind: 'loading' })

    void (async () => {
      try {
        const quote = await getQuote(
          {
            chainId: chain.chainId,
            sellToken: draft.sellTokenContract,
            buyToken: NATIVE_TOKEN_SENTINEL as Address,
            sellAmount: sellAmountUnits,
            taker: wallet.address,
            slippageBps: draft.slippageBps,
          },
          { apiKey: zeroExApiKey },
        )
        if (genRef.current !== myGen) return
        setState({ kind: 'ok', quote, fetchedAt: Date.now() })
      } catch (err) {
        if (genRef.current !== myGen) return
        if (err instanceof ZeroExError) {
          if (err.isLiquidity) {
            setState({ kind: 'liquidity' })
            return
          }
          if (err.isAuth) {
            setState({ kind: 'auth' })
            return
          }
          setState({ kind: 'error', message: err.message })
          return
        }
        setState({ kind: 'error', message: humanizeViemError(err) })
      }
    })()
  }, [
    chain,
    draft.sellAmount,
    draft.sellTokenContract,
    draft.sellTokenDecimals,
    draft.slippageBps,
    wallet.address,
    zeroExApiKey,
  ])

  React.useEffect(() => {
    fetchQuote()
  }, [fetchQuote])

  // Live tick for the countdown. Only runs while a quote is present.
  const [now, setNow] = React.useState<number>(() => Date.now())
  React.useEffect(() => {
    if (state.kind !== 'ok') return
    const id = setInterval(() => {
      setNow(Date.now())
    }, 250)
    return () => {
      clearInterval(id)
    }
  }, [state.kind])

  // ---------------------------------------------------------------------
  // Failure branches
  // ---------------------------------------------------------------------
  if (state.kind === 'liquidity') {
    return (
      <ErrorPanel
        title="No route available for this size on 0x."
        onBack={onBack}
        onRefresh={fetchQuote}
      />
    )
  }
  if (state.kind === 'auth') {
    return (
      <ErrorPanel
        title="0x API key rejected. Update your key in Settings."
        onBack={onBack}
      />
    )
  }
  if (state.kind === 'error') {
    return (
      <ErrorPanel
        title={state.message}
        onBack={onBack}
        onRefresh={fetchQuote}
      />
    )
  }
  if (state.kind === 'loading') {
    return (
      <div className="flex flex-col gap-4">
        <div
          className="flex items-center gap-2 rounded-md border border-muted-foreground/20 bg-muted/30 px-3 py-2 text-sm"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Fetching quote…</span>
        </div>
        <div className="flex justify-start">
          <Button variant="outline" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            Back
          </Button>
        </div>
      </div>
    )
  }

  // ---------------------------------------------------------------------
  // Success branch
  // ---------------------------------------------------------------------
  const { quote, fetchedAt } = state
  // We checked chain !== null in fetchQuote; assert here for the type
  // narrower's benefit.
  if (chain === null) {
    return (
      <ErrorPanel
        title="Chain not supported in this build."
        onBack={onBack}
      />
    )
  }

  const sellDecimals = draft.sellTokenDecimals
  const nativeDecimals = chain.nativeDecimals
  const unitPrice = computeUnitPrice(quote, sellDecimals, nativeDecimals)
  const youReceive = formatUnits(BigInt(quote.buyAmount), nativeDecimals)
  const minReceive = formatUnits(BigInt(quote.minBuyAmount), nativeDecimals)
  const gasWei = BigInt(quote.transaction.gas) * BigInt(quote.transaction.gasPrice)
  const gasNative = formatUnits(gasWei, nativeDecimals)
  const gasUsd =
    nativeUsdPrice !== null
      ? formatUsd(Number(gasNative) * nativeUsdPrice)
      : '\u2014'

  // Countdown state.
  const elapsed = Math.max(0, now - fetchedAt)
  const remainingMs = Math.max(0, QUOTE_TTL_MS - elapsed)
  const remainingSec = Math.ceil(remainingMs / 1000)
  const isStale = remainingMs === 0
  const isWarnZone = !isStale && remainingMs <= STALE_WARN_MS

  // Approval gating.
  const needsApproval = quote.issues.allowance !== null
  const confirmDisabled = isStale

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-lg border bg-card/40 p-3 space-y-3">
        <Row label="From">
          <div className="flex items-center gap-2 min-w-0">
            <AddressDisplay address={wallet.address} size="sm" />
            <Badge variant="outline">{chain.name}</Badge>
          </div>
        </Row>

        <Separator />

        <Row label="Route">
          <div className="flex items-center gap-2 text-sm">
            <span className="font-medium">{draft.sellTokenSymbol}</span>
            <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <span className="font-medium">{chain.nativeSymbol}</span>
          </div>
        </Row>

        <Separator />

        <Row label="Rate">
          <span className="text-sm tabular-nums" data-testid="swap-rate">
            1 {draft.sellTokenSymbol} ={' '}
            {formatTokenAmount(unitPrice.toString())} {chain.nativeSymbol}
          </span>
        </Row>

        <Separator />

        <Row label="You send">
          <span className="text-sm font-medium tabular-nums" data-testid="swap-send">
            {formatTokenAmount(draft.sellAmount)} {draft.sellTokenSymbol}
          </span>
        </Row>

        <Separator />

        <Row label="You receive (estimated)">
          <span className="text-sm font-medium tabular-nums" data-testid="swap-receive">
            {formatTokenAmount(youReceive)} {chain.nativeSymbol}
          </span>
        </Row>

        <Row label="Minimum received">
          <span className="text-xs text-muted-foreground tabular-nums" data-testid="swap-min">
            {formatTokenAmount(minReceive)} {chain.nativeSymbol}
          </span>
        </Row>

        <Separator />

        <Row label="Slippage">
          <span className="text-sm tabular-nums">{draft.slippageBps / 100}%</span>
        </Row>

        <Separator />

        <Row label="Network fee (estimated)">
          <div className="text-right">
            <div className="text-sm tabular-nums" data-testid="swap-gas-native">
              {formatTokenAmount(gasNative)} {chain.nativeSymbol}
            </div>
            <div
              className="text-xs text-muted-foreground tabular-nums"
              data-testid="swap-gas-usd"
            >
              {gasUsd}
            </div>
          </div>
        </Row>

        <Separator />

        <Row label="Quote valid for">
          <span
            className={cn(
              'text-sm tabular-nums',
              isStale && 'text-destructive',
              isWarnZone && 'text-amber-600 dark:text-amber-400',
            )}
            data-testid="swap-countdown"
          >
            {isStale
              ? 'Stale — refresh required'
              : `${remainingSec}s${isWarnZone ? ' — refresh recommended' : ''}`}
          </span>
        </Row>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          Back
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={fetchQuote}
            aria-label="Refresh quote"
          >
            <RefreshCw aria-hidden="true" />
            Refresh quote
          </Button>

          {needsApproval ? (
            <>
              <Button
                onClick={() => {
                  onApprove(quote)
                }}
                disabled={confirmDisabled}
                data-testid="swap-approve-btn"
              >
                Step 1: Approve {draft.sellTokenSymbol}
              </Button>
              <Button disabled data-testid="swap-swap-btn-disabled">
                Step 2: Swap
              </Button>
            </>
          ) : (
            <Button
              onClick={() => {
                onSwap(quote)
              }}
              disabled={confirmDisabled}
              data-testid="swap-swap-btn"
            >
              Swap
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

function Row({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}): React.ReactElement {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-xs uppercase tracking-wide text-muted-foreground pt-0.5">
        {label}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/**
 * Compact error layout shared by `liquidity`, `auth`, and generic `error`
 * branches. `onRefresh` is omitted for the auth case (refreshing won't fix a
 * rejected key).
 */
function ErrorPanel({
  title,
  onBack,
  onRefresh,
}: {
  title: string
  onBack: () => void
  onRefresh?: () => void
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-3">
      <div
        className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        role="alert"
      >
        <X className="h-4 w-4 mt-0.5" aria-hidden="true" />
        <span className="break-words">{title}</span>
      </div>
      <div className="flex justify-between gap-2">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          Back
        </Button>
        {onRefresh !== undefined && (
          <Button variant="ghost" size="sm" onClick={onRefresh}>
            <RefreshCw aria-hidden="true" />
            Refresh
          </Button>
        )}
      </div>
    </div>
  )
}
