import * as React from 'react'
import { Layers } from 'lucide-react'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

import {
  BatchSendForm,
  type BatchDraft,
} from '@/components/batch/BatchSendForm'

export interface BatchSendDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

type Step = 'form' | 'preview' | 'status'

/**
 * Controlled three-step dialog for "sweep one token from many wallets to
 * one destination".
 *
 * Step machine (this commit wires only `'form'`; preview + status arrive in
 * commits 3 and 4):
 *   - `form`    → destination + chain + token ({@link BatchSendForm})
 *   - `preview` → per-wallet table + totals + fees (commit 3)
 *   - `status`  → sequential broadcast + per-wallet progress (commit 4)
 *
 * Unlike {@link SendDialog} we do NOT render a {@link SenderHeader} — there
 * are multiple senders by construction. The "FROM (multiple wallets)" hint
 * lives in {@link DialogDescription}; once a token is picked, the chosen
 * BatchableToken's holder count is shown at the top of the preview step.
 */
export function BatchSendDialog({
  open,
  onOpenChange,
}: BatchSendDialogProps): React.ReactElement {
  const [step, setStep] = React.useState<Step>('form')
  const [draft, setDraft] = React.useState<BatchDraft | null>(null)

  // Reset internal machine every time the dialog re-opens (mirrors
  // SendDialog's prevOpenRef pattern).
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
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Batch Send
          </DialogTitle>
          <DialogDescription>
            Sweep one token from all wallets that hold it to a single
            destination.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-md border border-dashed border-muted-foreground/30 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
          <span className="font-medium uppercase tracking-wide">
            From
          </span>{' '}
          (multiple wallets — chosen automatically once you pick a token)
        </div>

        {step === 'form' && (
          <BatchSendForm
            initial={draft ?? undefined}
            onNext={(d) => {
              setDraft(d)
              setStep('preview')
            }}
          />
        )}

        {step === 'preview' && draft !== null && (
          <PlaceholderPreview onBack={() => setStep('form')} />
        )}

        {step === 'status' && draft !== null && (
          <PlaceholderStatus onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * Temporary preview placeholder — commit 3 replaces this with the real
 * `<BatchSendPreview />`. We mount it as a typed stub so the step machine
 * compiles and renders end-to-end during this commit's tests.
 */
function PlaceholderPreview({
  onBack,
}: {
  onBack: () => void
}): React.ReactElement {
  return (
    <div className="flex flex-col items-start gap-3 rounded-md border bg-card/40 p-3">
      <p className="text-sm text-muted-foreground">
        Preview step — landing in the next commit.
      </p>
      <button
        type="button"
        className="text-xs underline-offset-2 hover:underline"
        onClick={onBack}
      >
        Back
      </button>
    </div>
  )
}

/**
 * Temporary status placeholder — commit 4 replaces this with the real
 * `<BatchSendStatus />`.
 */
function PlaceholderStatus({
  onDone,
}: {
  onDone: () => void
}): React.ReactElement {
  return (
    <div className="flex flex-col items-start gap-3 rounded-md border bg-card/40 p-3">
      <p className="text-sm text-muted-foreground">
        Status step — landing in the next commit.
      </p>
      <button
        type="button"
        className="text-xs underline-offset-2 hover:underline"
        onClick={onDone}
      >
        Close
      </button>
    </div>
  )
}
