import { useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'

import type { NetworkData, Wallet } from '@/types'
import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'
import {
  Card,
  CardContent,
  CardHeader,
} from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { WalletCardHeader } from '@/components/center/WalletCardHeader'
import { NetworkSection } from '@/components/center/NetworkSection'
import { SendDialog } from '@/components/send/SendDialog'
import { SwapDialog } from '@/components/swap/SwapDialog'

interface WalletCardProps {
  wallet: Wallet
}

/** Canonical aggregation key used by `useAggregatedData`. */
function tokenKey(symbol: string, name: string, decimals: number): string {
  return `${symbol.toLowerCase()}|${name.toLowerCase()}|${decimals}`
}

/**
 * Wallet card with three faces (always topped by `WalletCardHeader` so the
 * Refresh affordance is reachable on every state):
 *   - `pending` / `loading` → body skeleton placeholder
 *   - `error`               → body error message + prominent Retry button
 *   - `success`             → body filtered/visible network sections
 *
 * Filters applied in the success path:
 *   1. `uiStore.disabledChains` — skip networks whose slug is disabled
 *   2. `uiStore.selectedTokenKey` — when non-null, keep only networks that
 *      contain the focused token (matched by aggregation key)
 *
 * The error face keeps its own large Retry button alongside the header's
 * compact Refresh — error is the one case where a more prominent CTA is
 * worth the duplication.
 */
export function WalletCard({ wallet }: WalletCardProps): React.ReactElement {
  const retryWallet = useWalletStore((s) => s.retryWallet)
  const disabledChains = useUiStore((s) => s.disabledChains)
  const selectedTokenKey = useUiStore((s) => s.selectedTokenKey)
  const hideZeroBalances = useUiStore((s) => s.hideZeroBalances)
  // Each WalletCard owns the open-state for its own Send/Swap dialogs.
  // Per the design decision, NO global uiStore field is used for either.
  const [sendOpen, setSendOpen] = useState<boolean>(false)
  const [swapOpen, setSwapOpen] = useState<boolean>(false)

  const visibleNetworks = useMemo<NetworkData[]>(() => {
    if (wallet.data === null) return []
    return wallet.data.filter((network) => {
      if (network.tokens.length === 0) return false
      if (disabledChains.has(network.chainSlug)) return false
      if (selectedTokenKey !== null) {
        const hasMatch = network.tokens.some(
          (t) => tokenKey(t.symbol, t.name, t.decimals) === selectedTokenKey,
        )
        if (!hasMatch) return false
      }
      return true
    })
  }, [wallet.data, disabledChains, selectedTokenKey])

  // -------------------------- pending / loading --------------------------
  if (wallet.status === 'pending' || wallet.status === 'loading') {
    return (
      <Card
        aria-busy="true"
        aria-label="Loading wallet"
        data-testid="wallet-card-skeleton"
      >
        <CardHeader>
          <WalletCardHeader wallet={wallet} />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <BodySkeleton
            rowWidths={[
              { name: 'w-24', amount: 'w-20', usd: 'w-16' },
              { name: 'w-20', amount: 'w-14', usd: 'w-12' },
              { name: 'w-28', amount: 'w-16', usd: 'w-14' },
            ]}
          />
          <BodySkeleton
            rowWidths={[
              { name: 'w-24', amount: 'w-14', usd: 'w-16' },
              { name: 'w-16', amount: 'w-20', usd: 'w-12' },
              { name: 'w-24', amount: 'w-16', usd: 'w-14' },
            ]}
          />
        </CardContent>
      </Card>
    )
  }

  // -------------------------- error --------------------------
  if (wallet.status === 'error') {
    return (
      <Card data-testid="wallet-card-error">
        <CardHeader>
          <WalletCardHeader wallet={wallet} />
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-destructive">
            {wallet.error ?? 'Failed to load wallet data.'}
          </p>
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => retryWallet(wallet.address)}
              aria-label={`Retry ${wallet.address}`}
            >
              <RotateCcw aria-hidden="true" />
              Retry
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  // -------------------------- success --------------------------
  // (data may still be null in degenerate cases — header handles that)
  return (
    <Card data-testid="wallet-card">
      <CardHeader>
        <WalletCardHeader
          wallet={wallet}
          onSendClick={() => {
            setSendOpen(true)
          }}
          onSwapClick={() => {
            setSwapOpen(true)
          }}
        />
      </CardHeader>
      <CardContent className="px-0">
        {visibleNetworks.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            No tokens matching current filters
          </p>
        ) : (
          visibleNetworks.map((network) => (
            <NetworkSection
              key={network.chainSlug}
              network={network}
              hideZero={hideZeroBalances}
            />
          ))
        )}
      </CardContent>
      {wallet.canSign && wallet.data !== null && (
        <>
          <SendDialog
            wallet={wallet}
            open={sendOpen}
            onOpenChange={setSendOpen}
          />
          <SwapDialog
            wallet={wallet}
            open={swapOpen}
            onOpenChange={setSwapOpen}
          />
        </>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Loading-skeleton sub-renderer
// ---------------------------------------------------------------------------

interface RowWidths {
  name: string
  amount: string
  usd: string
}

/**
 * Mirrors a single `NetworkSection`'s rhythm (chain row + 3 token rows) so
 * the transition from `pending`/`loading` → `success` doesn't shift layout.
 */
function BodySkeleton({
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
