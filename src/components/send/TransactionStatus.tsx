import * as React from 'react'
import { Check, ExternalLink, Loader2, X } from 'lucide-react'
import { parseUnits, type Hex, type TransactionReceipt } from 'viem'
import { toast } from 'sonner'

import type { Address, NetworkData, TokenBalance, Wallet } from '@/types'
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

import { Button } from '@/components/ui/button'

import type { SendDraft } from '@/components/send/SendForm'

/**
 * Discriminated union of the broadcast lifecycle.
 *
 *   sending   → call `sendNative` / `sendErc20` (no hash yet)
 *   pending   → broadcast returned a hash; awaiting receipt
 *   confirmed → receipt arrived with status === 'success'
 *   failed    → broadcast threw OR receipt arrived with status === 'reverted'
 *               (`hash` is undefined ONLY when the signer rejected before
 *                producing one)
 */
export type TxState =
  | { kind: 'sending' }
  | { kind: 'pending'; hash: Hex }
  | { kind: 'confirmed'; hash: Hex; receipt: TransactionReceipt }
  | { kind: 'failed'; error: string; hash?: Hex }

export interface TransactionStatusProps {
  wallet: Wallet
  draft: SendDraft
  /**
   * Invoked when the user clicks "Close" after a terminal state. Never
   * invoked automatically — the caller controls dialog dismissal.
   */
  onDone: () => void
  /**
   * Reports the live broadcast state up to the parent so it can decide
   * whether to allow Escape / outside-click dismissal. Called on every state
   * transition. Optional.
   */
  onStateChange?: (state: TxState) => void
}

interface ResolvedToken {
  network: NetworkData
  token: TokenBalance
  isNative: boolean
}

