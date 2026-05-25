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
import { TransactionPreview } from '@/components/send/TransactionPreview'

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
 *   - `preview` → simulation + gas + USD + confirm ({@link TransactionPreview}, commit 9)
 *   - `status`  → broadcast + receipt ({@link TransactionStatus}, commit 10)
 *
 * Dismiss-guard: while in the BROADCAST→RECEIPT window (commit 10) we block
 * Escape/outside-click so the user can't accidentally lose the hash. In the
 * `form` step the dialog is freely dismissible.
 */
export function SendDialog({
  wallet,
  open,
  onOpenChange,
}: SendDialogProps): React.ReactElement {
  const [step, setStep] = React.useState<Step>('form')
  const [draft, setDraft] = React.useState<SendDraft | null>(null)

  // Reset the internal machine every time the dialog re-opens. Mirrors the
  // ApiKeyDialog pattern (prevOpenRef + effect).
  const prevOpenRef = React.useRef<boolean>(open)
  React.useEffect(() => {
    if (open && !prevOpenRef.current) {
      setStep('form')
      setDraft(null)
    }
    prevOpenRef.current = open
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send</DialogTitle>
          <DialogDescription>
            Sign and broadcast a transfer from this wallet.
          </DialogDescription>
        </DialogHeader>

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
              setStep('status')
            }}
          />
        )}

        {step === 'status' && (
          <p className="text-sm text-muted-foreground">Status coming…</p>
        )}
      </DialogContent>
    </Dialog>
  )
}
