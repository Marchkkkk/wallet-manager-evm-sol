import * as React from 'react'
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type { Hex, TransactionReceipt } from 'viem'

import type { Address } from '@/types'
import type { ChainSlug } from '@/lib/chains'
import { chainBySlug } from '@/lib/chains'
import {
  humanizeViemError,
  sendErc20,
  sendNative,
  waitForReceipt,
} from '@/lib/txSender'
import { shortAddress } from '@/lib/shortAddress'
import { useWalletStore } from '@/stores/walletStore'
import { cn } from '@/lib/utils'

import type { BatchableToken } from '@/hooks/useBatchableTokens'
import type { BatchDraft } from '@/components/batch/BatchSendForm'
import type { BatchExecutionItem } from '@/components/batch/BatchSendPreview'

import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'

/**
 * Per-wallet broadcast state. Sequential within a batch, so at most one
 * `signing`/`pending` exists at any moment, but past states stick around for
 * the user to scan after the fact.
 */
export type PerWalletState =
  | { kind: 'queued' }
  | { kind: 'signing' }
  | { kind: 'pending'; hash: Hex }
  | { kind: 'confirmed'; hash: Hex; receipt: TransactionReceipt }
  | { kind: 'failed'; error: string; hash?: Hex }
  | { kind: 'skipped' }

export interface BatchSendStatusProps {
  draft: BatchDraft
  token: BatchableToken
  /** Items handed from {@link BatchSendPreview} via its `onConfirm`. */
  selectedItems: BatchExecutionItem[]
  /**
   * User-chosen parallelism limit from the preview step. Expected in
   * `[BATCH_CONCURRENCY_MIN, BATCH_CONCURRENCY_MAX]` but the broadcast
   * loop re-clamps defensively before constructing the p-limit instance.
   *
   * NOTE: this prop is wired through in the same commit that introduces
   * the preview UI but isn't read by the sequential loop yet — the
   * parallel execution lands in a follow-up commit so each step stays
   * green on its own.
   */
  concurrentTasks?: number
  onDone: () => void
  /**
   * Reports whether the broadcast loop is still mid-flight. The parent
   * dialog uses this to gate Escape / outside-click dismissal — once every
   * row is terminal (`confirmed | failed | skipped`) the dialog reverts to
   * normal dismiss behaviour.
   */
  onInFlightChange?: (inFlight: boolean) => void
}

/**
 * Step 3 of the batch flow: sequential broadcast + receipt-wait, with a
 * Stop affordance and a final summary toast.
 *
 * Why sequential (not parallel):
 *   1. The user can press Stop between waves — impossible with `Promise.all`.
 *   2. Each broadcast/receipt window is its own visible step, so the
 *      progress bar feels honest.
 *   3. Some chains rate-limit aggressive broadcasts from the same IP; the
 *      one-tx-at-a-time pace dodges accidental 429s on the receipt path.
 *
 * Why we DON'T abort on a single failure:
 *   Each wallet is independent. If wallet 3 of 8 has a revert, wallets
 *   4-8 might still succeed (e.g. different ERC-20 allowance state). We
 *   record the failure, console.error the raw err, and keep going.
 *
 * Why `retryWallet` only fires for confirmed sends:
 *   `retryWallet` clears the wallet's data + bumps the retry nonce, which
 *   triggers a fresh balance fetch via the useWalletBalances bridge.
 *   That's the desired post-success behaviour (balance went down). Doing
 *   it after failures would mask the real reason — the user would see
 *   "loading" instead of an unchanged balance, which is misleading.
 */
