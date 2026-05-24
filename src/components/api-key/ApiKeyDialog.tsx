import * as React from 'react'
import {
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  Settings,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'

import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'
import { cn } from '@/lib/utils'

import { Badge } from '@/components/ui/badge'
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
import { Separator } from '@/components/ui/separator'

interface ApiKeyDialogProps {
  /**
   * If provided, the dialog is fully controlled by the caller and the
   * internal auto-open / uiStore mechanism is bypassed.
   */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

/**
 * Modal dialog for entering / editing the two provider API keys.
 *
 * - Auto-opens when the Moralis key is empty (Moralis is required).
 * - Force-opens when `uiStore.apiKeyDialogOpen` is true (settings gear).
 * - When `open` / `onOpenChange` props are passed it acts controlled.
 *
 * The Alchemy key is OPTIONAL — it gates ZKsync Era only.
 */
export function ApiKeyDialog(
  props: ApiKeyDialogProps = {},
): React.ReactElement {
  const apiKey = useWalletStore((s) => s.apiKey)
  const alchemyApiKey = useWalletStore((s) => s.alchemyApiKey)
  const setApiKey = useWalletStore((s) => s.setApiKey)
  const setAlchemyApiKey = useWalletStore((s) => s.setAlchemyApiKey)
  const clearApiKey = useWalletStore((s) => s.clearApiKey)
  const clearAlchemyApiKey = useWalletStore((s) => s.clearAlchemyApiKey)

  const apiKeyDialogOpen = useUiStore((s) => s.apiKeyDialogOpen)
  const setApiKeyDialogOpen = useUiStore((s) => s.setApiKeyDialogOpen)

  const moralisRequired = apiKey.trim() === ''
  const isControlled = props.open !== undefined
  const open = isControlled
    ? props.open === true
    : moralisRequired || apiKeyDialogOpen

  const [localMoralis, setLocalMoralis] = React.useState<string>(apiKey)
  const [localAlchemy, setLocalAlchemy] = React.useState<string>(alchemyApiKey)
  const [showMoralis, setShowMoralis] = React.useState<boolean>(false)
  const [showAlchemy, setShowAlchemy] = React.useState<boolean>(false)

  // Resync drafts from the persisted store every time the dialog re-opens
  // (so a cancelled edit doesn't bleed into the next session).
  const prevOpenRef = React.useRef<boolean>(open)
  React.useEffect(() => {
    if (open && !prevOpenRef.current) {
      setLocalMoralis(apiKey)
      setLocalAlchemy(alchemyApiKey)
      setShowMoralis(false)
      setShowAlchemy(false)
    }
    prevOpenRef.current = open
  }, [open, apiKey, alchemyApiKey])

  const trimmedMoralis = localMoralis.trim()
  const canSave = trimmedMoralis.length > 0

  const closeDialog = React.useCallback((): void => {
    if (!isControlled) setApiKeyDialogOpen(false)
    props.onOpenChange?.(false)
  }, [isControlled, setApiKeyDialogOpen, props])

  const handleOpenChange = (next: boolean): void => {
    if (!next && moralisRequired) {
      // Hard-block dismiss until at least the Moralis key is saved.
      return
    }
    if (!isControlled) setApiKeyDialogOpen(next)
    props.onOpenChange?.(next)
  }

  const handleSave = (): void => {
    if (!canSave) return
    const moralisTrimmed = localMoralis.trim()
    const alchemyTrimmed = localAlchemy.trim()
    const hadAlchemy = alchemyApiKey.trim().length > 0
    const willHaveAlchemy = alchemyTrimmed.length > 0

    setApiKey(moralisTrimmed)
    if (willHaveAlchemy) {
      setAlchemyApiKey(alchemyTrimmed)
    } else if (hadAlchemy) {
      clearAlchemyApiKey()
    }

    if (willHaveAlchemy && !hadAlchemy) {
      toast.success('API keys saved — ZKsync Era enabled')
    } else if (!willHaveAlchemy && hadAlchemy) {
      toast.success('Moralis key saved (ZKsync disabled)')
    } else {
      toast.success('API keys saved')
    }

    closeDialog()
  }

  const handleClearMoralis = (): void => {
    clearApiKey()
    setLocalMoralis('')
  }

  const handleClearAlchemy = (): void => {
    clearAlchemyApiKey()
    setLocalAlchemy('')
  }

  const guardDismiss = (e: Event): void => {
    if (moralisRequired) e.preventDefault()
  }

  const hasSavedMoralis = apiKey.length > 0
  const hasSavedAlchemy = alchemyApiKey.length > 0

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!moralisRequired}
        onEscapeKeyDown={guardDismiss}
        onInteractOutside={guardDismiss}
        onPointerDownOutside={guardDismiss}
      >
        <DialogHeader>
          <DialogTitle>API Keys</DialogTitle>
          <DialogDescription>
            Enter your provider keys to start checking wallets.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <ApiKeyField
            id="moralis-api-key"
            label="Moralis API Key"
            required
            placeholder="moralis_..."
            helper="Used for Ethereum, Polygon, BSC, Arbitrum, Base, Optimism, and 14 other chains."
            value={localMoralis}
            onChange={setLocalMoralis}
            show={showMoralis}
            onToggleShow={() => setShowMoralis((v) => !v)}
            providerUrl="https://admin.moralis.com"
            providerLinkLabel="Get a free key at admin.moralis.com"
            onClear={hasSavedMoralis ? handleClearMoralis : undefined}
          />

          <Separator />

          <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-300">
            <Info
              className="mt-0.5 h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            />
            <span>
              ZKsync Era is fetched via Alchemy. Without an Alchemy key, ZKsync
              wallets simply show empty — everything else still works.
            </span>
          </div>

          <ApiKeyField
            id="alchemy-api-key"
            label="Alchemy API Key"
            optional
            placeholder="alch_..."
            helper="Used only for ZKsync Era. Without it, ZKsync wallets show empty."
            value={localAlchemy}
            onChange={setLocalAlchemy}
            show={showAlchemy}
            onToggleShow={() => setShowAlchemy((v) => !v)}
            providerUrl="https://dashboard.alchemy.com"
            providerLinkLabel="Get a free key at dashboard.alchemy.com"
            onClear={hasSavedAlchemy ? handleClearAlchemy : undefined}
          />
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            disabled={moralisRequired}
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
 * user can edit keys after they've been saved.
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
  optional?: boolean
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
  optional,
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
        {optional && (
          <Badge variant="secondary" className="font-normal">
            Optional
          </Badge>
        )}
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
