import { ArrowUpDown, X } from 'lucide-react'

import type { SortBy } from '@/types'
import { useUiStore } from '@/stores/uiStore'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

interface SortOption {
  value: SortBy
  label: string
}

const SORT_OPTIONS: readonly SortOption[] = [
  { value: 'usd-desc', label: 'USD \u2193' },
  { value: 'usd-asc', label: 'USD \u2191' },
  { value: 'network', label: 'Network' },
  { value: 'token', label: 'Token' },
] as const

const SORT_LABEL: Record<SortBy, string> = {
  'usd-desc': 'USD \u2193',
  'usd-asc': 'USD \u2191',
  network: 'Network',
  token: 'Token',
}

/**
 * Top toolbar of the center panel.
 *
 *   [Sort ▾] [Clear token filter ✕]?           [Hide zero balances ⏼]
 */
export function CenterToolbar(): React.ReactElement {
  const sortBy = useUiStore((s) => s.sortBy)
  const setSortBy = useUiStore((s) => s.setSortBy)
  const hideZeroBalances = useUiStore((s) => s.hideZeroBalances)
  const setHideZeroBalances = useUiStore((s) => s.setHideZeroBalances)
  const selectedTokenKey = useUiStore((s) => s.selectedTokenKey)
  const selectToken = useUiStore((s) => s.selectToken)

  const switchId = 'center-toolbar-hide-zero'

  return (
    <div className="flex items-center justify-between gap-3 p-3 border-b border-border">
      <div className="flex items-center gap-2 min-w-0">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" aria-label="Sort options">
              <ArrowUpDown aria-hidden="true" />
              <span className="text-xs">Sort: {SORT_LABEL[sortBy]}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-36">
            {SORT_OPTIONS.map((opt) => (
              <DropdownMenuItem
                key={opt.value}
                onSelect={() => {
                  setSortBy(opt.value)
                }}
                data-selected={opt.value === sortBy ? '' : undefined}
                className="justify-between"
              >
                <span>{opt.label}</span>
                {opt.value === sortBy ? (
                  <span aria-hidden="true" className="text-muted-foreground">
                    {'\u2713'}
                  </span>
                ) : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {selectedTokenKey !== null ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              selectToken(null)
            }}
          >
            Clear token filter
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      <label
        htmlFor={switchId}
        className="flex items-center gap-2 text-sm text-muted-foreground select-none cursor-pointer"
      >
        <span>Hide zero balances</span>
        <Switch
          id={switchId}
          checked={hideZeroBalances}
          onCheckedChange={(v) => {
            setHideZeroBalances(v)
          }}
          aria-label="Hide zero balances"
        />
      </label>
    </div>
  )
}
