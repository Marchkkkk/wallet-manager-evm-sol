import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { toast } from 'sonner'

import { shortAddress } from '@/lib/shortAddress'
import { cn } from '@/lib/utils'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type { Address } from '@/types'

type Size = 'xs' | 'sm' | 'base'

interface AddressDisplayProps {
  address: Address
  /** Truncation head (default 6) */
  head?: number
  /** Truncation tail (default 4) */
  tail?: number
  /** Optional className override for the wrapper */
  className?: string
  /** Show a copy icon button next to the address (default true) */
  showCopy?: boolean
  /** Font / sizing variant */
  size?: Size
}

const SIZE_TEXT: Record<Size, string> = {
  xs: 'text-xs',
  sm: 'text-sm',
  base: 'text-base',
}

/**
 * Re-usable EVM address display.
 *
 * Renders a monospace shortened address, a tooltip with the full checksummed
 * address on hover/focus, and a click-to-copy button. The address text itself
 * is also clickable to copy. Assumes a `<TooltipProvider>` is mounted higher
 * in the tree (e.g. at App root).
 */
export function AddressDisplay({
  address,
  head = 6,
  tail = 4,
  className,
  showCopy = true,
  size = 'sm',
}: AddressDisplayProps): React.ReactElement {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  const handleCopy = useCallback(async () => {
    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== 'function'
      ) {
        throw new Error('Clipboard API unavailable')
      }
      await navigator.clipboard.writeText(address)
      setCopied(true)
      toast.success('Address copied')
      if (timerRef.current !== null) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        setCopied(false)
        timerRef.current = null
      }, 1500)
    } catch {
      toast.error('Failed to copy address')
    }
  }, [address])

  const textSize = SIZE_TEXT[size]

  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5',
        textSize,
        className,
      )}
    >
      <Tooltip delayDuration={200}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={handleCopy}
            aria-label={`Copy address ${address}`}
            className={cn(
              'font-mono cursor-pointer rounded px-1 -mx-1 leading-none',
              'hover:bg-muted/50 transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            )}
          >
            {shortAddress(address, head, tail)}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="font-mono">
          {address}
        </TooltipContent>
      </Tooltip>
      {showCopy && (
        <button
          type="button"
          onClick={handleCopy}
          aria-label={copied ? 'Address copied' : 'Copy address'}
          className={cn(
            'inline-flex items-center justify-center rounded p-0.5',
            'text-muted-foreground hover:text-foreground transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          )}
        >
          {copied ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  )
}
