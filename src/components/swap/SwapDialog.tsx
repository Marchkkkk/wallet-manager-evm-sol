import * as React from 'react'
import { Info } from 'lucide-react'

import type { Wallet } from '@/types'
import type { ZeroExQuoteResponse } from '@/lib/swapClient'
import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

import { SwapForm, type SwapDraft } from '@/components/swap/SwapForm'
import { SwapPreview } from '@/components/swap/SwapPreview'
import { SwapStatus, type SwapState } from '@/components/swap/SwapStatus'

export interface SwapDialogProps {
  /** The signer wallet. MUST satisfy `wallet.canSign === true`. */
  wallet: Wallet
  open: boolean
  onOpenChange: (open: boolean) => void
}

type Step = 'form' | 'preview' | 'status'
type StatusMode = 'approve' | 'swap'

/**
 * Controlled three-step dialog for the 0x swap flow.
 *
 * Step machine:
 *   - `form`    → draft inputs ({@link SwapForm})
 *   - `preview` → quote, rate, approval gate ({@link SwapPreview})
 *   - `status`  → approve + swap broadcast (wired in commit 13)
 *
 * Quote handoff:
 *   When {@link SwapPreview} surfaces a usable quote and the user clicks
 *   "Approve" or "Swap", we lift the quote into this component and pin the
 *   `statusMode` so commit 13's `SwapStatus` knows whether to run the
 *   approve-then-requote-then-swap sequence (`approve`) or jump straight to
 *   the swap broadcast (`swap`).
 *
 * 0x API key gating:
 *   Empty `zeroExApiKey` replaces the form with an inline banner that links
 *   to the API-key dialog. The *Swap button* on the WalletCard is NOT gated
 *   — users discovering the feature get a clear "you need this key" message
 *   instead of a hidden control.
 */
export function SwapDialog({
  wallet,
  open,
  onOpenChange,
}: SwapDialogProps): React.ReactElement {
  const zeroExApiKey = useWalletStore((s) => s.zeroExApiKey)
  const setApiKeyDialogOpen = useUiStore((s) => s.setApiKeyDialogOpen)

  const [step, setStep] = React.useState<Step>('form')
  const [draft, setDraft] = React.useState<SwapDraft | null>(null)
  const [quote, setQuote] = React.useState<ZeroExQuoteResponse | null>(null)
  const [statusMode, setStatusMode] = React.useState<StatusMode>('swap')
  const [swapState, setSwapState] = React.useState<SwapState | null>(null)

  // Reset internal machine on each fresh open. Mirrors SendDialog.
  const prevOpenRef = React.useRef<boolean>(open)
  React.useEffect(() => {
    if (open && !prevOpenRef.current) {
      setStep('form')
      setDraft(null)
      setQuote(null)
      setStatusMode('swap')
      setSwapState(null)
    }
    prevOpenRef.current = open
  }, [open])

  const keyMissing = zeroExApiKey.trim() === ''

  // Dismiss is blocked only during the broadcast / requote window. Either
  // we already pre-seeded `swapState` when entering 'status', or SwapStatus
  // has bubbled its first transition up; in both cases the in-flight
  // checks below are correct.
  const broadcastInFlight =
    step === 'status' &&
    swapState !== null &&
    (swapState.kind === 'approving' ||
      swapState.kind === 'requoting' ||
      swapState.kind === 'swapping')

  const handleOpenChange = (next: boolean): void => {
    if (!next && broadcastInFlight) return
    onOpenChange(next)
  }

  const guardDismiss = (e: Event): void => {
    if (broadcastInFlight) e.preventDefault()
  }

  const handleAddKey = (): void => {
    // Open the global API-key dialog so the user can add the 0x key, and
    // close THIS dialog so the two don't overlap.
    setApiKeyDialogOpen(true)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!broadcastInFlight}
        onEscapeKeyDown={guardDismiss}
        onInteractOutside={guardDismiss}
        onPointerDownOutside={guardDismiss}
      >
        <DialogHeader>
          <DialogTitle>Swap</DialogTitle>
          <DialogDescription>
            Swap an ERC-20 token for the native asset of the chain.
          </DialogDescription>
        </DialogHeader>

        {keyMissing ? (
          <div
            className="flex items-start gap-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-amber-700 dark:text-amber-300"
            role="alert"
            data-testid="zerox-key-banner"
          >
            <Info className="mt-0.5 h-4 w-4" aria-hidden="true" />
            <div className="flex-1 min-w-0 space-y-2">
              <p className="text-sm">
                0x API key required to fetch swap quotes.
              </p>
              <Button size="sm" variant="outline" onClick={handleAddKey}>
                Add 0x API key
              </Button>
            </div>
          </div>
        ) : (
          <>
            {step === 'form' && (
              <SwapForm
                wallet={wallet}
                initial={draft ?? undefined}
                onNext={(d) => {
                  setDraft(d)
                  setStep('preview')
                }}
              />
            )}
            {step === 'preview' && draft !== null && (
              <SwapPreview
                wallet={wallet}
                draft={draft}
                onBack={() => {
                  setStep('form')
                }}
                onApprove={(q) => {
                  setQuote(q)
                  setStatusMode('approve')
                  // Pre-seed the live state so the dismiss-guard is armed
                  // immediately, before SwapStatus's first render.
                  setSwapState({ kind: 'approving' })
                  setStep('status')
                }}
                onSwap={(q) => {
                  setQuote(q)
                  setStatusMode('swap')
                  setSwapState({ kind: 'swapping' })
                  setStep('status')
                }}
              />
            )}
            {step === 'status' && draft !== null && quote !== null && (
              <SwapStatus
                wallet={wallet}
                draft={draft}
                quote={quote}
                mode={statusMode}
                onStateChange={setSwapState}
                onDone={() => {
                  onOpenChange(false)
                }}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
