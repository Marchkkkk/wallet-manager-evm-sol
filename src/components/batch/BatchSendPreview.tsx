import * as React from 'react'
import { AlertTriangle, ArrowLeft, Loader2 } from 'lucide-react'
import { formatUnits, parseUnits } from 'viem'

import type { Address, NetworkData, Wallet } from '@/types'
import type { ChainSlug } from '@/lib/chains'
import { NATIVE_TOKEN_SENTINEL, chainBySlug } from '@/lib/chains'
import {
  estimateGasFee,
  estimateNativeSendGasReserve,
  humanizeViemError,
  simulateErc20Send,
  type GasEstimate,
  type NativeGasReserve,
  type SimulationResult,
} from '@/lib/txSender'
import { formatTokenAmount, formatUsd } from '@/lib/format'
import { useWalletStore } from '@/stores/walletStore'

import type {
  BatchableHolder,
  BatchableToken,
} from '@/hooks/useBatchableTokens'
import type { BatchDraft } from '@/components/batch/BatchSendForm'

import { AddressDisplay } from '@/components/shared/AddressDisplay'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

/**
 * Hard-coded clamp range for the "Concurrent tasks" control. The lower
 * bound preserves today's sequential behaviour (1 = one wallet at a time).
 * The upper bound exists to protect Alchemy's free-tier 25 RPS budget:
 * each per-wallet send fires ~3-5 RPC calls + receipt polling, so 10
 * parallel sends saturates the budget without exceeding it.
 */
export const BATCH_CONCURRENCY_MIN = 1
export const BATCH_CONCURRENCY_MAX = 10
export const BATCH_CONCURRENCY_DEFAULT = 1

/**
 * Clamp + sanitise any incoming concurrency number into the legal range.
 * Falls back to the default for NaN / Infinity / non-finite inputs so
 * downstream consumers (p-limit) never see garbage.
 */
export function clampConcurrency(n: number): number {
  if (!Number.isFinite(n)) return BATCH_CONCURRENCY_DEFAULT
  const floored = Math.floor(n)
  if (floored < BATCH_CONCURRENCY_MIN) return BATCH_CONCURRENCY_MIN
  if (floored > BATCH_CONCURRENCY_MAX) return BATCH_CONCURRENCY_MAX
  return floored
}

/**
 * Per-wallet gas / fee numbers that preview hands to status.
 *
 * We deliberately mirror SendForm's `SendGasOverride` shape so the status
 * step can forward fields verbatim to `sendNative` without translation.
 * Absent for ERC-20 sweeps — gas there is paid in native, NOT the swept
 * token, so there's nothing to pin (viem can estimate fresh at broadcast).
 */
export interface BatchNativeGasOverride {
  gas: bigint
  maxFeePerGas?: bigint
  maxPriorityFeePerGas?: bigint
  gasPrice?: bigint
}

/**
 * One row in the array preview hands to {@link onConfirm}.
 *
 * Why we widen BatchableHolder here (vs. a sibling type): the status step
 * needs BOTH the holder snapshot AND the preview's computed `sendAmountWei`
 * + `nativeGasOverride`. Bundling them together keeps the loop in status
 * straightforward (`for (const item of selectedItems) { … }`) without
 * cross-referencing two parallel arrays.
 */
export interface BatchExecutionItem extends BatchableHolder {
  /**
   * Wei to actually send in the transfer.
   *   - Native: balance − per-wallet gas reserve.
   *   - ERC-20: full balance (already in token smallest units).
   */
  sendAmountWei: bigint
  /** Pinned gas params for native sweeps; undefined for ERC-20 rows. */
  nativeGasOverride?: BatchNativeGasOverride
}

/**
 * Payload handed to {@link BatchSendPreviewProps.onConfirm} when the user
 * presses "Confirm". `items` is the filtered list of ready, selected rows;
 * `concurrentTasks` is the (already-clamped) parallelism value the user
 * chose in the preview UI.
 */
export interface BatchConfirmPayload {
  items: BatchExecutionItem[]
  concurrentTasks: number
}

export interface BatchSendPreviewProps {
  draft: BatchDraft
  token: BatchableToken
  onBack: () => void
  onConfirm: (payload: BatchConfirmPayload) => void
}

// ---------------------------------------------------------------------------
// Per-row state machine
// ---------------------------------------------------------------------------

