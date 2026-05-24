import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Loading placeholder for `WalletCard`.
 *
 * Mirrors the real card's dimensions and rhythm (header with address + USD
 * total, two collapsed network sections with three token rows each) so the
 * transition to fetched data doesn't shift layout.
 */
export function WalletCardSkeleton(): React.ReactElement {
  return (
    <Card
      aria-busy="true"
      aria-label="Loading wallet"
      data-testid="wallet-card-skeleton"
    >
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-5 w-20" />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <NetworkSection rowWidths={[
          { name: 'w-24', amount: 'w-20', usd: 'w-16' },
          { name: 'w-20', amount: 'w-14', usd: 'w-12' },
          { name: 'w-28', amount: 'w-16', usd: 'w-14' },
        ]} />
        <NetworkSection rowWidths={[
          { name: 'w-24', amount: 'w-14', usd: 'w-16' },
          { name: 'w-16', amount: 'w-20', usd: 'w-12' },
          { name: 'w-24', amount: 'w-16', usd: 'w-14' },
        ]} />
      </CardContent>
    </Card>
  )
}

interface RowWidths {
  name: string
  amount: string
  usd: string
}

function NetworkSection({
  rowWidths,
}: {
  rowWidths: readonly RowWidths[]
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-4 w-14" />
      </div>
      <div className="flex flex-col gap-2">
        {rowWidths.map((w, i) => (
          <div key={i} className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Skeleton className="h-6 w-6 rounded-full shrink-0" />
              <Skeleton className={`h-4 ${w.name}`} />
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <Skeleton className={`h-4 ${w.amount}`} />
              <Skeleton className={`h-4 ${w.usd}`} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
