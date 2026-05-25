import * as React from 'react'
import { ArrowLeft, Check, Loader2, X } from 'lucide-react'
import { formatUnits, parseUnits } from 'viem'

import type { Address, NetworkData, TokenBalance, Wallet } from '@/types'
import type { ChainSlug } from '@/lib/chains'
import {
  NATIVE_TOKEN_SENTINEL,
  chainBySlug,
} from '@/lib/chains'
import {
  estimateGasFee,
  humanizeViemError,
  simulateErc20Send,
  simulateNativeSend,
  type GasEstimate,
  type SimulationResult,
} from '@/lib/txSender'
import { formatTokenAmount, formatUsd } from '@/lib/format'
import { useWalletStore } from '@/stores/walletStore'

import { AddressDisplay } from '@/components/shared/AddressDisplay'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'

import type { SendDraft } from '@/components/send/SendForm'

export interface TransactionPreviewProps {
  wallet: Wallet
  draft: SendDraft
  onBack: () => void
  onConfirm: () => void
}

interface ResolvedToken {
  network: NetworkData
  token: TokenBalance
  isNative: boolean
}

/**
 * Resolve the {@link SendDraft} back to the concrete `NetworkData` + token
 * row it points at. Returns `null` if the wallet data no longer contains it
 * (race condition — could happen if the balance refetch landed mid-flow).
 */
function resolveDraftToken(
  wallet: Wallet,
  draft: SendDraft,
): ResolvedToken | null {
  if (wallet.data === null) return null
  const network = wallet.data.find((n) => n.chainSlug === draft.chainSlug)
  if (!network) return null
  // `tokenKey` is `${chainSlug}:${contractAddress.toLowerCase()}`.
  const colon = draft.tokenKey.indexOf(':')
  const contract =
    colon === -1 ? draft.tokenKey : draft.tokenKey.slice(colon + 1)
  const lowered = contract.toLowerCase()
  const token = network.tokens.find(
    (t) => t.contractAddress.toLowerCase() === lowered,
  )
  if (!token) return null
  return { network, token, isNative: token.isNative }
}

type SimState =
  | { kind: 'loading' }
  | { kind: 'ok'; sim: SimulationResult; gas: GasEstimate }
  | { kind: 'failed'; reason: string }
  | { kind: 'error'; message: string }

/**
 * Human-readable ETA derived from the chain's `blockTimeMs`. Values under
 * one second collapse to "<1s" so we never show "~0s".
 */
function formatEta(blockTimeMs: number): string {
  if (blockTimeMs < 1000) return '<1s'
  const seconds = Math.ceil(blockTimeMs / 1000)
  return `~${seconds}s`
}

/**
 * Locate the native token row inside a chain so we can grab its USD price
 * for the fee row. Returns `null` if the row is missing or unpriced (in
 * which case the USD column shows "—").
 */
function findNativeToken(network: NetworkData): TokenBalance | null {
  return network.tokens.find((t) => t.isNative) ?? null
}

/**
 * Step 2 of the send flow: simulate the transaction, surface a clear
 * pass/fail indicator, render the cost summary, and let the user decide.
 *
 * Side-effects:
 *   - On mount: runs `simulateNativeSend` OR `simulateErc20Send` (whichever
 *     fits the token), then on success runs `estimateGasFee`.
 *   - Both calls are idempotent reads — no signing here. Confirm just yields
 *     control back to the parent step machine.
 *
 * Failure modes (each rendered inline rather than as a toast):
 *   - Wallet data is stale / token missing → "Token no longer in wallet"
 *   - Simulation fails (sim.ok === false)   → red X + reason
 *   - estimateGasFee throws (RPC down)      → error block + retry note
 */
