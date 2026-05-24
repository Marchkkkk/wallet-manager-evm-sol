import { useState } from 'react'
import { TriangleAlert } from 'lucide-react'

import type { TokenBalance } from '@/types'
import { formatTokenAmount, formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

interface TokenRowProps {
  token: TokenBalance
  /**
   * When true and `token.possibleSpam` is also true, the row renders nothing.
   * Default false — spam rows are shown but visually subdued.
   */
  isSpamHidden?: boolean
}

/**
 * One token row inside a wallet's network section.
 *
 * Layout:
 *   [logo] [symbol / name]      [amount]
 *                                [usd]
 *
 * The logo `<img>` falls back to a circular initial-letter badge when
 * `token.logo` is null OR when the network image fails to load (`onError`).
 */
export function TokenRow({
  token,
  isSpamHidden = false,
}: TokenRowProps): React.ReactElement | null {
  const [imgFailed, setImgFailed] = useState(false)

  if (isSpamHidden && token.possibleSpam) return null

  const showFallback = token.logo === null || imgFailed
  const initial = (token.symbol.charAt(0) || '?').toUpperCase()

  return (
    <div
      data-testid="token-row"
      className={cn(
        'flex items-center gap-3 px-3 py-2 rounded-md transition-colors',
        'hover:bg-muted/30',
        token.possibleSpam && 'opacity-60',
      )}
    >
      {/* Logo / fallback */}
      {showFallback ? (
        <span
          aria-hidden="true"
          className="h-6 w-6 shrink-0 rounded-full bg-muted text-muted-foreground flex items-center justify-center text-xs font-medium"
        >
          {initial}
        </span>
      ) : (
        <img
          src={token.logo ?? undefined}
          alt={token.symbol}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="h-6 w-6 shrink-0 rounded-full bg-muted object-cover"
        />
      )}

      {/* Symbol / name */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-sm truncate">{token.symbol}</span>
          {token.isNative ? (
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
              Native
            </Badge>
          ) : null}
          {token.possibleSpam ? (
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild>
                <span
                  className="inline-flex items-center text-yellow-600 dark:text-yellow-400"
                  aria-label="Possible spam token"
                >
                  <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </TooltipTrigger>
              <TooltipContent side="top">Possible spam</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <div className="text-xs text-muted-foreground truncate">
          {token.name}
        </div>
      </div>

      {/* Amount / USD */}
      <div className="text-right shrink-0">
        <div className="text-sm tabular-nums">
          {formatTokenAmount(token.amount)}
        </div>
        <div className="text-xs text-muted-foreground tabular-nums">
          {formatUsd(token.usdValue)}
        </div>
      </div>
    </div>
  )
}
