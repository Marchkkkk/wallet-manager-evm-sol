import { ArrowLeftRight, Loader2, RotateCw, Send } from 'lucide-react'
import { toast } from 'sonner'

import type { Wallet } from '@/types'
import { formatUsd } from '@/lib/format'
import { shortAddress } from '@/lib/shortAddress'
import { useWalletStore } from '@/stores/walletStore'
import { AddressDisplay } from '@/components/shared/AddressDisplay'
import { Button } from '@/components/ui/button'

interface WalletCardHeaderProps {
  wallet: Wallet
  /**
   * Click handler for the inline Send button. When omitted (or when the
   * wallet isn't signable / fetched) the button is hidden — the parent
   * `WalletCard` decides whether to wire this up.
   */
  onSendClick?: () => void
  /**
   * Click handler for the inline Swap button. Same visibility rules as
   * `onSendClick`; per the design decision, NO further per-chain gating
   * happens here — the `SwapDialog` itself handles missing 0x key and
   * unsupported chains internally.
   */
  onSwapClick?: () => void
}

/**
 * Header for a `WalletCard`: address (left), action buttons + total USD
 * (right).
 *
 * Action buttons rendered:
 *   - Refresh — ALWAYS rendered, regardless of `canSign` or `status`.
 *     Disabled only while a fetch is already in flight (status='loading').
 *     Dispatches `retryWallet` on the wallet store.
 *   - Send / Swap — gated on `canSign`, `status === 'success'`, fetched
 *     `data`, AND the relevant click handler being wired up. The shared
 *     visibility rule lives here (not at the call site) so the buttons
 *     never flicker in/out as the wallet transitions through loading
 *     states.
 *
 * The total USD on the right is only meaningful once we've fetched a
 * portfolio, so it's hidden in `pending` / `loading` / `error` to avoid
 * the misleading "$0.00" flash.
 */
export function WalletCardHeader({
  wallet,
  onSendClick,
  onSwapClick,
}: WalletCardHeaderProps): React.ReactElement {
  const retryWallet = useWalletStore((s) => s.retryWallet)

  const isLoading = wallet.status === 'loading'
  const isSuccess = wallet.status === 'success' && wallet.data !== null

  const canShowSend = isSuccess && wallet.canSign && onSendClick !== undefined
  const canShowSwap = isSuccess && wallet.canSign && onSwapClick !== undefined

  const handleRefresh = (): void => {
    retryWallet(wallet.address)
    toast.info(`Refreshing ${shortAddress(wallet.address)}…`)
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <AddressDisplay address={wallet.address} size="base" />
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          onClick={handleRefresh}
          disabled={isLoading}
          aria-label="Refresh balances"
        >
          {isLoading ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <RotateCw aria-hidden="true" />
          )}
        </Button>
        {canShowSend && (
          <Button
            variant="outline"
            size="sm"
            onClick={onSendClick}
            aria-label={`Send from ${wallet.address}`}
          >
            <Send aria-hidden="true" />
            Send
          </Button>
        )}
        {canShowSwap && (
          <Button
            variant="outline"
            size="sm"
            onClick={onSwapClick}
            aria-label={`Swap from ${wallet.address}`}
          >
            <ArrowLeftRight aria-hidden="true" />
            Swap
          </Button>
        )}
        {isSuccess && (
          <div className="text-lg font-semibold tabular-nums">
            {formatUsd(wallet.totalUsd)}
          </div>
        )}
      </div>
    </div>
  )
}
