import { useAggregatedData } from '@/hooks/useAggregatedData'
import { useWalletStore } from '@/stores/walletStore'
import { formatUsd } from '@/lib/format'

/**
 * Visually dominant portfolio-value readout shown at the top of the right panel.
 *
 * Pulls `grandTotalUsd` from `useAggregatedData` (already filter-aware) and a
 * minimal context line describing the number of contributing success wallets
 * plus chains in use, so a glance answers "what am I looking at?".
 */
export function GrandTotal(): React.ReactElement {
  const { grandTotalUsd, chainsInUse } = useAggregatedData()
  const successWalletCount = useWalletStore((s) =>
    s.wallets.reduce(
      (acc, w) => (w.status === 'success' && w.data !== null ? acc + 1 : acc),
      0,
    ),
  )

  const walletWord = successWalletCount === 1 ? 'wallet' : 'wallets'
  const chainWord = chainsInUse.length === 1 ? 'chain' : 'chains'

  return (
    <div className="px-4 py-6 space-y-1.5">
      <p className="text-xs text-muted-foreground uppercase tracking-wider">
        Total portfolio value
      </p>
      <p
        className="text-4xl font-bold text-foreground tabular-nums tracking-tight leading-none"
        aria-label={`Total portfolio value ${formatUsd(grandTotalUsd)}`}
      >
        {formatUsd(grandTotalUsd)}
      </p>
      <p className="text-xs text-muted-foreground tabular-nums">
        across {successWalletCount} {walletWord}, {chainsInUse.length}{' '}
        {chainWord}
      </p>
    </div>
  )
}
