import { ArrowUpDown, X } from 'lucide-react'

import type { SortBy } from '@/types'
import { useUiStore } from '@/stores/uiStore'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
  const minUsdValue = useUiStore((s) => s.minUsdValue)
  const setMinUsdValue = useUiStore((s) => s.setMinUsdValue)

  const switchId = 'center-toolbar-hide-zero'
  const minUsdId = 'center-toolbar-min-usd'

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-3 border-b border-border">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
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

        <label
          htmlFor={minUsdId}
          className="flex items-center gap-1.5 text-xs text-muted-foreground select-none"
        >
          <span className="whitespace-nowrap">Min $</span>
          <div className="relative">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
            >
              $
            </span>
            <Input
              id={minUsdId}
              type="number"
              inputMode="decimal"
              min={0}
              step={0.01}
              value={minUsdValue === 0 ? '' : String(minUsdValue)}
              onChange={(e) => {
                const v = parseFloat(e.target.value)
                setMinUsdValue(Number.isFinite(v) ? v : 0)
              }}
              placeholder="0"
              className="h-8 w-24 pl-5 text-xs tabular-nums"
              aria-label="Minimum USD value"
            />
          </div>
          {minUsdValue > 0 ? (
            <button
              type="button"
              onClick={() => {
                setMinUsdValue(0)
              }}
              aria-label="Clear min USD filter"
              className="ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </label>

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
