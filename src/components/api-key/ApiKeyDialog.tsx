import * as React from 'react'
import { ExternalLink, Eye, EyeOff, Settings, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'
import { cn } from '@/lib/utils'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface ApiKeyDialogProps {
  /**
   * If provided, the dialog is fully controlled by the caller and the
   * internal auto-open / uiStore mechanism is bypassed.
   */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

/**
 * Modal dialog for entering / editing the third-party API keys.
 *
 * Two fields:
 *   - Alchemy key (REQUIRED) — drives the auto-open behaviour, gates Save,
 *     and blocks dismiss until set. Used by every wallet-balance fetch.
 *   - 0x key (OPTIONAL) — only consumed by the swap UI (Phase C). Empty 0x
 *     never blocks anything; the field renders alongside but never auto-opens
 *     this dialog on its own.
 *
 * Alchemy enforces an origin allowlist per-key on the dashboard, so we
 * surface that gotcha inline. 0x has no equivalent restriction.
 */
export function ApiKeyDialog(
  props: ApiKeyDialogProps = {},
): React.ReactElement {
  const apiKey = useWalletStore((s) => s.apiKey)
  const setApiKey = useWalletStore((s) => s.setApiKey)
  const clearApiKey = useWalletStore((s) => s.clearApiKey)

  const zeroExApiKey = useWalletStore((s) => s.zeroExApiKey)
  const setZeroExApiKey = useWalletStore((s) => s.setZeroExApiKey)
  const clearZeroExApiKey = useWalletStore((s) => s.clearZeroExApiKey)

  const apiKeyDialogOpen = useUiStore((s) => s.apiKeyDialogOpen)
  const setApiKeyDialogOpen = useUiStore((s) => s.setApiKeyDialogOpen)

  const alchemyRequired = apiKey.trim() === ''
  const isControlled = props.open !== undefined
  const open = isControlled
    ? props.open === true
    : alchemyRequired || apiKeyDialogOpen

  const [localAlchemyKey, setLocalAlchemyKey] = React.useState<string>(apiKey)
  const [localZeroExKey, setLocalZeroExKey] =
    React.useState<string>(zeroExApiKey)
  const [showAlchemyKey, setShowAlchemyKey] = React.useState<boolean>(false)
  const [showZeroExKey, setShowZeroExKey] = React.useState<boolean>(false)

  // Resync drafts from the persisted store every time the dialog re-opens.
  const prevOpenRef = React.useRef<boolean>(open)
  React.useEffect(() => {
    if (open && !prevOpenRef.current) {
      setLocalAlchemyKey(apiKey)
      setLocalZeroExKey(zeroExApiKey)
      setShowAlchemyKey(false)
      setShowZeroExKey(false)
    }
    prevOpenRef.current = open
  }, [open, apiKey, zeroExApiKey])

  const trimmedAlchemyKey = localAlchemyKey.trim()
  const trimmedZeroExKey = localZeroExKey.trim()
  const canSave = trimmedAlchemyKey.length > 0

  const closeDialog = React.useCallback((): void => {
    if (!isControlled) setApiKeyDialogOpen(false)
    props.onOpenChange?.(false)
  }, [isControlled, setApiKeyDialogOpen, props])

  const handleOpenChange = (next: boolean): void => {
    if (!next && alchemyRequired) {
      // Hard-block dismiss until an Alchemy key is saved. 0x stays optional.
      return
    }
    if (!isControlled) setApiKeyDialogOpen(next)
    props.onOpenChange?.(next)
  }

  const handleSave = (): void => {
    if (!canSave) return

    const previousZeroEx = zeroExApiKey
    setApiKey(trimmedAlchemyKey)
    setZeroExApiKey(trimmedZeroExKey)

    const hasZeroEx = trimmedZeroExKey.length > 0
    const hadZeroExBefore = previousZeroEx.length > 0

    if (hasZeroEx && !hadZeroExBefore) {
      // User just added a 0x key — call out that swap is now unlocked.
      toast.success('0x key saved — swap enabled')
    } else if (hasZeroEx) {
      toast.success('API keys saved')
    } else {
      toast.success('Alchemy key saved (swap disabled until 0x key added)')
    }

    closeDialog()
  }

  const handleClearAlchemy = (): void => {
    clearApiKey()
    setLocalAlchemyKey('')
  }

  const handleClearZeroEx = (): void => {
    clearZeroExApiKey()
    setLocalZeroExKey('')
  }

  const guardDismiss = (e: Event): void => {
    if (alchemyRequired) e.preventDefault()
  }

  const hasSavedAlchemy = apiKey.length > 0
  const hasSavedZeroEx = zeroExApiKey.length > 0

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!alchemyRequired}
        onEscapeKeyDown={guardDismiss}
        onInteractOutside={guardDismiss}
        onPointerDownOutside={guardDismiss}
      >
        <DialogHeader>
          <DialogTitle>API Keys</DialogTitle>
          <DialogDescription>
            Required: Alchemy. Optional: 0x (only needed for swaps).
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs">
            <p className="mb-1 font-medium text-amber-200">
              First-time setup checklist (Alchemy dashboard)
            </p>
            <ol className="list-decimal space-y-0.5 pl-4 text-muted-foreground">
              <li>
                Create an app with the{' '}
                <span className="font-mono text-foreground">Data API</span> product
                enabled.
              </li>
              <li>
                In the app's <span className="font-medium text-foreground">Networks</span> tab,
                enable all 11 chains: Ethereum, Polygon, BNB, Avalanche, Arbitrum,
                Optimism, Base, Linea, Gnosis, Zora, ZKsync Mainnet.
              </li>
              <li>
                In the <span className="font-medium text-foreground">Security</span> tab,
                add <span className="font-mono text-foreground">http://localhost:5173</span> to
                Allowed Origins.
              </li>
              <li>
                For swaps: add a 0x API key from{' '}
                <span className="font-mono text-foreground">dashboard.0x.org</span>{' '}
                (optional).
              </li>
            </ol>
          </div>

          <ApiKeyField
            id="alchemy-api-key"
            label="Alchemy API key"
            required
            placeholder="alch_..."
            helper="If wallets show $0.00 with no errors, open the browser console — diagnostic logs will tell you which network failed."
            value={localAlchemyKey}
            onChange={setLocalAlchemyKey}
            show={showAlchemyKey}
            onToggleShow={() => setShowAlchemyKey((v) => !v)}
            providerUrl="https://dashboard.alchemy.com"
            providerLinkLabel="Get a free key at dashboard.alchemy.com"
            onClear={hasSavedAlchemy ? handleClearAlchemy : undefined}
          />

          <ApiKeyField
            id="zerox-api-key"
            label="0x API key"
            required={false}
            placeholder="0x-..."
            helper="Only needed if you intend to swap tokens. Get a free key at dashboard.0x.org."
            value={localZeroExKey}
            onChange={setLocalZeroExKey}
            show={showZeroExKey}
            onToggleShow={() => setShowZeroExKey((v) => !v)}
            providerUrl="https://dashboard.0x.org/apps"
            providerLinkLabel="Get a free key at dashboard.0x.org"
            onClear={hasSavedZeroEx ? handleClearZeroEx : undefined}
          />
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            disabled={alchemyRequired}
            onClick={() => handleOpenChange(false)}
          >
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={!canSave}>
            Save & Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Settings gear icon button — opens the API-key dialog manually so the
 * user can edit either key after they've been saved.
 */
export function SettingsTrigger(): React.ReactElement {
  const setApiKeyDialogOpen = useUiStore((s) => s.setApiKeyDialogOpen)
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Open API key settings"
      onClick={() => {
        setApiKeyDialogOpen(true)
      }}
    >
      <Settings className="h-4 w-4" aria-hidden="true" />
    </Button>
  )
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

interface ApiKeyFieldProps {
  id: string
  label: string
  placeholder: string
  helper: string
  value: string
  onChange: (v: string) => void
  show: boolean
  onToggleShow: () => void
  providerUrl: string
  providerLinkLabel: string
  required?: boolean
  onClear?: () => void
}

function ApiKeyField({
  id,
  label,
  placeholder,
  helper,
  value,
  onChange,
  show,
  onToggleShow,
  providerUrl,
  providerLinkLabel,
  required,
  onClear,
}: ApiKeyFieldProps): React.ReactElement {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="flex items-center gap-1.5">
        <span>
          {label}
          {required && (
            <span
              aria-hidden="true"
              className="ml-0.5 text-destructive"
            >
              *
            </span>
          )}
          {required && <span className="sr-only"> (required)</span>}
          {!required && (
            <span
              className="ml-1.5 inline-flex items-center rounded border border-muted-foreground/30 px-1 py-px text-[10px] uppercase tracking-wide text-muted-foreground"
              aria-label="optional"
            >
              optional
            </span>
          )}
        </span>
      </Label>

      <p className="text-xs text-muted-foreground">{helper}</p>

      <div className="relative">
        <Input
          id={id}
          type={show ? 'text' : 'password'}
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            onChange(e.target.value)
          }}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          autoCapitalize="off"
          data-1p-ignore="true"
          data-lpignore="true"
          className={cn('pr-9 font-mono')}
          aria-required={required ?? false}
        />
        <button
          type="button"
          onClick={onToggleShow}
          aria-label={show ? `Hide ${label}` : `Show ${label}`}
          aria-pressed={show}
          className={cn(
            'absolute right-1 top-1/2 inline-flex h-6 w-6 -translate-y-1/2',
            'items-center justify-center rounded text-muted-foreground',
            'hover:text-foreground hover:bg-muted/60 transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          )}
        >
          {show ? (
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      <div className="flex items-center justify-between gap-2">
        <a
          href={providerUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            'inline-flex items-center gap-1 text-xs text-muted-foreground',
            'hover:text-foreground hover:underline underline-offset-2',
          )}
        >
          {providerLinkLabel}
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            aria-label={`Clear ${label}`}
            className={cn(
              'inline-flex items-center gap-1 text-xs text-muted-foreground',
              'hover:text-destructive transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded',
            )}
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            Clear
          </button>
        )}
      </div>
    </div>
  )
}