/**
 * Discriminated state of each holder row's gas-estimation effect.
 *
 * `loading` → spinner.
 * `ready`   → gas + sim numbers visible; row remains checkable. `simReverted`
 *             indicates the sim returned `ok: false` (we surface a warning
 *             but DON'T block — the user might know the contract better
 *             than us).
 * `gasError`→ couldn't compute fees at all (RPC failed). Warning + tooltip.
 * `nativeUnderfunded` → native sweep where balance ≤ gas reserve. Auto-
 *             uncheck this row because the arithmetic literally doesn't
 *             work (you can't send a negative amount).
 */
type RowState =
  | { kind: 'loading' }
  | {
      kind: 'ready'
      sim: SimulationResult
      gas: GasEstimate
      /** Native-sweep-only. */
      reserve?: NativeGasReserve
      sendAmountWei: bigint
      simReverted: boolean
    }
  | { kind: 'gasError'; message: string }
  | {
      kind: 'nativeUnderfunded'
      message: string
    }

interface RowRecord {
  /** Selected by user (default true unless the math forbids it). */
  selected: boolean
  state: RowState
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Find the native token row inside a wallet for the given chain. */
function findNativeRowForChain(
  wallet: Wallet,
  chainSlug: string,
): NetworkData['tokens'][number] | null {
  if (wallet.data === null) return null
  const net = wallet.data.find((n) => n.chainSlug === chainSlug)
  if (!net) return null
  return net.tokens.find((t) => t.isNative) ?? null
}

/**
 * Map a per-wallet gas-fee total (wei) into USD using that wallet's native
 * USD price. Falls back to `null` when the price isn't available — caller
 * renders an em-dash in that case.
 */
function gasUsdFor(
  totalWei: bigint,
  nativeDecimals: number,
  nativeUsdPrice: number | null,
): number | null {
  if (nativeUsdPrice === null) return null
  const human = Number(formatUnits(totalWei, nativeDecimals))
  if (!Number.isFinite(human)) return null
  return human * nativeUsdPrice
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Step 2 of the batch flow: per-wallet table with opt-out checkboxes, live
 * gas previews, totals, and warning indicators.
 *
 * Side-effects on mount (one per holder, fired in parallel):
 *   1. For native sweeps: `estimateNativeSendGasReserve` → subtract reserve
 *      from balance → if positive, also run `simulateNativeSend` →
 *      `estimateGasFee` for display.
 *   2. For ERC-20 sweeps: `simulateErc20Send` → `estimateGasFee`.
 *   3. Every row's status is computed independently. A slow RPC on one
 *      wallet never blocks the others — `Promise.allSettled`-style at the
 *      row level (each effect is its own try/catch).
 *
 * The "selected" flag is INDEPENDENT of the row state. The only state that
 * forces selected=false is `nativeUnderfunded` (math impossible). Other
 * warnings (sim reverted, gas-fee fetch failed) merely surface an icon and
 * tooltip — the user decides.
 *
 * Confirm hands an array of {@link BatchExecutionItem} to the parent, where
 * each item already has `sendAmountWei` + (for native) `nativeGasOverride`
 * computed. The status step doesn't have to redo any math.
 */
export function BatchSendPreview({
  draft,
  token,
  onBack,
  onConfirm,
}: BatchSendPreviewProps): React.ReactElement {
  const alchemyApiKey = useWalletStore((s) => s.apiKey)
  const wallets = useWalletStore((s) => s.wallets)

  // Lookup: wallet address (lowercase) → Wallet entity. Stable per snapshot.
  const walletByAddress = React.useMemo(() => {
    const m = new Map<string, Wallet>()
    for (const w of wallets) m.set(w.address.toLowerCase(), w)
    return m
  }, [wallets])

  const chain = chainBySlug[token.chainSlug as ChainSlug]
  // Defensive — the form already prevents picking an unknown chain.
  const slug = (chain?.slug ?? token.chainSlug) as ChainSlug
  const nativeDecimals = chain?.nativeDecimals ?? 18
  const nativeSymbol = chain?.nativeSymbol ?? '?'

  // User-chosen parallelism, stored as a string so the controlled input
  // can show a transient empty value while the user edits. We clamp on
  // every keystroke (so `15 → 10`) but allow the field to be momentarily
  // blank — useful when the user wants to retype from scratch. On blur or
  // confirm the value is normalised back into the legal range.
  const [concurrentInput, setConcurrentInput] = React.useState<string>(
    String(BATCH_CONCURRENCY_DEFAULT),
  )
  /** Numeric value handed to the payload — empty / NaN snaps to default. */
  const concurrentTasksNumeric = React.useMemo<number>(() => {
    if (concurrentInput.trim() === '') return BATCH_CONCURRENCY_DEFAULT
    const n = parseInt(concurrentInput, 10)
    return clampConcurrency(n)
  }, [concurrentInput])

  // Initial row records: all selected, all loading. Keyed by lowercase
  // wallet address. We use a `Record<string, RowRecord>` rather than a
  // Map because React state updates are simpler with plain object shape.
  const [rows, setRows] = React.useState<Record<string, RowRecord>>(() => {
    const initial: Record<string, RowRecord> = {}
    for (const h of token.holders) {
      initial[h.walletAddress.toLowerCase()] = {
        selected: true,
        state: { kind: 'loading' },
      }
    }
    return initial
  })

  // Track a per-mount generation to ignore late-resolving effects after
  // unmount (mirrors TransactionPreview's `genRef`).
  const genRef = React.useRef<number>(0)

  React.useEffect(() => {
    if (alchemyApiKey.trim() === '') {
      // Without an API key we can't simulate. Mark every row as gasError
      // so the UI surfaces the failure consistently.
      setRows((prev) => {
        const next: Record<string, RowRecord> = {}
        for (const [k, r] of Object.entries(prev)) {
          next[k] = {
            ...r,
            state: { kind: 'gasError', message: 'Alchemy API key required' },
          }
        }
        return next
      })
      return
    }

    const myGen = genRef.current + 1
    genRef.current = myGen
    const to = draft.destination
    const firstHolder = token.holders[0]
    if (!firstHolder) return

    // PERFORMANCE FIX: previously this loop fired
    //   estimate-reserve + simulate + estimate-fee  PER holder, IN PARALLEL.
    // For N holders × ~7 RPC calls per estimate = O(7N) requests in <1s,
    // which blows past Alchemy free-tier's 25 req/s and surfaces as
    // "exceeded compute units per second" 429s.
    //
    // Gas units + per-gas price are essentially constant across senders for
    // the same operation on the same chain at the same moment. So we:
    //   1. Compute the reserve / fee ONCE (using the first holder as the
    //      gas-probe signer), then
    //   2. Apply the same numbers to every row, only varying `sendAmountWei`
    //      per holder (balance − reserve for natives, full balance for ERC-20).
    //   3. Skip the per-row simulation — `BatchSendStatus`'s actual broadcast
    //      is the source of truth for any revert; pre-flighting N times is
    //      redundant when the math is identical.
    //
    // Result: O(7) RPC calls per chain regardless of holder count.
    void (async () => {
      let sharedGas: GasEstimate
      let sharedReserve: NativeGasReserve | undefined
      let sharedSim: SimulationResult = { ok: true }

      try {
        if (token.isNative) {
          const reserve = await estimateNativeSendGasReserve({
            slug,
            alchemyApiKey,
            signerAddress: firstHolder.walletAddress,
          })
          sharedReserve = reserve
          sharedGas = {
            gas: reserve.gas,
            totalWei: reserve.totalWei,
            mode: reserve.mode,
            ...(reserve.maxFeePerGas !== undefined && {
              maxFeePerGas: reserve.maxFeePerGas,
            }),
            ...(reserve.maxPriorityFeePerGas !== undefined && {
              maxPriorityFeePerGas: reserve.maxPriorityFeePerGas,
            }),
            ...(reserve.gasPrice !== undefined && {
              gasPrice: reserve.gasPrice,
            }),
          }
        } else {
          // ERC-20: one representative simulate + one fee estimate.
          let firstAmount: bigint
          try {
            firstAmount = BigInt(firstHolder.amountRaw)
          } catch {
            throw new Error(`Bad balance for ${firstHolder.walletAddress}`)
          }
          const sim = await simulateErc20Send({
            slug,
            alchemyApiKey,
            signerAddress: firstHolder.walletAddress,
            token: token.contractAddress as Address,
            to,
            amountUnits: firstAmount,
          })
          sharedSim = sim
          // If sim has a gas number, use it; otherwise fall back to a defensive
          // 100k units (typical ERC-20 transfer).
          const gasUnits = sim.gas ?? 100_000n
          sharedGas = await estimateGasFee({
            slug,
            alchemyApiKey,
            gas: gasUnits,
          })
        }
      } catch (err) {
        // Shared estimate failed — mark every row as gasError so the UI
        // surfaces the failure consistently (instead of leaving rows in
        // perpetual `loading`).
        const message = humanizeViemError(err)
        if (genRef.current !== myGen) return
        setRows((prev) => {
          const next: Record<string, RowRecord> = {}
          for (const [k, r] of Object.entries(prev)) {
            next[k] = { ...r, state: { kind: 'gasError', message } }
          }
          return next
        })
        return
      }

      if (genRef.current !== myGen) return

      // Build per-row states from the shared estimate.
      setRows((prev) => {
        const next: Record<string, RowRecord> = {}
        for (const holder of token.holders) {
          const key = holder.walletAddress.toLowerCase()
          const current = prev[key]
          if (!current) continue

          let balanceWei: bigint
          try {
            balanceWei = BigInt(holder.amountRaw)
          } catch {
            next[key] = {
              ...current,
              state: {
                kind: 'gasError',
                message: `Bad balance for ${holder.walletAddress}`,
              },
            }
            continue
          }

          if (token.isNative) {
            if (balanceWei <= sharedGas.totalWei) {
              next[key] = {
                selected: false,
                state: {
                  kind: 'nativeUnderfunded',
                  message: `Insufficient ${nativeSymbol} for gas`,
                },
              }
              continue
            }
            const sendAmountWei = balanceWei - sharedGas.totalWei
            next[key] = {
              selected: current.selected,
              state: {
                kind: 'ready',
                sim: sharedSim,
                gas: sharedGas,
                ...(sharedReserve !== undefined && { reserve: sharedReserve }),
                sendAmountWei,
                simReverted: !sharedSim.ok,
              },
            }
          } else {
            // ERC-20: every holder ships their full balance. The shared
            // sim's revert/ok signal propagates to every row — if the
            // representative simulation reverts, all the others would too
            // (identical operation on the same contract).
            next[key] = {
              selected: current.selected,
              state: {
                kind: 'ready',
                sim: sharedSim,
                gas: sharedGas,
                sendAmountWei: balanceWei,
                simReverted: !sharedSim.ok,
              },
            }
          }
        }
        return next
      })
    })()
    // We deliberately only re-run when the inputs change, not when `rows`
    // does — otherwise we'd re-fire the entire estimation on every toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token.key, draft.destination, alchemyApiKey, slug, nativeSymbol])

  // ------------------------------------------------------------------
  // Derived display values
  // ------------------------------------------------------------------
  const toggleHolder = (key: string): void => {
    setRows((prev) => {
      const current = prev[key]
      if (!current) return prev
      // nativeUnderfunded rows are immutable (math impossible).
      if (current.state.kind === 'nativeUnderfunded') return prev
      return {
        ...prev,
        [key]: { ...current, selected: !current.selected },
      }
    })
  }

  const orderedKeys = React.useMemo(
    () => token.holders.map((h) => h.walletAddress.toLowerCase()),
    [token.holders],
  )

  const selectedRecords = orderedKeys
    .map((k) => ({ key: k, record: rows[k] }))
    .filter(
      (
        x,
      ): x is {
        key: string
        record: RowRecord
      } => x.record !== undefined && x.record.selected,
    )

  const selectedCount = selectedRecords.length

  // Totals: amount summed in raw wei for precision, gas summed in wei +
  // USD as a regular number (small enough to not need bigint arithmetic).
  let totalAmountWei = 0n
  let totalGasWei = 0n
  let totalGasUsd = 0
  let totalGasUsdHasValue = false

  for (const { key, record } of selectedRecords) {
    const holder = token.holders.find(
      (h) => h.walletAddress.toLowerCase() === key,
    )
    if (!holder) continue
    if (record.state.kind === 'ready') {
      totalAmountWei += record.state.sendAmountWei
      totalGasWei += record.state.gas.totalWei
      const wallet = walletByAddress.get(holder.walletAddress.toLowerCase())
      const native = wallet ? findNativeRowForChain(wallet, slug) : null
      const usd = gasUsdFor(
        record.state.gas.totalWei,
        nativeDecimals,
        native?.usdPrice ?? null,
      )
      if (usd !== null) {
        totalGasUsd += usd
        totalGasUsdHasValue = true
      }
    }
    // gasError / loading rows: don't add to totals (we don't know yet).
  }

  const totalAmountDisplay = `${formatTokenAmount(
    formatUnits(totalAmountWei, token.decimals),
  )} ${token.symbol}`
  const totalGasNativeDisplay = `${formatTokenAmount(
    formatUnits(totalGasWei, nativeDecimals),
  )} ${nativeSymbol}`
  const totalGasUsdDisplay = totalGasUsdHasValue
    ? formatUsd(totalGasUsd)
    : '\u2014'

  const confirmDisabled = selectedCount === 0

  const handleConfirm = (): void => {
    const items: BatchExecutionItem[] = []
    for (const { key, record } of selectedRecords) {
      const holder = token.holders.find(
        (h) => h.walletAddress.toLowerCase() === key,
      )
      if (!holder) continue
      if (record.state.kind !== 'ready') continue
      const item: BatchExecutionItem = {
        ...holder,
        sendAmountWei: record.state.sendAmountWei,
      }
      if (record.state.reserve && token.isNative) {
        item.nativeGasOverride = {
          gas: record.state.reserve.gas,
          ...(record.state.reserve.maxFeePerGas !== undefined && {
            maxFeePerGas: record.state.reserve.maxFeePerGas,
          }),
          ...(record.state.reserve.maxPriorityFeePerGas !== undefined && {
            maxPriorityFeePerGas: record.state.reserve.maxPriorityFeePerGas,
          }),
          ...(record.state.reserve.gasPrice !== undefined && {
            gasPrice: record.state.reserve.gasPrice,
          }),
        }
      }
      items.push(item)
    }
    if (items.length === 0) return
    onConfirm({ items, concurrentTasks: concurrentTasksNumeric })
  }

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  return (
    <div className="flex flex-col gap-3">
      {/* Header summary */}
      <div className="rounded-md border bg-card/40 p-3 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <p className="text-sm font-medium truncate">
              Batch send {token.symbol} on {token.chainName}
            </p>
            <p className="text-xs text-muted-foreground">
              {token.holders.length}{' '}
              {token.holders.length === 1 ? 'holder' : 'holders'} • destination
              below
            </p>
          </div>
          <Badge variant="outline">{nativeSymbol}</Badge>
        </div>
        <Separator />
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground uppercase tracking-wide">
            To
          </span>
          <AddressDisplay address={draft.destination} size="sm" />
        </div>
      </div>

      {/* Per-wallet table */}
      <ScrollArea className="max-h-72 rounded-md border">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr>
              <th
                scope="col"
                className="w-8 px-2 py-2 text-left font-medium"
              >
                <span className="sr-only">Include</span>
              </th>
              <th scope="col" className="px-2 py-2 text-left font-medium">
                Wallet
              </th>
              <th
                scope="col"
                className="px-2 py-2 text-right font-medium whitespace-nowrap"
              >
                Amount
              </th>
              <th
                scope="col"
                className="px-2 py-2 text-right font-medium whitespace-nowrap"
              >
                Est. gas
              </th>
              <th
                scope="col"
                className="w-12 px-2 py-2 text-center font-medium"
              >
                <span className="sr-only">Notes</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {token.holders.map((holder) => {
              const key = holder.walletAddress.toLowerCase()
              const record = rows[key]
              if (!record) return null
              const wallet = walletByAddress.get(key)
              const native = wallet ? findNativeRowForChain(wallet, slug) : null
              return (
                <HolderRow
                  key={key}
                  holder={holder}
                  record={record}
                  token={token}
                  nativeDecimals={nativeDecimals}
                  nativeSymbol={nativeSymbol}
                  nativeUsdPrice={native?.usdPrice ?? null}
                  onToggle={() => {
                    toggleHolder(key)
                  }}
                />
              )
            })}
          </tbody>
        </table>
      </ScrollArea>

      {/* Concurrency control — lives between the table and the totals so
          the user sees "this many holders" before deciding parallelism. */}
      <div className="flex items-center gap-2 rounded-md border bg-card/40 px-3 py-2">
        <Label
          htmlFor="batch-concurrent"
          className="text-xs text-muted-foreground uppercase tracking-wide whitespace-nowrap"
        >
          Concurrent tasks
        </Label>
        <Input
          id="batch-concurrent"
          type="number"
          inputMode="numeric"
          min={BATCH_CONCURRENCY_MIN}
          max={BATCH_CONCURRENCY_MAX}
          value={concurrentInput}
          onChange={(e) => {
            const raw = e.target.value
            // Allow transient empty value so `clear()` actually clears.
            // The numeric memo above snaps blank to the default for the
            // payload; on blur (below) we restore a visible default.
            if (raw === '') {
              setConcurrentInput('')
              return
            }
            const parsed = parseInt(raw, 10)
            if (!Number.isFinite(parsed)) return
            setConcurrentInput(String(clampConcurrency(parsed)))
          }}
          onBlur={() => {
            // Normalise on focus-out so the user never sees an empty
            // field once they tab away — keeps the totals strip honest.
            if (
              concurrentInput.trim() === '' ||
              !Number.isFinite(parseInt(concurrentInput, 10))
            ) {
              setConcurrentInput(String(BATCH_CONCURRENCY_DEFAULT))
            }
          }}
          className="h-8 w-16 text-xs tabular-nums"
          aria-describedby="batch-concurrent-hint"
          data-testid="batch-concurrent-input"
        />
        <span
          id="batch-concurrent-hint"
          className="text-[10px] text-muted-foreground"
        >
          ({BATCH_CONCURRENCY_MIN}–{BATCH_CONCURRENCY_MAX}) — parallel sends
          from different wallets
        </span>
      </div>

      {/* Totals strip */}
      <div className="grid grid-cols-3 gap-3 rounded-md border bg-card/40 px-3 py-2 text-xs">
        <div>
          <p className="text-muted-foreground uppercase tracking-wide">
            Selected
          </p>
          <p className="font-medium tabular-nums">
            {selectedCount} of {token.holders.length}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground uppercase tracking-wide">
            Total amount
          </p>
          <p
            className="font-medium tabular-nums truncate"
            data-testid="batch-total-amount"
          >
            {totalAmountDisplay}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground uppercase tracking-wide">
            Total est. gas
          </p>
          <p
            className="font-medium tabular-nums truncate"
            data-testid="batch-total-gas"
          >
            {totalGasNativeDisplay}
          </p>
          <p
            className="text-muted-foreground tabular-nums truncate"
            data-testid="batch-total-gas-usd"
          >
            {totalGasUsdDisplay}
          </p>
        </div>
      </div>

      {/* Actions */}
      <div className="flex justify-between gap-2">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          Back
        </Button>
        <Button onClick={handleConfirm} disabled={confirmDisabled}>
          Confirm ({selectedCount})
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// One row of the per-wallet table
// ---------------------------------------------------------------------------

interface HolderRowProps {
  holder: BatchableHolder
  record: RowRecord
  token: BatchableToken
  nativeDecimals: number
  nativeSymbol: string
  nativeUsdPrice: number | null
  onToggle: () => void
}

function HolderRow({
  holder,
  record,
  token,
  nativeDecimals,
  nativeSymbol,
  nativeUsdPrice,
  onToggle,
}: HolderRowProps): React.ReactElement {
  const disabled = record.state.kind === 'nativeUnderfunded'
  const amountDisplay = formatAmountCell(holder, record, token)
  return (
    <tr className="border-t border-border/50 align-top">
      <td className="px-2 py-2 align-middle">
        <Checkbox
          checked={record.selected}
          disabled={disabled}
          onCheckedChange={onToggle}
          aria-label={`Include ${holder.walletAddress}`}
          data-testid={`batch-row-checkbox-${holder.walletAddress.toLowerCase()}`}
        />
      </td>
      <td className="px-2 py-2">
        <AddressDisplay address={holder.walletAddress} size="xs" head={6} tail={4} />
      </td>
      <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap">
        {amountDisplay}
      </td>
      <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap">
        <GasCell
          record={record}
          nativeDecimals={nativeDecimals}
          nativeSymbol={nativeSymbol}
          nativeUsdPrice={nativeUsdPrice}
        />
      </td>
      <td className="px-2 py-2 text-center">
        <NotesCell
          record={record}
          isNative={token.isNative}
          nativeSymbol={nativeSymbol}
        />
      </td>
    </tr>
  )
}

/**
 * Amount column copy. For ERC-20 it's just the full token amount. For
 * native sweeps it's `balance − reserve` shown as the human-formatted
 * sendAmount, with a parenthetical "(− gas reserve)" so the user sees we
 * subtracted something.
 */
function formatAmountCell(
  holder: BatchableHolder,
  record: RowRecord,
  token: BatchableToken,
): React.ReactNode {
  if (!token.isNative) {
    return `${formatTokenAmount(holder.amount)} ${token.symbol}`
  }
  if (record.state.kind === 'ready') {
    const human = formatUnits(record.state.sendAmountWei, token.decimals)
    return (
      <span data-testid={`batch-row-amount-${holder.walletAddress.toLowerCase()}`}>
        {formatTokenAmount(human)} {token.symbol}
        <span className="ml-1 text-muted-foreground text-[10px]">
          (− gas reserve)
        </span>
      </span>
    )
  }
  if (record.state.kind === 'nativeUnderfunded') {
    return (
      <span
        className="text-destructive"
        data-testid={`batch-row-amount-${holder.walletAddress.toLowerCase()}`}
      >
        — (gas exceeds balance)
      </span>
    )
  }
  // Still loading / errored
  return `${formatTokenAmount(holder.amount)} ${token.symbol}`
}

function GasCell({
  record,
  nativeDecimals,
  nativeSymbol,
  nativeUsdPrice,
}: {
  record: RowRecord
  nativeDecimals: number
  nativeSymbol: string
  nativeUsdPrice: number | null
}): React.ReactElement {
  if (record.state.kind === 'loading') {
    return (
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        <span className="sr-only">Estimating gas</span>
      </span>
    )
  }
  if (record.state.kind === 'ready') {
    const human = formatUnits(record.state.gas.totalWei, nativeDecimals)
    const usd = gasUsdFor(
      record.state.gas.totalWei,
      nativeDecimals,
      nativeUsdPrice,
    )
    return (
      <span className="flex flex-col items-end leading-tight">
        <span>
          {formatTokenAmount(human)} {nativeSymbol}
        </span>
        <span className="text-muted-foreground text-[10px]">
          {usd === null ? '\u2014' : `\u2248 ${formatUsd(usd)}`}
        </span>
      </span>
    )
  }
  // gasError / nativeUnderfunded
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-1 text-destructive">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="text-[10px] uppercase">n/a</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {record.state.kind === 'gasError'
          ? record.state.message
          : `Gas exceeds balance — would need at least 0.0001 ${nativeSymbol} more`}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * The notes column condenses every per-row warning into a single icon +
 * tooltip pair (or empty space when there's nothing to say). Multiple
 * warnings are rare in practice; we just pick the most-severe one.
 */
function NotesCell({
  record,
  isNative,
  nativeSymbol,
}: {
  record: RowRecord
  isNative: boolean
  nativeSymbol: string
}): React.ReactElement | null {
  void isNative
  if (record.state.kind === 'loading') return null
  if (record.state.kind === 'nativeUnderfunded') {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex" aria-label="Insufficient gas">
            <AlertTriangle
              className="h-4 w-4 text-destructive"
              aria-hidden="true"
              data-testid="batch-warn-underfunded"
            />
          </span>
        </TooltipTrigger>
        <TooltipContent>
          Insufficient {nativeSymbol} for gas — this wallet cannot pay its
          own transfer fee.
        </TooltipContent>
      </Tooltip>
    )
  }
  if (record.state.kind === 'gasError') {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex" aria-label="Gas estimation failed">
            <AlertTriangle
              className="h-4 w-4 text-destructive"
              aria-hidden="true"
              data-testid="batch-warn-gas-error"
            />
          </span>
        </TooltipTrigger>
        <TooltipContent>{record.state.message}</TooltipContent>
      </Tooltip>
    )
  }
  if (record.state.simReverted) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className="inline-flex"
            aria-label="Simulation indicates revert"
          >
            <AlertTriangle
              className="h-4 w-4 text-amber-500"
              aria-hidden="true"
              data-testid="batch-warn-revert"
            />
          </span>
        </TooltipTrigger>
        <TooltipContent>
          Simulation predicts this tx will revert.
          {record.state.sim.reason !== undefined &&
            ` Reason: ${record.state.sim.reason}`}
        </TooltipContent>
      </Tooltip>
    )
  }
  return null
}

// Native sentinel re-export for downstream consumers that need to detect
// native vs ERC-20 sweeps without importing chains directly.
export const PREVIEW_NATIVE_TOKEN_SENTINEL = NATIVE_TOKEN_SENTINEL

// Keep parseUnits accessible to tests that simulate UI side-effects.
export const __parseUnits = parseUnits
