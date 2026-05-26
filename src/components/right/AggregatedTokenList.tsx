import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useAggregatedData } from '@/hooks/useAggregatedData'
import type { AggregatedToken } from '@/hooks/useAggregatedData'
import { useUiStore } from '@/stores/uiStore'
import { formatTokenAmount, formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'

const MAX_VISIBLE_CHAIN_BADGES = 3

/**
 * Vertical, scrollable list of aggregated tokens. Each row is a toggle:
 * clicking selects, clicking again deselects. The store's `selectedTokenKey`
 * drives the visually-distinct background.
 */
export function AggregatedTokenList(): React.ReactElement {
  const { tokens, filteredTokens } = useAggregatedData()
  const tokenSearch = useUiStore((s) => s.tokenSearch)
  const selectedTokenKey = useUiStore((s) => s.selectedTokenKey)
  const selectToken = useUiStore((s) => s.selectToken)

  if (filteredTokens.length === 0) {
    const hasSearch = tokenSearch.trim().length > 0
    const message = hasSearch
      ? 'No tokens match your search.'
      : tokens.length === 0
        ? 'No tokens yet. Check wallets to see your portfolio.'
        : 'No tokens to display.'
    return (
      <div className="flex-1 flex items-center justify-center px-6 py-12">
        <p className="text-muted-foreground text-sm text-center max-w-[220px]">
          {message}
        </p>
      </div>
    )
  }

  // Radix's ScrollArea Viewport wraps children in
  // <div style="min-width:100%; display:table">. That display:table makes
  // the wrapper grow to the WIDEST row's natural width (long token names →
  // 600px+) rather than honoring the 380px panel cap. So the right-aligned
  // amount/USD ends up PAST the visible viewport edge — invisible to the
  // user even though the row is rendered.
  //
  // Override: force display:block on the Radix inner wrapper. We do it via
  // the `data-slot` selector that lives on our shadcn ScrollArea Viewport
  // (see src/components/ui/scroll-area.tsx) so it stays scoped to THIS
  // ScrollArea instance, not Radix scroll areas globally.
  return (
    <ScrollArea className="flex-1 min-h-0 w-full [&_[data-slot=scroll-area-viewport]>div]:!block">
      <ul
        className="flex w-full min-w-0 flex-col py-1"
        role="listbox"
        aria-label="Aggregated tokens"
      >
        {filteredTokens.map((token) => (
          <TokenRow
            key={token.key}
            token={token}
            selected={selectedTokenKey === token.key}
            onClick={() => {
              selectToken(selectedTokenKey === token.key ? null : token.key)
            }}
          />
        ))}
      </ul>
    </ScrollArea>
  )
}

// ---------------------------------------------------------------------------
// Row
// ---------------------------------------------------------------------------

interface TokenRowProps {
  token: AggregatedToken
  selected: boolean
  onClick: () => void
}

function TokenRow({
  token,
  selected,
  onClick,
}: TokenRowProps): React.ReactElement {
  const visibleChains = token.chains.slice(0, MAX_VISIBLE_CHAIN_BADGES)
  const extraChainCount = token.chains.length - visibleChains.length

  return (
    <li className="w-full min-w-0">
      <button
        type="button"
        onClick={onClick}
        role="option"
        aria-selected={selected}
        className={cn(
          'group w-full min-w-0 flex items-start gap-3 px-3 py-2.5 cursor-pointer transition-colors text-left',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
          selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50',
        )}
      >
        <TokenLogo logo={token.logo} symbol={token.symbol} />

        <div className="flex-1 min-w-0">
          {/* Row 1: symbol (+ spam icon) | total amount */}
          <div className="flex items-baseline gap-2 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className="font-medium text-sm text-foreground truncate">
                {token.symbol || '—'}
              </span>
              {token.possibleSpam && (
                <Tooltip delayDuration={200}>
                  <TooltipTrigger asChild>
                    <span
                      className="inline-flex items-center text-amber-500 dark:text-amber-400 shrink-0"
                      aria-label="Possible spam token"
                    >
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    Possible spam token
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
            <span className="text-sm font-medium text-foreground tabular-nums shrink-0">
              {formatTokenAmount(token.totalAmount)}
            </span>
          </div>

          {/* Row 2: name | total USD */}
          <div className="mt-0.5 flex items-baseline gap-2 min-w-0">
            <p className="text-xs text-muted-foreground truncate flex-1">
              {token.name || ' '}
            </p>
            <span className="text-xs text-muted-foreground tabular-nums shrink-0">
              {formatUsd(token.totalUsd)}
            </span>
          </div>

          {/* Row 3: chain badges (wraps freely, doesn't compete with row 1) */}
          {token.chains.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {visibleChains.map((slug) => (
                <Badge
                  key={slug}
                  variant="outline"
                  className="text-[10px] h-4 px-1.5 font-normal leading-none"
                >
                  {chainShortName(slug)}
                </Badge>
              ))}
              {extraChainCount > 0 && (
                <Badge
                  variant="outline"
                  className="text-[10px] h-4 px-1.5 font-normal leading-none text-muted-foreground"
                >
                  +{extraChainCount}
                </Badge>
              )}
            </div>
          )}
        </div>
      </button>
    </li>
  )
}

// ---------------------------------------------------------------------------
// Logo + fallback
// ---------------------------------------------------------------------------

interface TokenLogoProps {
  logo: string | null
  symbol: string
}

/**
 * 32×32 round logo with a graceful fallback to a first-letter circle if either
 * (a) no logo URL exists, or (b) the image fails to load.
 */
function TokenLogo({ logo, symbol }: TokenLogoProps): React.ReactElement {
  const [failed, setFailed] = useState(false)
  const showFallback = logo === null || failed

  if (showFallback) {
    const letter =
      symbol.trim().charAt(0).toUpperCase() === ''
        ? '?'
        : symbol.trim().charAt(0).toUpperCase()
    return (
      <div
        className={cn(
          'h-8 w-8 rounded-full shrink-0 flex items-center justify-center',
          'bg-muted text-muted-foreground text-xs font-semibold select-none',
        )}
        aria-hidden="true"
      >
        {letter}
      </div>
    )
  }

  return (
    <img
      src={logo}
      alt=""
      loading="lazy"
      decoding="async"
      className="h-8 w-8 rounded-full shrink-0 object-cover bg-muted"
      onError={() => {
        setFailed(true)
      }}
    />
  )
}

// ---------------------------------------------------------------------------
// Chain abbreviation helper
// ---------------------------------------------------------------------------

/**
 * Human-readable short label for a chain slug, with hand-tuned overrides for
 * the chains where deterministic slicing produces ugly results
 * (e.g. `zksync-era → "ZkSync"` reads better than `"Zksy"`).
 */
const CHAIN_LABEL_OVERRIDES: Record<string, string> = {
  eth: 'ETH',
  polygon: 'POL',
  bsc: 'BNB',
  avalanche: 'AVAX',
  arbitrum: 'ARB',
  optimism: 'OP',
  base: 'Base',
  linea: 'Linea',
  gnosis: 'Gnosis',
  zora: 'Zora',
  'zksync-era': 'zkSync',
}

function chainShortName(slug: string): string {
  const override = CHAIN_LABEL_OVERRIDES[slug]
  if (override) return override
  const compact = slug.replace(/-/g, '')
  if (compact.length === 0) return '?'
  return compact.charAt(0).toUpperCase() + compact.slice(1, 4)
}
