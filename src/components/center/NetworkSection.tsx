import type { NetworkData } from '@/types'
import { formatUsd } from '@/lib/format'
import { TokenRow } from '@/components/center/TokenRow'

interface NetworkSectionProps {
  network: NetworkData
  /** When true, tokens with `amountRaw === '0'` are filtered out. */
  hideZero: boolean
}

/**
 * One chain's section inside a `WalletCard`.
 *
 * Renders a small header (dot + chain name + chain USD total) and the chain's
 * tokens, sorted by `usdValue` desc. When `hideZero` is true, zero-amount
 * tokens are filtered out, and an empty section returns `null` so it doesn't
 * render an awkward bare header.
 */
export function NetworkSection({
  network,
  hideZero,
}: NetworkSectionProps): React.ReactElement | null {
  const tokens = network.tokens
    .filter((t) => !hideZero || t.amountRaw !== '0')
    .slice()
    .sort((a, b) => b.usdValue - a.usdValue)

  if (hideZero && tokens.length === 0) return null

  return (
    <section
      data-testid="network-section"
      data-chain={network.chainSlug}
      className="px-2 py-2 space-y-1"
    >
      <header className="flex items-center justify-between px-3 pb-1">
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full bg-muted-foreground/60 shrink-0"
          />
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground truncate">
            {network.chainName}
          </span>
        </div>
        <span className="text-xs font-medium tabular-nums text-muted-foreground">
          {formatUsd(network.totalUsd)}
        </span>
      </header>

      <div className="space-y-0.5">
        {tokens.map((token) => (
          <TokenRow
            key={`${token.contractAddress}-${token.symbol}-${token.decimals}`}
            token={token}
          />
        ))}
      </div>
    </section>
  )
}
