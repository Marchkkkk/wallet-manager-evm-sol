import type { Wallet } from '@/types'
import { formatUsd } from '@/lib/format'
import { AddressDisplay } from '@/components/shared/AddressDisplay'

export interface SenderHeaderProps {
  /** The wallet whose tokens are about to be sent. */
  wallet: Wallet
}

/**
 * "From" header rendered at the top of {@link SendDialog} — visible across all
 * three steps (form / preview / status) so the user is never in doubt about
 * WHICH wallet is signing.
 *
 * Composition:
 *   - left:  small "From" caption + shortened, copy-on-click address
 *   - right: wallet's total USD (best portfolio signal we have without
 *            duplicating the per-token list)
 *
 * Purely presentational — no interactivity beyond the address copy button
 * that {@link AddressDisplay} already provides.
 */
export function SenderHeader({ wallet }: SenderHeaderProps): React.ReactElement {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-3 py-2">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-xs uppercase tracking-wide text-muted-foreground">
          From
        </span>
        <AddressDisplay address={wallet.address} size="sm" />
      </div>
      <span className="text-sm font-semibold tabular-nums">
        {formatUsd(wallet.totalUsd)}
      </span>
    </div>
  )
}