export function TransactionPreview({
  wallet,
  draft,
  onBack,
  onConfirm,
}: TransactionPreviewProps): React.ReactElement {
  const alchemyApiKey = useWalletStore((s) => s.apiKey)

  const resolved = React.useMemo(
    () => resolveDraftToken(wallet, draft),
    [wallet, draft],
  )

  const [state, setState] = React.useState<SimState>({ kind: 'loading' })

  // Track the latest mount-effect "generation" so a slow simulation that
  // resolves after the user backs out doesn't clobber later state.
  const genRef = React.useRef<number>(0)

  React.useEffect(() => {
    if (resolved === null) {
      setState({
        kind: 'error',
        message: 'Token no longer in wallet — go back and reselect.',
      })
      return
    }
    if (alchemyApiKey.trim() === '') {
      setState({
        kind: 'error',
        message: 'Alchemy API key required to simulate.',
      })
      return
    }

    const myGen = genRef.current + 1
    genRef.current = myGen
    setState({ kind: 'loading' })

    const { network, token, isNative } = resolved
    const slug = network.chainSlug as ChainSlug
    const decimals = token.decimals
    let amountUnits: bigint
    try {
      amountUnits = parseUnits(draft.amount, decimals)
    } catch (err) {
      if (genRef.current !== myGen) return
      setState({
        kind: 'error',
        message: `Invalid amount: ${humanizeViemError(err)}`,
      })
      return
    }
    const to = draft.recipient as Address

    void (async () => {
      try {
        const sim = isNative
          ? await simulateNativeSend({
              slug,
              alchemyApiKey,
              signerAddress: wallet.address,
              to,
              value: amountUnits,
            })
          : await simulateErc20Send({
              slug,
              alchemyApiKey,
              signerAddress: wallet.address,
              token: token.contractAddress as Address,
              to,
              amountUnits,
            })

        if (genRef.current !== myGen) return

        if (!sim.ok || sim.gas === undefined) {
          setState({
            kind: 'failed',
            reason: sim.reason ?? 'Simulation failed',
          })
          return
        }

        const gas = await estimateGasFee({
          slug,
          alchemyApiKey,
          gas: sim.gas,
        })

        if (genRef.current !== myGen) return
        setState({ kind: 'ok', sim, gas })
      } catch (err) {
        if (genRef.current !== myGen) return
        setState({ kind: 'error', message: humanizeViemError(err) })
      }
    })()
  }, [resolved, alchemyApiKey, draft.amount, draft.recipient, wallet.address])

  // ---------------------------------------------------------------------
  // Derived display values (guarded for the missing-token edge case)
  // ---------------------------------------------------------------------
  if (resolved === null) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-destructive">
          Token no longer in wallet — go back and reselect.
        </p>
        <div className="flex justify-start">
          <Button variant="outline" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            Back
          </Button>
        </div>
      </div>
    )
  }

  const { network, token, isNative } = resolved
  const chain = chainBySlug[network.chainSlug as ChainSlug]
  const recipient = draft.recipient as Address

  const tokenAmountDisplay = `${formatTokenAmount(draft.amount)} ${token.symbol}`
  const tokenUsdDisplay =
    token.usdPrice !== null
      ? formatUsd(Number(draft.amount) * token.usdPrice)
      : '\u2014'

  const native = findNativeToken(network)
  const nativeUsdPrice = native?.usdPrice ?? null

  // Gas row — populated once estimateGasFee resolves.
  let gasTokenDisplay = '\u2014'
  let gasUsdDisplay = '\u2014'
  if (state.kind === 'ok') {
    const gasNative = formatUnits(state.gas.totalWei, chain.nativeDecimals)
    gasTokenDisplay = `${formatTokenAmount(gasNative)} ${chain.nativeSymbol}`
    if (nativeUsdPrice !== null) {
      gasUsdDisplay = formatUsd(Number(gasNative) * nativeUsdPrice)
    }
  }

  const etaDisplay = formatEta(chain.blockTimeMs)

  const confirmDisabled = state.kind !== 'ok'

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

        <Row label="To">
          <AddressDisplay address={recipient} size="sm" />
        </Row>

        <Separator />

        <Row label="Amount">
          <div className="text-right">
            <div className="text-sm font-medium tabular-nums">
              {tokenAmountDisplay}
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {tokenUsdDisplay}
            </div>
          </div>
        </Row>

        <Separator />

        <Row label="Network fee">
          <div className="text-right">
            <div className="text-sm tabular-nums" data-testid="gas-native">
              {gasTokenDisplay}
            </div>
            <div
              className="text-xs text-muted-foreground tabular-nums"
              data-testid="gas-usd"
            >
              {gasUsdDisplay}
            </div>
          </div>
        </Row>

        <Separator />

        <Row label="Estimated time">
          <span className="text-sm tabular-nums">{etaDisplay}</span>
        </Row>
      </div>

      <SimulationIndicator
        state={state}
        isNative={isNative}
      />

      <div className="flex justify-between gap-2">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          Back
        </Button>
        <Button onClick={onConfirm} disabled={confirmDisabled}>
          Confirm
        </Button>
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

function SimulationIndicator({
  state,
  isNative,
}: {
  state: SimState
  isNative: boolean
}): React.ReactElement {
  // `isNative` is currently unused for display but kept so future commits
  // can specialise the messaging per-flow without changing the API.
  void isNative
  if (state.kind === 'loading') {
    return (
      <div
        className="flex items-center gap-2 rounded-md border border-muted-foreground/20 bg-muted/30 px-3 py-2 text-sm"
        role="status"
        aria-live="polite"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        <span>Simulating…</span>
      </div>
    )
  }
  if (state.kind === 'ok') {
    return (
      <div
        className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-600 dark:text-emerald-400"
        role="status"
      >
        <Check className="h-4 w-4" aria-hidden="true" />
        <span>Transaction will succeed</span>
      </div>
    )
  }
  if (state.kind === 'failed') {
    return (
      <div
        className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        role="alert"
      >
        <X className="h-4 w-4 mt-0.5" aria-hidden="true" />
        <span className="break-words">{state.reason}</span>
      </div>
    )
  }
  return (
    <div
      className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
      role="alert"
    >
      <X className="h-4 w-4 mt-0.5" aria-hidden="true" />
      <span className="break-words">{state.message}</span>
    </div>
  )
}

// Re-export to make the native sentinel handy for downstream code without
// re-importing `chains` everywhere.
export const PREVIEW_NATIVE_TOKEN_SENTINEL = NATIVE_TOKEN_SENTINEL
