import { useUiStore } from '@/stores/uiStore'
import { useAggregatedData } from '@/hooks/useAggregatedData'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Pill-shaped chain filter chips driven by `useAggregatedData().chainsInUse`.
 *
 *   - Click a chip → toggles the chain in `uiStore.disabledChains`
 *   - Enabled chain → `secondary` variant
 *   - Disabled chain → `outline` variant + strike-through + muted text
 *
 * "Select all" / "Deselect all" act on the displayed-chains list only — they
 * do NOT enable/disable chains that aren't currently in use.
 *
 * Renders nothing when no success wallet contributes any chain data.
 */
export function NetworkFilterChips(): React.ReactElement | null {
  const { chainsInUse } = useAggregatedData()
  const disabledChains = useUiStore((s) => s.disabledChains)
  const toggleChain = useUiStore((s) => s.toggleChain)
  const selectAllChains = useUiStore((s) => s.selectAllChains)
  const deselectAllChains = useUiStore((s) => s.deselectAllChains)

  if (chainsInUse.length === 0) return null

  const allSlugs = chainsInUse.map((c) => c.slug)
  const allDisabled = allSlugs.every((s) => disabledChains.has(s))

  return (
    <div
      className="flex flex-wrap items-center gap-2"
      data-testid="network-filter-chips"
    >
      <Button
        variant="ghost"
        size="xs"
        onClick={() => {
          selectAllChains()
        }}
        disabled={disabledChains.size === 0}
      >
        Select all
      </Button>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => {
          deselectAllChains(allSlugs)
        }}
        disabled={allDisabled}
      >
        Deselect all
      </Button>

      {chainsInUse.map((chain) => {
        const isDisabled = disabledChains.has(chain.slug)
        return (
          <Badge
            key={chain.slug}
            asChild
            variant={isDisabled ? 'outline' : 'secondary'}
            className={cn(
              'cursor-pointer select-none transition-colors',
              isDisabled && 'text-muted-foreground line-through',
            )}
          >
            <button
              type="button"
              onClick={() => {
                toggleChain(chain.slug)
              }}
              aria-pressed={!isDisabled}
              aria-label={`Toggle ${chain.name}`}
            >
              {chain.name}
            </button>
          </Badge>
        )
      })}
    </div>
  )
}
