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
 * Modal dialog for entering / editing the Alchemy API key.
 *
 * - Auto-opens when the Alchemy key is empty (required to fetch any data).
 * - Force-opens when `uiStore.apiKeyDialogOpen` is true (settings gear).
 * - When `open` / `onOpenChange` props are passed it acts controlled.
 *
 * Alchemy enforces an origin allowlist per-key on the dashboard, so we
 * surface that gotcha inline.
 */
export function ApiKeyDialog(
  props: ApiKeyDialogProps = {},
): React.ReactElement {
  const apiKey = useWalletStore((s) => s.apiKey)
  const setApiKey = useWalletStore((s) => s.setApiKey)
  const clearApiKey = useWalletStore((s) => s.clearApiKey)

  const apiKeyDialogOpen = useUiStore((s) => s.apiKeyDialogOpen)
  const setApiKeyDialogOpen = useUiStore((s) => s.setApiKeyDialogOpen)

  const keyRequired = apiKey.trim() === ''
  const isControlled = props.open !== undefined
  const open = isControlled
    ? props.open === true
    : keyRequired || apiKeyDialogOpen

  const [localKey, setLocalKey] = React.useState<string>(apiKey)
  const [showKey, setShowKey] = React.useState<boolean>(false)

  // Resync draft from the persisted store every time the dialog re-opens.
  const prevOpenRef = React.useRef<boolean>(open)
  React.useEffect(() => {
    if (open && !prevOpenRef.current) {
      setLocalKey(apiKey)
      setShowKey(false)
    }
    prevOpenRef.current = open
  }, [open, apiKey])

  const trimmedKey = localKey.trim()
  const canSave = trimmedKey.length > 0

  const closeDialog = React.useCallback((): void => {
    if (!isControlled) setApiKeyDialogOpen(false)
    props.onOpenChange?.(false)
  }, [isControlled, setApiKeyDialogOpen, props])

  const handleOpenChange = (next: boolean): void => {
    if (!next && keyRequired) {
      // Hard-block dismiss until a key is saved.
      return
    }
    if (!isControlled) setApiKeyDialogOpen(next)
    props.onOpenChange?.(next)
  }

  const handleSave = (): void => {
    if (!canSave) return
    setApiKey(trimmedKey)
    toast.success('Alchemy API key saved')
    closeDialog()
  }

  const handleClear = (): void => {
    clearApiKey()
    setLocalKey('')
  }

  const guardDismiss = (e: Event): void => {
    if (keyRequired) e.preventDefault()
  }

  const hasSavedKey = apiKey.length > 0

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!keyRequired}
        onEscapeKeyDown={guardDismiss}
        onInteractOutside={guardDismiss}
        onPointerDownOutside={guardDismiss}
      >
        <DialogHeader>
          <DialogTitle>Alchemy API Key</DialogTitle>
          <DialogDescription>
            Required to fetch wallet balances across all supported chains.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <ApiKeyField
            id="alchemy-api-key"
            label="API key"
            required
            placeholder="alch_..."
            helper="Configure your dev origin in Alchemy dashboard → Apps → Security → Allowed Origins."
            value={localKey}
            onChange={setLocalKey}
            show={showKey}
            onToggleShow={() => setShowKey((v) => !v)}
            providerUrl="https://dashboard.alchemy.com"
            providerLinkLabel="Get a free key at dashboard.alchemy.com"
            onClear={hasSavedKey ? handleClear : undefined}
          />
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            disabled={keyRequired}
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
 * user can edit the key after it's been saved.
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
          aria-label={show ? 'Hide key' : 'Show key'}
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
