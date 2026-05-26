import { X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { useUiStore } from '@/stores/uiStore'

import { AggregatedTokenList } from './AggregatedTokenList'
import { GrandTotal } from './GrandTotal'
import { TokenSearch } from './TokenSearch'

/**
 * Right column of the three-pane layout.
 *
 * Composition:
 *   ┌─ GrandTotal     (sticky-feeling header — always visible)
 *   ├─ Separator
 *   ├─ TokenSearch    (free-text filter, bound to uiStore)
 *   ├─ Clear filter?  (only when a token is currently selected)
 *   └─ AggregatedTokenList (fills remaining height, scrolls internally)
 */
export function RightPanel(): React.ReactElement {
  const selectedTokenKey = useUiStore((s) => s.selectedTokenKey)
  const selectToken = useUiStore((s) => s.selectToken)

  return (
    <aside
      className="flex h-full w-full min-w-0 flex-col overflow-hidden border-l border-border bg-background"
      aria-label="Portfolio summary"
    >
      <GrandTotal />
      <Separator />
      <div className="px-3 py-3 space-y-2">
        <TokenSearch />
        {selectedTokenKey !== null && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              selectToken(null)
            }}
            className="w-full justify-start text-xs text-muted-foreground hover:text-foreground"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            Clear token filter
          </Button>
        )}
      </div>
      <AggregatedTokenList />
    </aside>
  )
}
