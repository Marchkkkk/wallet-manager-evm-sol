import { Send } from 'lucide-react'

import type { Wallet } from '@/types'
import { formatUsd } from '@/lib/format'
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
}

/**
 * Header for a `WalletCard`: address (left), optional Send button + total
 * USD (right).
 *
 * The Send button is only rendered when:
 *   - The wallet was added with a private key (`canSign === true`)
 *   - Its balance fetch completed (`status === 'success'`)
 *   - We have token data (`data !== null`)
 *   - The caller supplied an `onSendClick` handler
 *
 * Visibility is decided here (not at the call site) so the button never
 * flickers in/out as the wallet transitions through loading states.
 */
export function WalletCardHeader({
  wallet,
  onSendClick,
}: WalletCardHeaderProps): React.ReactElement {
  const canShowSend =
    onSendClick !== undefined &&
    wallet.canSign &&
    wallet.status === 'success' &&
    wallet.data !== null

  return (
    <div className="flex items-center justify-between gap-3">
      <AddressDisplay address={wallet.address} size="base" />
      <div className="flex items-center gap-2">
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
        <div className="text-lg font-semibold tabular-nums">
          {formatUsd(wallet.totalUsd)}
        </div>
      </div>
    </div>
  )
}
