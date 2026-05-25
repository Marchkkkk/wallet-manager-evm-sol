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
import { AddressDisplay } from '@/components/shared/AddressDisplay'
import { WalletCardSkeleton } from '@/components/shared/WalletCardSkeleton'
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
 * Wallet card with three faces:
 *   - `pending` / `loading` → skeleton placeholder
 *   - `error`               → address header + error message + retry
 *   - `success`             → header + filtered/visible network sections
 *
 * Filters applied in the success path:
 *   1. `uiStore.disabledChains` — skip networks whose slug is disabled
 *   2. `uiStore.selectedTokenKey` — when non-null, keep only networks that
 *      contain the focused token (matched by aggregation key)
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

  if (wallet.status === 'pending' || wallet.status === 'loading') {
    return <WalletCardSkeleton />
  }

  if (wallet.status === 'error') {
    return (
      <Card data-testid="wallet-card-error">
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <AddressDisplay address={wallet.address} size="base" />
          <Button
            variant="outline"
            size="sm"
            onClick={() => retryWallet(wallet.address)}
            aria-label={`Retry ${wallet.address}`}
          >
            <RotateCcw aria-hidden="true" />
            Retry
          </Button>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-destructive">
            {wallet.error ?? 'Failed to load wallet data.'}
          </p>
        </CardContent>
      </Card>
    )
  }

  // status === 'success' (data may still be null in degenerate cases)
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