export function BatchSendStatus({
  draft,
  token,
  selectedItems,
  concurrentTasks: _concurrentTasks,
  onDone,
  onInFlightChange,
}: BatchSendStatusProps): React.ReactElement {
  // Underscore-prefixed so TS's noUnusedLocals stays happy. The next commit
  // replaces the sequential loop below with a p-limit-throttled parallel
  // map that consumes this value.
  void _concurrentTasks
  const alchemyApiKey = useWalletStore((s) => s.apiKey)
  const retryWallet = useWalletStore((s) => s.retryWallet)

  // Per-wallet state map, keyed by lowercase address.
  const [states, setStates] = React.useState<Record<string, PerWalletState>>(
    () => {
      const initial: Record<string, PerWalletState> = {}
      for (const it of selectedItems) {
        initial[it.walletAddress.toLowerCase()] = { kind: 'queued' }
      }
      return initial
    },
  )

  /**
   * Stop is a one-shot signal — we read it between items, never abort an
   * in-flight broadcast (no clean way to do that with viem's signer path
   * anyway). Using a ref + state pair: the ref drives the loop logic, the
   * state drives the UI's "Stopping…" affordance.
   */
  const stopRequestedRef = React.useRef<boolean>(false)
  const [stopRequested, setStopRequested] = React.useState<boolean>(false)

  // One-shot guard against StrictMode double-mount running the loop twice.
  const startedRef = React.useRef<boolean>(false)

  const chainSlug = token.chainSlug as ChainSlug
  const chain = chainBySlug[chainSlug]
  const explorerBase = chain?.explorerUrl ?? ''
  const explorerHref = (hash: Hex): string =>
    explorerBase === '' ? '' : `${explorerBase}/${hash}`

  // ------------------------------------------------------------------
  // Broadcast loop
  // ------------------------------------------------------------------
  React.useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true

    if (alchemyApiKey.trim() === '') {
      // Without an API key we can't broadcast anything. Mark every item
      // as failed with a clear reason and bail out.
      const next: Record<string, PerWalletState> = {}
      for (const it of selectedItems) {
        next[it.walletAddress.toLowerCase()] = {
          kind: 'failed',
          error: 'Alchemy API key required',
        }
      }
      setStates(next)
      toast.error('Alchemy API key required')
      return
    }

    void (async () => {
      let confirmedCount = 0
      let failedCount = 0
      let skippedCount = 0

      for (const item of selectedItems) {
        const key = item.walletAddress.toLowerCase()
        if (stopRequestedRef.current) {
          // Everything from here onward gets marked skipped.
          setStates((prev) => ({ ...prev, [key]: { kind: 'skipped' } }))
          skippedCount += 1
          continue
        }
        setStates((prev) => ({ ...prev, [key]: { kind: 'signing' } }))

        let hash: Hex
        try {
          if (token.isNative) {
            const override = item.nativeGasOverride
            hash = await sendNative({
              slug: chainSlug,
              alchemyApiKey,
              signerAddress: item.walletAddress,
              to: draft.destination,
              value: item.sendAmountWei,
              ...(override?.gas !== undefined && { gas: override.gas }),
              ...(override?.maxFeePerGas !== undefined && {
                maxFeePerGas: override.maxFeePerGas,
              }),
              ...(override?.maxPriorityFeePerGas !== undefined && {
                maxPriorityFeePerGas: override.maxPriorityFeePerGas,
              }),
              ...(override?.gasPrice !== undefined && {
                gasPrice: override.gasPrice,
              }),
            })
          } else {
            hash = await sendErc20({
              slug: chainSlug,
              alchemyApiKey,
              signerAddress: item.walletAddress,
              token: token.contractAddress as Address,
              decimals: token.decimals,
              to: draft.destination,
              amountUnits: item.sendAmountWei,
            })
          }
        } catch (err) {
          // Mirror TransactionStatus: log the raw error so users can copy
          // it from DevTools when the humanised string is too generic.
          console.error('[batch] broadcast failed', {
            wallet: item.walletAddress,
            slug: chainSlug,
            isNative: token.isNative,
            err,
          })
          const msg = humanizeViemError(err)
          setStates((prev) => ({
            ...prev,
            [key]: { kind: 'failed', error: msg },
          }))
          failedCount += 1
          continue
        }

        setStates((prev) => ({ ...prev, [key]: { kind: 'pending', hash } }))

        try {
          const receipt = await waitForReceipt({
            slug: chainSlug,
            alchemyApiKey,
            hash,
          })
          if (receipt.status === 'success') {
            setStates((prev) => ({
              ...prev,
              [key]: { kind: 'confirmed', hash, receipt },
            }))
            confirmedCount += 1
            // Refresh this wallet's balances in the background.
            retryWallet(item.walletAddress)
          } else {
            setStates((prev) => ({
              ...prev,
              [key]: {
                kind: 'failed',
                error: 'Transaction reverted on-chain',
                hash,
              },
            }))
            failedCount += 1
          }
        } catch (err) {
          console.error('[batch] receipt wait failed', {
            wallet: item.walletAddress,
            slug: chainSlug,
            hash,
            err,
          })
          const msg = humanizeViemError(err)
          setStates((prev) => ({
            ...prev,
            [key]: { kind: 'failed', error: msg, hash },
          }))
          failedCount += 1
        }
      }

      // Final summary toast. We use `info` rather than `success` because
      // mixed results are common and `success` would over-claim.
      const total = selectedItems.length
      const parts: string[] = []
      parts.push(`${confirmedCount} confirmed`)
      if (failedCount > 0) parts.push(`${failedCount} failed`)
      if (skippedCount > 0) parts.push(`${skippedCount} skipped`)
      const summary = `Batch send complete: ${parts.join(', ')} (of ${total})`
      if (failedCount === 0 && skippedCount === 0) {
        toast.success(summary)
      } else if (confirmedCount === 0) {
        toast.error(summary)
      } else {
        toast.info(summary)
      }
    })()
    // We deliberately want this effect to fire exactly once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ------------------------------------------------------------------
  // Stop affordance
  // ------------------------------------------------------------------
  const handleStop = (): void => {
    if (stopRequestedRef.current) return
    stopRequestedRef.current = true
    setStopRequested(true)
  }

  // ------------------------------------------------------------------
  // Derived progress + terminality
  // ------------------------------------------------------------------
  const stateValues = React.useMemo(
    () => selectedItems.map((it) => states[it.walletAddress.toLowerCase()]),
    [selectedItems, states],
  )

  const confirmedCount = stateValues.filter(
    (s) => s?.kind === 'confirmed',
  ).length
  const failedCount = stateValues.filter((s) => s?.kind === 'failed').length
  const skippedCount = stateValues.filter((s) => s?.kind === 'skipped').length
  const isTerminal = stateValues.every(
    (s) =>
      s?.kind === 'confirmed' ||
      s?.kind === 'failed' ||
      s?.kind === 'skipped',
  )
  const inFlight = !isTerminal

  // Notify the parent dialog so it can gate Escape / outside-click.
  // Latched in a ref so the effect's dependency array stays minimal.
  const onInFlightChangeRef = React.useRef(onInFlightChange)
  React.useEffect(() => {
    onInFlightChangeRef.current = onInFlightChange
  }, [onInFlightChange])
  React.useEffect(() => {
    onInFlightChangeRef.current?.(inFlight)
  }, [inFlight])

  return (
    <div className="flex flex-col gap-3">
      {/* Header summary + progress */}
      <div className="rounded-md border bg-card/40 p-3 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <p className="text-sm font-medium truncate">
              Sending {token.symbol} → {shortAddress(draft.destination, 8, 6)}
            </p>
            <p className="text-xs text-muted-foreground">
              Confirmed {confirmedCount} / {selectedItems.length}
              {failedCount > 0 ? ` • ${failedCount} failed` : ''}
              {skippedCount > 0 ? ` • ${skippedCount} skipped` : ''}
            </p>
          </div>
        </div>
        <ProgressBar
          confirmed={confirmedCount}
          failed={failedCount}
          total={selectedItems.length}
        />
      </div>

      {/* Per-wallet rows */}
      <ScrollArea className="max-h-72 rounded-md border">
        <ul className="divide-y divide-border/50">
          {selectedItems.map((it) => {
            const key = it.walletAddress.toLowerCase()
            const state = states[key] ?? { kind: 'queued' as const }
            return (
              <li key={key} className="flex items-start gap-3 p-3">
                <StatusIcon kind={state.kind} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className="font-mono opacity-90"
                      data-testid={`batch-status-row-${key}`}
                    >
                      {shortAddress(it.walletAddress, 10, 6)}
                    </span>
                    <Separator orientation="vertical" className="h-3" />
                    <span className="uppercase tracking-wide text-muted-foreground">
                      {statusLabel(state)}
                    </span>
                  </div>
                  {(state.kind === 'pending' ||
                    state.kind === 'confirmed' ||
                    (state.kind === 'failed' && state.hash !== undefined)) && (
                    <HashRow
                      hash={
                        state.kind === 'failed'
                          ? (state.hash as Hex)
                          : state.hash
                      }
                      href={
                        state.kind === 'failed'
                          ? explorerHref(state.hash as Hex)
                          : explorerHref(state.hash)
                      }
                    />
                  )}
                  {state.kind === 'failed' && (
                    <p
                      className={cn(
                        'text-[11px] text-destructive break-words',
                      )}
                    >
                      {state.error}
                    </p>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </ScrollArea>

      {/* Actions */}
      <div className="flex justify-between gap-2">
        {inFlight ? (
          <Button
            variant="outline"
            onClick={handleStop}
            disabled={stopRequested}
            aria-label="Stop after current transaction"
          >
            <RotateCcw aria-hidden="true" />
            {stopRequested ? 'Stopping…' : 'Stop after current'}
          </Button>
        ) : (
          <span />
        )}
        <Button
          variant={confirmedCount > 0 ? 'default' : 'outline'}
          onClick={onDone}
          disabled={inFlight}
        >
          Close
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function statusLabel(state: PerWalletState): string {
  switch (state.kind) {
    case 'queued':
      return 'Queued'
    case 'signing':
      return 'Signing…'
    case 'pending':
      return 'Waiting for receipt…'
    case 'confirmed':
      return 'Confirmed'
    case 'failed':
      return 'Failed'
    case 'skipped':
      return 'Skipped'
  }
}

function StatusIcon({
  kind,
}: {
  kind: PerWalletState['kind']
}): React.ReactElement {
  if (kind === 'confirmed') {
    return (
      <Check
        className="h-4 w-4 mt-0.5 text-emerald-500"
        aria-hidden="true"
      />
    )
  }
  if (kind === 'failed') {
    return (
      <X
        className="h-4 w-4 mt-0.5 text-destructive"
        aria-hidden="true"
      />
    )
  }
  if (kind === 'skipped') {
    return (
      <AlertTriangle
        className="h-4 w-4 mt-0.5 text-muted-foreground"
        aria-hidden="true"
      />
    )
  }
  if (kind === 'queued') {
    return (
      <span
        className="mt-1.5 inline-block h-2 w-2 rounded-full bg-muted-foreground/40"
        aria-hidden="true"
      />
    )
  }
  return (
    <Loader2
      className="h-4 w-4 mt-0.5 animate-spin"
      aria-hidden="true"
    />
  )
}

function HashRow({
  hash,
  href,
}: {
  hash: Hex
  href: string
}): React.ReactElement {
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="font-mono opacity-80" data-testid="batch-tx-hash">
        {shortAddress(hash, 10, 6)}
      </span>
      {href !== '' && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
        >
          Explorer
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      )}
    </div>
  )
}

/**
 * Simple two-bucket progress bar: confirmed (emerald) + failed (destructive)
 * stack from the left, the rest fades out as queued. We deliberately keep
 * skipped invisible on the bar — they're not progress, they're omissions.
 */
function ProgressBar({
  confirmed,
  failed,
  total,
}: {
  confirmed: number
  failed: number
  total: number
}): React.ReactElement {
  if (total === 0) {
    return (
      <div className="h-1.5 w-full rounded-full bg-muted/60" aria-hidden="true" />
    )
  }
  const confirmedPct = (confirmed / total) * 100
  const failedPct = (failed / total) * 100
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted/60"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={confirmed + failed}
    >
      <div className="flex h-full w-full">
        <div
          className="bg-emerald-500 transition-[width]"
          style={{ width: `${confirmedPct}%` }}
        />
        <div
          className="bg-destructive transition-[width]"
          style={{ width: `${failedPct}%` }}
        />
      </div>
    </div>
  )
}
