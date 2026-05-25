import * as React from 'react'

import { WalletInput } from '@/components/left/WalletInput'
import { WalletList } from '@/components/left/WalletList'

/**
 * Three-column app shell — left rail.
 *
 * Layout (top → bottom):
 *   1. Sticky header ("Wallets")
 *   2. Scrollable wallet roster — flex-1, owns its own ScrollArea
 *   3. STICKY input pad — textarea + Check button — always pinned to the
 *      bottom of the column regardless of how many wallets are in the list
 *
 * The Check button stays visible at the bottom of the viewport because the
 * `WalletInput` container is `shrink-0` and sits at the end of the column;
 * only `WalletList` consumes the flex overflow.
 *
 * Designed to fill its grid column (`h-full min-h-0`) and survive being
 * given a tight `min-width`.
 */
export function LeftPanel(): React.ReactElement {
  return (
    <aside
      aria-label="Wallet rail"
      className="flex h-full min-h-0 min-w-0 flex-col border-r border-border bg-background"
    >
      <header className="shrink-0 border-b border-border bg-background/95 px-4 pt-4 pb-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <h2 className="text-lg font-semibold tracking-tight">Wallets</h2>
      </header>

      <div className="flex flex-1 min-h-0 flex-col overflow-hidden px-4 py-3">
        <WalletList />
      </div>

      <div className="shrink-0 border-t border-border bg-background px-4 pt-3 pb-4">
        <WalletInput />
      </div>
    </aside>
  )
}
