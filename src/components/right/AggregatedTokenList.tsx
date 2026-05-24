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

  return (
    <ScrollArea className="flex-1 min-h-0">
      <ul className="flex flex-col py-1" role="listbox" aria-label="Aggregated tokens">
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
    <li>
      <button
        type="button"
        onClick={onClick}
        role="option"
        aria-selected={selected}
        className={cn(
          'group w-full flex items-center gap-3 px-3 py-2.5 cursor-pointer transition-colors text-left',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50',
        )}
      >
        <TokenLogo logo={token.logo} symbol={token.symbol} />

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-medium text-sm text-foreground truncate">
              {token.symbol}
            </span>
            {token.possibleSpam && (
              <Tooltip delayDuration={200}>
                <TooltipTrigger asChild>
                  <span
                    className="inline-flex items-center text-amber-500 dark:text-amber-400"
                    aria-label="Possible spam token"
                  >
                    <AlertTriangle
                      className="h-3 w-3"
                      aria-hidden="true"
                    />
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top">
                  Possible spam token
                </TooltipContent>
              </Tooltip>
            )}
            <div className="flex items-center gap-1 ml-auto flex-wrap justify-end">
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
          </div>
          <p className="text-xs text-muted-foreground truncate mt-0.5">
            {token.name}
          </p>
        </div>

        <div className="flex flex-col items-end shrink-0">
          <span className="text-sm font-medium text-foreground tabular-nums">
            {formatTokenAmount(token.totalAmount)}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatUsd(token.totalUsd)}
          </span>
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
 * 3–4 char display abbreviation for a chain slug.
 *
 * Derived deterministically from the slug (strip hyphens, capitalise, take up
 * to four chars). Cheaper than a hand-curated mapping and self-maintains as
 * `CHAINS` grows. Examples: `eth → Eth`, `polygon → Poly`, `zksync-era → Zksy`.
 */
function chainShortName(slug: string): string {
  const compact = slug.replace(/-/g, '')
  if (compact.length === 0) return '?'
  return compact.charAt(0).toUpperCase() + compact.slice(1, 4)
}
