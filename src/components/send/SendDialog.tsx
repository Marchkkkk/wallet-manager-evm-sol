import * as React from 'react'

import type { Wallet } from '@/types'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { SendForm, type SendDraft } from '@/components/send/SendForm'
import { SenderHeader } from '@/components/send/SenderHeader'
import { TransactionPreview } from '@/components/send/TransactionPreview'
import {
  TransactionStatus,
  type TxState,
} from '@/components/send/TransactionStatus'

export interface SendDialogProps {
  /** The signer wallet. MUST satisfy `wallet.canSign === true`. */
  wallet: Wallet
  open: boolean
  onOpenChange: (open: boolean) => void
}

type Step = 'form' | 'preview' | 'status'

/**
 * Controlled three-step dialog for signing and broadcasting a transaction.
 *
 * Step machine:
 *   - `form`    → draft inputs ({@link SendForm})
 *   - `preview` → simulation + gas + USD + confirm ({@link TransactionPreview})
 *   - `status`  → broadcast + receipt ({@link TransactionStatus})
 *
 * Dismiss-guard: while {@link TransactionStatus} is in `'sending'` or
 * `'pending'` we block Escape / outside-click / X so the user can't
 * accidentally lose the hash mid-broadcast. As soon as the tx reaches a
 * terminal state (`'confirmed'` or `'failed'`), dismissal is restored.
 */
export function SendDialog({
  wallet,
  open,
  onOpenChange,
}: SendDialogProps): React.ReactElement {
  const [step, setStep] = React.useState<Step>('form')
  const [draft, setDraft] = React.useState<SendDraft | null>(null)
  const [txState, setTxState] = React.useState<TxState | null>(null)

  // Reset the internal machine every time the dialog re-opens. Mirrors the
  // ApiKeyDialog pattern (prevOpenRef + effect).
  const prevOpenRef = React.useRef<boolean>(open)
  React.useEffect(() => {
    if (open && !prevOpenRef.current) {
      setStep('form')
      setDraft(null)
      setTxState(null)
    }
    prevOpenRef.current = open
  }, [open])

  // Dismiss is blocked only during the broadcast → receipt window. Reading
  // `step` instead of `txState` covers the brief instant before the status
  // child has reported its first transition.
  const broadcastInFlight =
    step === 'status' &&
    txState !== null &&
    (txState.kind === 'sending' || txState.kind === 'pending')

  const handleOpenChange = (next: boolean): void => {
    if (!next && broadcastInFlight) return
    onOpenChange(next)
  }

  const guardDismiss = (e: Event): void => {
    if (broadcastInFlight) e.preventDefault()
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
          <DialogTitle>Send</DialogTitle>
          <DialogDescription>
            Sign and broadcast a transfer from this wallet.
          </DialogDescription>
        </DialogHeader>

        <SenderHeader wallet={wallet} />

        {step === 'form' && (
          <SendForm
            wallet={wallet}
            initial={draft ?? undefined}
            onNext={(d) => {
              setDraft(d)
              setStep('preview')
            }}
          />
        )}

        {step === 'preview' && draft !== null && (
          <TransactionPreview
            wallet={wallet}
            draft={draft}
            onBack={() => {
              setStep('form')
            }}
            onConfirm={() => {
              // Pre-seed the live state so the dismiss-guard is armed
              // immediately, before the child component's first render.
              setTxState({ kind: 'sending' })
              setStep('status')
            }}
          />
        )}

        {step === 'status' && draft !== null && (
          <TransactionStatus
            wallet={wallet}
            draft={draft}
            onStateChange={setTxState}
            onDone={() => {
              onOpenChange(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
