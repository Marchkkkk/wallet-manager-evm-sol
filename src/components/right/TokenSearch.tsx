import { Search, X } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { useUiStore } from '@/stores/uiStore'
import { cn } from '@/lib/utils'

/**
 * Free-text search input bound to `uiStore.tokenSearch`. Aggregation is reactive
 * via `useAggregatedData`, so simply mutating the store re-filters the list.
 *
 * The clear-button appears only while a query is present — that's also the
 * affordance that calls `setTokenSearch('')` to reset.
 */
export function TokenSearch(): React.ReactElement {
  const tokenSearch = useUiStore((s) => s.tokenSearch)
  const setTokenSearch = useUiStore((s) => s.setTokenSearch)

  const hasValue = tokenSearch.length > 0

  return (
    <div className="relative">
      <Search
        className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none"
        aria-hidden="true"
      />
      <Input
        type="search"
        placeholder="Search tokens..."
        value={tokenSearch}
        onChange={(e) => {
          setTokenSearch(e.target.value)
        }}
        aria-label="Search tokens"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className={cn('h-9 pl-8', hasValue ? 'pr-8' : 'pr-2.5')}
      />
      {hasValue && (
        <button
          type="button"
          onClick={() => {
            setTokenSearch('')
          }}
          aria-label="Clear search"
          className={cn(
            'absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-6 w-6',
            'items-center justify-center rounded text-muted-foreground',
            'hover:text-foreground hover:bg-muted/60 transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          )}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
