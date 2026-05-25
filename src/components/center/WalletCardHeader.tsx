import { ArrowLeftRight, Send } from 'lucide-react'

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
  /**
   * Click handler for the inline Swap button. Same visibility rules as
   * `onSendClick`; per the design decision, NO further per-chain gating
   * happens here — the `SwapDialog` itself handles missing 0x key and
   * unsupported chains internally.
   */
  onSwapClick?: () => void
}

/**
 * Header for a `WalletCard`: address (left), optional Send/Swap buttons +
 * total USD (right).
 *
 * Both buttons share the same visibility rule: the wallet must be signable,
 * its balance fetch must have succeeded, and there must be token data to
 * work with. We gate on these here (not the call site) so the buttons never
 * flicker in/out as the wallet transitions through loading states.
 */
export function WalletCardHeader({
  wallet,
  onSendClick,
  onSwapClick,
}: WalletCardHeaderProps): React.ReactElement {
  const canSign =
    wallet.canSign &&
    wallet.status === 'success' &&
    wallet.data !== null

  const canShowSend = canSign && onSendClick !== undefined
  const canShowSwap = canSign && onSwapClick !== undefined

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
        <div className="text-lg font-semibold tabular-nums">
          {formatUsd(wallet.totalUsd)}
        </div>
      </div>
    </div>
  )
}
