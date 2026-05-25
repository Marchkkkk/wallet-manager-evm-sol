import * as React from 'react'
import { Key, Loader2, RefreshCw, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'

import { AddressDisplay } from '@/components/shared/AddressDisplay'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useWalletStore } from '@/stores/walletStore'
import type { Address, Wallet, WalletStatus } from '@/types'

/**
 * Vertical, scrollable wallet roster.
 *
 * Each row surfaces:
 *  - a status dot (pending / loading / success / error)
 *  - the truncated, copyable EIP-55 address
 *  - retry (errors only) + remove controls
 *
 * Footer shows a "Clear all" affordance and the live row count. Renders an
 * empty-state hint when the store has zero wallets.
 */
export function WalletList(): React.ReactElement {
  const wallets = useWalletStore((s) => s.wallets)
  const removeWallet = useWalletStore((s) => s.removeWallet)
  const clearAllWallets = useWalletStore((s) => s.clearAllWallets)
  const retryWallet = useWalletStore((s) => s.retryWallet)

  const count = wallets.length
  const isEmpty = count === 0

  const handleClearAll = (): void => {
    if (count === 0) return
    clearAllWallets()
    toast.success(
      count === 1 ? 'Removed 1 wallet' : `Removed ${String(count)} wallets`,
    )
  }

  if (isEmpty) {
    return (
      <div className="flex flex-1 flex-col">
        <p className="px-1 text-xs text-muted-foreground" aria-live="polite">
          0 wallets
        </p>
        <div className="flex flex-1 items-center justify-center px-4 py-8">
          <p className="text-center text-sm text-muted-foreground">
            No wallets yet. Paste addresses above.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col gap-2">
      <p className="px-1 text-xs text-muted-foreground" aria-live="polite">
        {count === 1 ? '1 wallet' : `${String(count)} wallets`}
      </p>

      <ScrollArea className="flex-1 min-h-0 -mx-1">
        <ul className="flex flex-col" role="list">
          {wallets.map((w) => (
            <WalletRow
              key={w.address}
              wallet={w}
              onRemove={removeWallet}
              onRetry={retryWallet}
            />
          ))}
        </ul>
      </ScrollArea>

      <Separator />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={handleClearAll}
        className="self-start text-destructive hover:text-destructive hover:bg-destructive/10"
      >
        <Trash2 aria-hidden="true" />
        Clear all
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Row
// ---------------------------------------------------------------------------

interface WalletRowProps {
  wallet: Wallet
  onRemove: (address: Address) => void
  onRetry: (address: Address) => void
}

function WalletRow({
  wallet,
  onRemove,
  onRetry,
}: WalletRowProps): React.ReactElement {
  const { address, status, canSign } = wallet
  const isError = status === 'error'

  return (
    <li
      data-testid="wallet-row"
      data-status={status}
      data-can-sign={canSign ? 'true' : 'false'}
      className={cn(
        'group/row flex items-center gap-2 rounded-md px-3 py-2',
        'transition-colors hover:bg-muted/50',
      )}
    >
      <StatusDot status={status} />
      {canSign && <SignableBadge />}

      <div className="min-w-0 flex-1">
        <AddressDisplay address={address} size="sm" />
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {isError && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              onRetry(address)
            }}
            aria-label={`Retry ${address}`}
            title="Retry"
          >
            <RefreshCw aria-hidden="true" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => {
            onRemove(address)
          }}
          aria-label={`Remove ${address}`}
          title="Remove"
        >
          <X aria-hidden="true" />
        </Button>
      </div>
    </li>
  )
}

// ---------------------------------------------------------------------------
// Status dot
// ---------------------------------------------------------------------------

interface StatusDotProps {
  status: WalletStatus
}

const STATUS_DOT_CLASS: Record<WalletStatus, string> = {
  pending: 'bg-yellow-500/80 ring-1 ring-yellow-500/30',
  loading: 'bg-yellow-500/80 ring-1 ring-yellow-500/30',
  success: 'bg-emerald-500 ring-1 ring-emerald-500/30',
  error: 'bg-rose-500 ring-1 ring-rose-500/30',
}

const STATUS_LABEL: Record<WalletStatus, string> = {
  pending: 'Pending',
  loading: 'Loading',
  success: 'Success',
  error: 'Error',
}

// ---------------------------------------------------------------------------
// Signable badge — shown when the wallet's private key is in the pkVault.
// ---------------------------------------------------------------------------

function SignableBadge(): React.ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-testid="signable-badge"
          aria-label="Signable (private key in memory)"
          className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm text-emerald-500/90"
        >
          <Key aria-hidden="true" className="h-3 w-3" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">
        Signable (private key in memory)
      </TooltipContent>
    </Tooltip>
  )
}

function StatusDot({ status }: StatusDotProps): React.ReactElement {
  return (
    <span
      data-testid="status-dot"
      data-status={status}
      role="status"
      aria-label={STATUS_LABEL[status]}
      className="relative inline-flex h-3 w-3 shrink-0 items-center justify-center"
    >
      <span
        className={cn(
          'h-2 w-2 rounded-full transition-colors',
          STATUS_DOT_CLASS[status],
        )}
      />
      {status === 'loading' && (
        <Loader2
          aria-hidden="true"
          className="absolute h-3 w-3 animate-spin text-yellow-500"
        />
      )}
    </span>
  )
}
