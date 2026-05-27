import * as React from 'react'
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react'
import pLimit from 'p-limit'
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
import { clampConcurrency } from '@/components/batch/BatchSendPreview'

import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'

/**
 * Per-wallet broadcast state. With user-chosen concurrency multiple rows
 * can sit in `signing` / `pending` at the same moment; past states stick
 * around for the user to scan after the fact.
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
   * loop re-clamps defensively before constructing the p-limit instance
   * (defends against direct programmatic mounts that bypass the input).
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
 * Step 3 of the batch flow: parallel-throttled broadcast + receipt-wait,
 * with a Stop affordance and a final summary toast.
 *
 * Concurrency model:
 *   - The preview step hands us `concurrentTasks` (default 1, range 1-10).
 *     We construct a fresh `p-limit(N)` per mount and submit ONE task per
 *     wallet to it. p-limit then keeps at most N tasks running at once;
 *     the rest queue inside p-limit's internal FIFO.
 *   - Each wallet's task is the same flow as before:
 *       signing → pending → waitForReceipt → confirmed | failed.
 *   - Per-row state is keyed by lowercase wallet address, so concurrent
 *     `setStates` updates for different rows never race: each call is a
 *     functional update that touches a single key in the record.
 *
 * Stop semantics:
 *   - `stopRequestedRef.current = true` is the kill-switch. When a queued
 *     task is finally unwrapped by p-limit it inspects the ref FIRST and
 *     marks itself `'skipped'` without doing any network work.
 *   - Tasks that have already entered `runOneWallet` are NOT cancelled —
 *     viem has no clean abort path for an in-flight signing/broadcast,
 *     and abandoning a hash mid-wait would leave the user with an unknown
 *     on-chain state. They complete naturally and report their result.
 *
 * Why we DON'T abort on a single failure:
 *   Each wallet is independent. If wallet 3 of 8 has a revert, wallets
 *   4-8 might still succeed (e.g. different ERC-20 allowance state). We
 *   record the failure, console.error the raw err, and let the rest run.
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
  concurrentTasks,
  onDone,
  onInFlightChange,
}: BatchSendStatusProps): React.ReactElement {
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

    // Per-row outcome — accumulated as each task in the parallel map
    // resolves, then summarised in the final toast. Counters are plain
    // numbers (no atomicity concern: each task only ever increments one).
    const counters = {
      confirmed: 0,
      failed: 0,
      skipped: 0,
    }

    /**
     * Run the full per-wallet flow for a single execution item. Each call
     * touches only `states[key]` — different wallets never collide because
     * the functional update closes over a distinct `key`.
     *
     * On entry checks `stopRequestedRef.current` so queued p-limit tasks
     * that haven't started yet skip without doing any RPC work.
     */
    const runOneWallet = async (item: BatchExecutionItem): Promise<void> => {
      const key = item.walletAddress.toLowerCase()
      if (stopRequestedRef.current) {
        setStates((prev) => ({ ...prev, [key]: { kind: 'skipped' } }))
        counters.skipped += 1
        return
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
        counters.failed += 1
        return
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
          counters.confirmed += 1
          // Refresh this wallet's balances in the background. Called per
          // confirmed wallet — with parallel completion several may fire
          // in rapid succession, which is fine: retryWallet is idempotent.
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
          counters.failed += 1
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
        counters.failed += 1
      }
    }

    void (async () => {
      // Re-clamp here as a defence in depth. The preview already clamps,
      // but a direct programmatic mount (or a future caller bypassing the
      // input) could still pass a NaN / out-of-range value.
      const limitSize = clampConcurrency(concurrentTasks ?? 1)
      const limit = pLimit(limitSize)

      // Drive a single map → Promise.all so EVERY task is submitted to
      // p-limit immediately. p-limit itself enforces the parallelism cap;
      // we don't have to gate the submission loop ourselves.
      await Promise.all(
        selectedItems.map((item) => limit(() => runOneWallet(item))),
      )

      // Final summary toast. We use `info` rather than `success` because
      // mixed results are common and `success` would over-claim.
      const total = selectedItems.length
      const parts: string[] = []
      parts.push(`${counters.confirmed} confirmed`)
      if (counters.failed > 0) parts.push(`${counters.failed} failed`)
      if (counters.skipped > 0) parts.push(`${counters.skipped} skipped`)
      const summary = `Batch send complete: ${parts.join(', ')} (of ${total})`
      if (counters.failed === 0 && counters.skipped === 0) {
        toast.success(summary)
      } else if (counters.confirmed === 0) {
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
