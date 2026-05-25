import * as React from 'react'
import { Check, ExternalLink, Loader2, X } from 'lucide-react'
import {
  maxUint256,
  parseUnits,
  type Hex,
  type TransactionReceipt,
} from 'viem'
import { toast } from 'sonner'

import type { Address, Wallet } from '@/types'
import type { ChainSlug } from '@/lib/chains'
import {
  NATIVE_TOKEN_SENTINEL,
  chainBySlug,
} from '@/lib/chains'
import {
  getQuote,
  ZeroExError,
  type ZeroExQuoteResponse,
} from '@/lib/swapClient'
import {
  humanizeViemError,
  sendErc20Approval,
  sendRawTransaction,
  waitForReceipt,
} from '@/lib/txSender'
import { shortAddress } from '@/lib/shortAddress'
import { useWalletStore } from '@/stores/walletStore'
import { cn } from '@/lib/utils'

import { Button } from '@/components/ui/button'

import type { SwapDraft } from '@/components/swap/SwapForm'

/**
 * Discriminated union of the swap lifecycle.
 *
 *   approving         → approve tx sent, waiting for receipt
 *   requoting         → approval confirmed; refetching a fresh quote
 *   swapping          → swap tx sent, waiting for receipt
 *   confirmed-approve → (transient) approval mined; immediately rolls into requoting
 *   confirmed-swap    → terminal success
 *   failed            → terminal failure; may carry partial hashes for context
 */
export type SwapState =
  | { kind: 'approving'; approveHash?: Hex }
  | { kind: 'requoting'; approveHash: Hex }
  | { kind: 'swapping'; approveHash?: Hex; swapHash?: Hex }
  | { kind: 'confirmed-approve'; approveHash: Hex }
  | {
      kind: 'confirmed-swap'
      approveHash?: Hex
      swapHash: Hex
      receipt: TransactionReceipt
    }
  | { kind: 'failed'; error: string; approveHash?: Hex; swapHash?: Hex }

export interface SwapStatusProps {
  wallet: Wallet
  draft: SwapDraft
  quote: ZeroExQuoteResponse
  /** 'approve' → run approval → requote → swap. 'swap' → broadcast directly. */
  mode: 'approve' | 'swap'
  /** Invoked when the user clicks Close after a terminal state. */
  onDone: () => void
  /**
   * Reports every state transition up to the parent so it can decide whether
   * to allow Escape / outside-click dismissal. Optional.
   */
  onStateChange?: (state: SwapState) => void
}

/**
 * Step 3 of the swap flow: actually broadcast the approval (if needed) and
 * then the swap, surfacing every lifecycle transition until terminal.
 *
 * Side-effects:
 *   - `mode='swap'`     → broadcasts swap immediately, waits for receipt.
 *   - `mode='approve'`  → approve → wait → requote (`getQuote`) → swap → wait.
 *   - On terminal success: `toast.success` + `retryWallet(wallet.address)`
 *     so the user's balances refetch in the background.
 *
 * Dismiss-guard contract:
 *   The parent should treat `approving | requoting | swapping` as in-flight
 *   states and block Escape / outside-click until SwapStatus reports a
 *   terminal state via `onStateChange`.
 *
 * StrictMode safety:
 *   A `useRef<boolean>` gate prevents the mount effect from re-broadcasting
 *   the approval/swap when React invokes the effect twice during dev.
 */
