import { useMemo } from 'react'

import type { Wallet } from '@/types'
import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'
import { useAggregatedData } from '@/hooks/useAggregatedData'
import { ScrollArea } from '@/components/ui/scroll-area'
import { CenterToolbar } from '@/components/center/CenterToolbar'
import { NetworkFilterChips } from '@/components/center/NetworkFilterChips'
import { WalletCard } from '@/components/center/WalletCard'

/**
 * Center panel composition: toolbar → chain filter chips → scrollable list
 * of wallet cards.
 *
 * Sort + filter logic:
 *   - `usd-desc` / `usd-asc`: by `wallet.totalUsd`
 *   - `network`              : by address asc (chains already in source order
 *                              within each card)
 *   - `token`                : by address asc (tokens already sorted by USD
 *                              inside each `NetworkSection`)
 *   - When `selectedTokenKey` is non-null, only wallets contributing to that
 *     token (per `useAggregatedData().walletsByToken`) are shown.
 */
export function CenterPanel(): React.ReactElement {
  const wallets = useWalletStore((s) => s.wallets)
  const sortBy = useUiStore((s) => s.sortBy)
  const selectedTokenKey = useUiStore((s) => s.selectedTokenKey)
  const { walletsByToken } = useAggregatedData()

  const visibleWallets = useMemo<Wallet[]>(() => {
    let list = wallets
    if (selectedTokenKey !== null) {
      const allowed = walletsByToken.get(selectedTokenKey)
      if (allowed === undefined || allowed.length === 0) return []
      const allowedSet = new Set(allowed.map((a) => a.toLowerCase()))
      list = list.filter((w) => allowedSet.has(w.address.toLowerCase()))
    }

    const sorted = list.slice()
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'usd-desc':
          return b.totalUsd - a.totalUsd
        case 'usd-asc':
          return a.totalUsd - b.totalUsd
        case 'network':
        case 'token':
          return a.address.toLowerCase().localeCompare(b.address.toLowerCase())
      }
    })
    return sorted
  }, [wallets, sortBy, selectedTokenKey, walletsByToken])

  return (
    <div className="flex flex-col h-full bg-background">
      <CenterToolbar />
      <div className="px-3 py-2 border-b border-border">
        <NetworkFilterChips />
      </div>

      <ScrollArea className="flex-1 min-h-0">
        {wallets.length === 0 ? (
          <div className="p-6 text-muted-foreground text-center text-sm">
            Add wallets in the left panel to see balances.
          </div>
        ) : visibleWallets.length === 0 ? (
          <div className="p-6 text-muted-foreground text-center text-sm">
            No wallets match the current token filter.
          </div>
        ) : (
          <div className="space-y-3 p-3">
            {visibleWallets.map((w) => (
              <WalletCard key={w.address} wallet={w} />
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  )
}