/** Same resolver shape used by {@link TransactionPreview}. */
function resolveDraftToken(
  wallet: Wallet,
  draft: SendDraft,
): ResolvedToken | null {
  if (wallet.data === null) return null
  const network = wallet.data.find((n) => n.chainSlug === draft.chainSlug)
  if (!network) return null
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

/**
 * Step 3 of the send flow: actually broadcast the transaction and surface
 * the lifecycle until it terminates.
 *
 * On mount:
 *   1. Resolve the token from `wallet.data`.
 *   2. Call `sendNative` / `sendErc20` → hash.
 *   3. Transition to 'pending' with the hash, then `waitForReceipt`.
 *   4. Confirmed/reverted/thrown all surface as terminal states.
 *
 * Terminal-state effects:
 *   - confirmed → success toast + `walletStore.retryWallet(wallet.address)`
 *                 so the user's balance refetches in the background.
 *   - failed    → error toast.
 *
 * Re-broadcast on re-render is guarded: a generation token prevents the
 * effect from firing twice if React StrictMode double-invokes mount.
 */
export function TransactionStatus({
  wallet,
  draft,
  onDone,
  onStateChange,
}: TransactionStatusProps): React.ReactElement {
  const alchemyApiKey = useWalletStore((s) => s.apiKey)
  const retryWallet = useWalletStore((s) => s.retryWallet)

  const resolved = React.useMemo(
    () => resolveDraftToken(wallet, draft),
    [wallet, draft],
  )

  const [state, setState] = React.useState<TxState>({ kind: 'sending' })

  // Latch the parent callback in a ref so the broadcast effect doesn't need
  // it in its dependency array (we want exactly one broadcast per mount).
  const onStateChangeRef = React.useRef(onStateChange)
  React.useEffect(() => {
    onStateChangeRef.current = onStateChange
  }, [onStateChange])

  // Fire `onStateChange` for every state transition.
  React.useEffect(() => {
    onStateChangeRef.current?.(state)
  }, [state])

  // One-shot broadcast guard: `useEffect` may run twice in StrictMode, so we
  // gate the actual network call behind a ref.
  const fired = React.useRef(false)

  React.useEffect(() => {
    if (fired.current) return
    fired.current = true

    if (resolved === null) {
      setState({
        kind: 'failed',
        error: 'Token no longer in wallet — please retry.',
      })
      toast.error('Token no longer in wallet')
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

    const { network, token, isNative } = resolved
    const slug = network.chainSlug as ChainSlug
    let amountUnits: bigint
    try {
      amountUnits = parseUnits(draft.amount, token.decimals)
    } catch (err) {
      const msg = humanizeViemError(err)
      setState({ kind: 'failed', error: msg })
      toast.error(msg)
      return
    }
    const to = draft.recipient as Address

    void (async () => {
      let hash: Hex
      try {
        hash = isNative
          ? await sendNative({
              slug,
              alchemyApiKey,
              signerAddress: wallet.address,
              to,
              value: amountUnits,
              // Forward the pinned gas params from the Max click — keeps
              // viem's broadcast-time fee budget aligned with what we
              // already subtracted from the balance.
              ...(draft.gasOverride?.gas !== undefined && {
                gas: draft.gasOverride.gas,
              }),
              ...(draft.gasOverride?.maxFeePerGas !== undefined && {
                maxFeePerGas: draft.gasOverride.maxFeePerGas,
              }),
              ...(draft.gasOverride?.maxPriorityFeePerGas !== undefined && {
                maxPriorityFeePerGas: draft.gasOverride.maxPriorityFeePerGas,
              }),
              ...(draft.gasOverride?.gasPrice !== undefined && {
                gasPrice: draft.gasOverride.gasPrice,
              }),
            })
          : await sendErc20({
              slug,
              alchemyApiKey,
              signerAddress: wallet.address,
              token: token.contractAddress as Address,
              decimals: token.decimals,
              to,
              amountUnits,
            })
      } catch (err) {
        // Log the raw error so users can share DevTools output when the
        // humanised string isn't specific enough (e.g. provider-specific
        // "Missing or invalid parameters" type errors).
        console.error('[send] broadcast failed', { slug, isNative, err })
        const msg = humanizeViemError(err)
        setState({ kind: 'failed', error: msg })
        toast.error(msg)
        return
      }

      setState({ kind: 'pending', hash })

      try {
        const receipt = await waitForReceipt({
          slug,
          alchemyApiKey,
          hash,
        })
        if (receipt.status === 'success') {
          setState({ kind: 'confirmed', hash, receipt })
          toast.success('Transaction confirmed')
          retryWallet(wallet.address)
        } else {
          setState({
            kind: 'failed',
            error: 'Transaction reverted on-chain',
            hash,
          })
          toast.error('Transaction reverted on-chain')
        }
      } catch (err) {
        console.error('[send] receipt wait failed', { slug, hash, err })
        const msg = humanizeViemError(err)
        setState({ kind: 'failed', error: msg, hash })
        toast.error(msg)
      }
    })()
  }, [resolved, alchemyApiKey, draft.amount, draft.recipient, wallet.address, retryWallet])

  // ---------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------
  const chainSlug = resolved?.network.chainSlug as ChainSlug | undefined
  const chain = chainSlug ? chainBySlug[chainSlug] : null
  const explorerBase = chain?.explorerUrl ?? ''
  const explorerHref = (hash: Hex): string =>
    explorerBase === '' ? '' : `${explorerBase}/${hash}`

  const isTerminal = state.kind === 'confirmed' || state.kind === 'failed'

  return (
    <div className="flex flex-col gap-4">
      <div
        className={cn(
          'flex items-start gap-3 rounded-lg border p-4',
          state.kind === 'sending' &&
            'border-muted-foreground/20 bg-muted/30',
          state.kind === 'pending' &&
            'border-muted-foreground/20 bg-muted/30',
          state.kind === 'confirmed' &&
            'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
          state.kind === 'failed' &&
            'border-destructive/30 bg-destructive/10 text-destructive',
        )}
        role={state.kind === 'failed' ? 'alert' : 'status'}
        aria-live={state.kind === 'failed' ? undefined : 'polite'}
      >
        <StatusIcon kind={state.kind} />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-medium">{statusLabel(state)}</p>
          {(state.kind === 'pending' ||
            state.kind === 'confirmed' ||
            (state.kind === 'failed' && state.hash !== undefined)) && (
            <HashRow
              hash={
                state.kind === 'pending'
                  ? state.hash
                  : state.kind === 'confirmed'
                    ? state.hash
                    : (state.hash as Hex)
              }
              explorerHref={explorerHref}
            />
          )}
          {state.kind === 'failed' && (
            <p className="text-xs break-words opacity-90">{state.error}</p>
          )}
        </div>
      </div>

      <div className="flex justify-end">
        <Button
          variant={state.kind === 'confirmed' ? 'default' : 'outline'}
          onClick={onDone}
          disabled={!isTerminal}
        >
          Close
        </Button>
      </div>
    </div>
  )
}

function statusLabel(state: TxState): string {
  switch (state.kind) {
    case 'sending':
      return 'Signing and broadcasting…'
    case 'pending':
      return 'Waiting for confirmation…'
    case 'confirmed':
      return 'Confirmed'
    case 'failed':
      return 'Transaction failed'
  }
}

function StatusIcon({ kind }: { kind: TxState['kind'] }): React.ReactElement {
  if (kind === 'confirmed') {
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
  hash,
  explorerHref,
}: {
  hash: Hex
  explorerHref: (h: Hex) => string
}): React.ReactElement {
  const href = explorerHref(hash)
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="font-mono opacity-80" data-testid="tx-hash">
        {shortAddress(hash, 10, 6)}
      </span>
      {href !== '' && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
        >
          View on explorer
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      )}
    </div>
  )
}
