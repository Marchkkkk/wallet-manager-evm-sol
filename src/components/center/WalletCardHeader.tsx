import type { Wallet } from '@/types'
import { formatUsd } from '@/lib/format'
import { AddressDisplay } from '@/components/shared/AddressDisplay'

interface WalletCardHeaderProps {
  wallet: Wallet
}

/**
 * Header for a `WalletCard`: address (left) and total USD (right).
 */
export function WalletCardHeader({
  wallet,
}: WalletCardHeaderProps): React.ReactElement {
  return (
    <div className="flex items-center justify-between gap-3">
      <AddressDisplay address={wallet.address} size="base" />
      <div className="text-lg font-semibold tabular-nums">
        {formatUsd(wallet.totalUsd)}
      </div>
    </div>
  )
}