export function SwapStatus({
  wallet,
  draft,
  quote,
  mode,
  onDone,
  onStateChange,
}: SwapStatusProps): React.ReactElement {
  const alchemyApiKey = useWalletStore((s) => s.apiKey)
  const zeroExApiKey = useWalletStore((s) => s.zeroExApiKey)
  const retryWallet = useWalletStore((s) => s.retryWallet)

  const [state, setState] = React.useState<SwapState>(() =>
    mode === 'approve' ? { kind: 'approving' } : { kind: 'swapping' },
  )

  // Latch the parent callback so we don't need it as an effect dep.
  const onStateChangeRef = React.useRef(onStateChange)
  React.useEffect(() => {
    onStateChangeRef.current = onStateChange
  }, [onStateChange])

  React.useEffect(() => {
    onStateChangeRef.current?.(state)
  }, [state])

  // One-shot guard: useEffect can run twice in StrictMode; we MUST NOT
  // broadcast twice.
  const fired = React.useRef(false)

  React.useEffect(() => {
    if (fired.current) return
    fired.current = true

    const slug = draft.chainSlug as ChainSlug
    const chain = chainBySlug[slug]
    if (!chain) {
      setState({
        kind: 'failed',
        error: `Unknown chain: ${draft.chainSlug}`,
      })
      toast.error('Unknown chain')
      return
    }
    if (alchemyApiKey.trim() === '') {
      setState({
        kind: 'failed',
        error: 'Alchemy API key required to broadcast.',
      })
      toast.error('Alchemy API key required')
      return
    }

    /** Broadcast the (already-quoted) swap transaction and await receipt. */
    const broadcastSwap = async (
      currentQuote: ZeroExQuoteResponse,
      approveHash?: Hex,
    ): Promise<void> => {
      setState({ kind: 'swapping', approveHash })
      let swapHash: Hex
      try {
        swapHash = await sendRawTransaction({
          slug,
          alchemyApiKey,
          signerAddress: wallet.address,
          to: currentQuote.transaction.to,
          data: currentQuote.transaction.data,
          value: BigInt(currentQuote.transaction.value),
          gas: currentQuote.transaction.gas
            ? BigInt(currentQuote.transaction.gas)
            : undefined,
        })
      } catch (err) {
        console.error('[swap] broadcast failed', { slug, err })
        const msg = humanizeViemError(err)
        setState({ kind: 'failed', error: msg, approveHash })
        toast.error(msg)
        return
      }
      // Surface the swap hash while waiting for the receipt.
      setState({ kind: 'swapping', approveHash, swapHash })
      try {
        const receipt = await waitForReceipt({
          slug,
          alchemyApiKey,
          hash: swapHash,
        })
        if (receipt.status === 'success') {
          setState({
            kind: 'confirmed-swap',
            approveHash,
            swapHash,
            receipt,
          })
          toast.success('Swap confirmed')
          retryWallet(wallet.address)
        } else {
          setState({
            kind: 'failed',
            error: 'Swap reverted on-chain',
            approveHash,
            swapHash,
          })
          toast.error('Swap reverted on-chain')
        }
      } catch (err) {
        console.error('[swap] receipt wait failed', { slug, swapHash, err })
        const msg = humanizeViemError(err)
        setState({ kind: 'failed', error: msg, approveHash, swapHash })
        toast.error(msg)
      }
    }

    void (async () => {
      if (mode === 'swap') {
        await broadcastSwap(quote)
        return
      }

      // mode === 'approve'
      const spender: Address | undefined =
        quote.allowanceTarget ?? quote.issues.allowance?.spender ?? undefined
      if (!spender) {
        const msg = '0x quote did not return an allowance spender'
        setState({ kind: 'failed', error: msg })
        toast.error(msg)
        return
      }

      setState({ kind: 'approving' })
      let approveHash: Hex
      try {
        approveHash = await sendErc20Approval({
          slug,
          alchemyApiKey,
          signerAddress: wallet.address,
          token: draft.sellTokenContract,
          spender,
          amountUnits: maxUint256,
        })
      } catch (err) {
        console.error('[swap] approval broadcast failed', { slug, err })
        const msg = humanizeViemError(err)
        setState({ kind: 'failed', error: msg })
        toast.error(msg)
        return
      }
      setState({ kind: 'approving', approveHash })

      try {
        const receipt = await waitForReceipt({
          slug,
          alchemyApiKey,
          hash: approveHash,
        })
        if (receipt.status !== 'success') {
          const msg = 'Approval reverted on-chain'
          setState({ kind: 'failed', error: msg, approveHash })
          toast.error(msg)
          return
        }
      } catch (err) {
        console.error('[swap] approval receipt failed', { slug, approveHash, err })
        const msg = humanizeViemError(err)
        setState({ kind: 'failed', error: msg, approveHash })
        toast.error(msg)
        return
      }

      // Approval confirmed → fetch a fresh quote (the previous one may now
      // have a different `transaction.value` / `data` because the allowance
      // issue has been resolved).
      setState({ kind: 'requoting', approveHash })
      let freshQuote: ZeroExQuoteResponse
      try {
        let sellAmountUnits: bigint
        try {
          sellAmountUnits = parseUnits(
            draft.sellAmount,
            draft.sellTokenDecimals,
          )
        } catch (err) {
          throw new Error(`Invalid amount: ${humanizeViemError(err)}`)
        }
        freshQuote = await getQuote(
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
      } catch (err) {
        let msg: string
        if (err instanceof ZeroExError) {
          if (err.isLiquidity) {
            msg = 'No route available for this size on 0x.'
          } else if (err.isAuth) {
            msg = '0x API key rejected. Update your key in Settings.'
          } else {
            msg = err.message
          }
        } else {
          msg = humanizeViemError(err)
        }
        setState({ kind: 'failed', error: msg, approveHash })
        toast.error(msg)
        return
      }

      await broadcastSwap(freshQuote, approveHash)
    })()
  }, [
    alchemyApiKey,
    draft.chainSlug,
    draft.sellAmount,
    draft.sellTokenContract,
    draft.sellTokenDecimals,
    draft.slippageBps,
    mode,
    quote,
    retryWallet,
    wallet.address,
    zeroExApiKey,
  ])

  // ---------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------
  const slug = draft.chainSlug as ChainSlug
  const chain = chainBySlug[slug] as
    | (typeof chainBySlug)[ChainSlug]
    | undefined
  const explorerBase = chain?.explorerUrl ?? ''
  const explorerHref = (hash: Hex): string =>
    explorerBase === '' ? '' : `${explorerBase}/${hash}`

  const isTerminal =
    state.kind === 'confirmed-swap' || state.kind === 'failed'

  return (
    <div className="flex flex-col gap-4">
      <div
        className={cn(
          'flex items-start gap-3 rounded-lg border p-4',
          (state.kind === 'approving' ||
            state.kind === 'requoting' ||
            state.kind === 'swapping' ||
            state.kind === 'confirmed-approve') &&
            'border-muted-foreground/20 bg-muted/30',
          state.kind === 'confirmed-swap' &&
            'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
          state.kind === 'failed' &&
            'border-destructive/30 bg-destructive/10 text-destructive',
        )}
        role={state.kind === 'failed' ? 'alert' : 'status'}
        aria-live={state.kind === 'failed' ? undefined : 'polite'}
      >
        <StatusIcon kind={state.kind} />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-medium">
            {statusLabel(state, draft, chain?.nativeSymbol ?? '')}
          </p>

          {/* Approval hash row (kept visible across requoting + swapping +
              terminal states for context). */}
          {(state.kind === 'approving' ||
            state.kind === 'requoting' ||
            state.kind === 'swapping' ||
            state.kind === 'confirmed-swap' ||
            state.kind === 'failed') &&
            'approveHash' in state &&
            state.approveHash !== undefined && (
              <HashRow
                label="Approval"
                hash={state.approveHash}
                explorerHref={explorerHref}
                testId="swap-approve-hash"
              />
            )}

          {/* Swap hash row. */}
          {(state.kind === 'swapping' ||
            state.kind === 'confirmed-swap' ||
            state.kind === 'failed') &&
            'swapHash' in state &&
            state.swapHash !== undefined && (
              <HashRow
                label="Swap"
                hash={state.swapHash}
                explorerHref={explorerHref}
                testId="swap-tx-hash"
              />
            )}

          {state.kind === 'failed' && (
            <p className="text-xs break-words opacity-90">{state.error}</p>
          )}
        </div>
      </div>

      <div className="flex justify-end">
        <Button
          variant={state.kind === 'confirmed-swap' ? 'default' : 'outline'}
          onClick={onDone}
          disabled={!isTerminal}
        >
          Close
        </Button>
      </div>
    </div>
  )
}

function statusLabel(
  state: SwapState,
  draft: SwapDraft,
  nativeSymbol: string,
): string {
  switch (state.kind) {
    case 'approving':
      return `Approving ${draft.sellTokenSymbol}…`
    case 'requoting':
      return 'Approval confirmed. Refreshing quote…'
    case 'swapping':
      return `Swapping ${draft.sellTokenSymbol} → ${nativeSymbol}…`
    case 'confirmed-approve':
      return 'Approval confirmed'
    case 'confirmed-swap':
      return 'Swap confirmed'
    case 'failed':
      return 'Swap failed'
  }
}

function StatusIcon({
  kind,
}: {
  kind: SwapState['kind']
}): React.ReactElement {
  if (kind === 'confirmed-swap' || kind === 'confirmed-approve') {
    return <Check className="h-5 w-5 mt-0.5" aria-hidden="true" />
  }
  if (kind === 'failed') {
    return <X className="h-5 w-5 mt-0.5" aria-hidden="true" />
  }
  return (
    <Loader2
      className="h-5 w-5 mt-0.5 animate-spin"
      aria-hidden="true"
    />
  )
}

function HashRow({
  label,
  hash,
  explorerHref,
  testId,
}: {
  label: string
  hash: Hex
  explorerHref: (h: Hex) => string
  testId: string
}): React.ReactElement {
  const href = explorerHref(hash)
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-muted-foreground">{label}:</span>
      <span className="font-mono opacity-80" data-testid={testId}>
        {shortAddress(hash, 10, 6)}
      </span>
      {href !== '' && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
          aria-label={`View ${label} transaction on explorer`}
        >
          View
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      )}
    </div>
  )
}
