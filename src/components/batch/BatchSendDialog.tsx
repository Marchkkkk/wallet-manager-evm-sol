import * as React from 'react'
import { Layers } from 'lucide-react'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

import { useBatchableTokens } from '@/hooks/useBatchableTokens'
import {
  BatchSendForm,
  type BatchDraft,
} from '@/components/batch/BatchSendForm'
import {
  BatchSendPreview,
  type BatchConfirmPayload,
} from '@/components/batch/BatchSendPreview'
import { BatchSendStatus } from '@/components/batch/BatchSendStatus'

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
  // Bundled payload from BatchSendPreview: the filtered execution items +
  // the parallelism limit chosen by the user. Stored as one object so the
  // two values stay in lockstep when the user backs out and re-confirms.
  const [confirmedPayload, setConfirmedPayload] =
    React.useState<BatchConfirmPayload | null>(null)

  // Resolve the chosen token from the live hook output — this guarantees
  // the preview/status steps always see the FRESHEST holder list, even if
  // a balance refresh happens mid-flow. If the token vanished (rare; the
  // user would have had to disable a wallet between picks), we fall back
  // to the form step.
  const allBatchable = useBatchableTokens()
  const selectedToken =
    draft === null
      ? null
      : allBatchable.find((t) => t.key === draft.tokenKey) ?? null

  // Reset internal machine every time the dialog re-opens (mirrors
  // SendDialog's prevOpenRef pattern).
  const prevOpenRef = React.useRef<boolean>(open)
  React.useEffect(() => {
    if (open && !prevOpenRef.current) {
      setStep('form')
      setDraft(null)
      setConfirmedPayload(null)
      setBroadcastInFlight(false)
    }
    prevOpenRef.current = open
  }, [open])

  // Dismiss-guard: BatchSendStatus reports its in-flight window via this
  // flag. While it's true, Escape / overlay click / X are ignored so the
  // user can't lose progress mid-broadcast.
  const [broadcastInFlight, setBroadcastInFlight] =
    React.useState<boolean>(false)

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
        className="sm:max-w-lg"
        showCloseButton={!broadcastInFlight}
        onEscapeKeyDown={guardDismiss}
        onInteractOutside={guardDismiss}
        onPointerDownOutside={guardDismiss}
      >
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

        {step === 'preview' && draft !== null && selectedToken !== null && (
          <BatchSendPreview
            draft={draft}
            token={selectedToken}
            onBack={() => {
              setStep('form')
            }}
            onConfirm={(payload) => {
              setConfirmedPayload(payload)
              setStep('status')
            }}
          />
        )}

        {step === 'preview' && draft !== null && selectedToken === null && (
          <TokenVanished onBack={() => setStep('form')} />
        )}

        {step === 'status' &&
          draft !== null &&
          confirmedPayload !== null &&
          selectedToken !== null && (
            <BatchSendStatus
              draft={draft}
              token={selectedToken}
              selectedItems={confirmedPayload.items}
              concurrentTasks={confirmedPayload.concurrentTasks}
              onDone={() => {
                setBroadcastInFlight(false)
                onOpenChange(false)
              }}
              onInFlightChange={setBroadcastInFlight}
            />
          )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * Edge case: the user picked a token in the form step, then the underlying
 * wallet refetch dropped it (zero balance after a transfer, etc). We don't
 * want to crash — render a clear back affordance.
 */
function TokenVanished({
  onBack,
}: {
  onBack: () => void
}): React.ReactElement {
  return (
    <div className="flex flex-col items-start gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3">
      <p className="text-sm text-destructive">
        Token no longer available — its holders may have refreshed to zero
        balance. Go back and pick again.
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


