import * as React from 'react'

import { WalletInput } from '@/components/left/WalletInput'
import { WalletList } from '@/components/left/WalletList'

/**
 * Three-column app shell — left rail.
 *
 * Sticky title + bulk-input pad on top, scrollable wallet roster below.
 * Designed to fill its grid column (`h-full`) and survive being given
 * a tight `min-width`.
 */
export function LeftPanel(): React.ReactElement {
  return (
    <aside
      aria-label="Wallet rail"
      className="flex h-full min-w-0 flex-col gap-3 border-r border-border bg-background p-4"
    >
      <header className="sticky top-0 z-10 -mx-4 -mt-4 border-b border-border bg-background/95 px-4 pt-4 pb-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <h2 className="text-lg font-semibold tracking-tight">Wallets</h2>
      </header>

      <WalletInput />

      <WalletList />
    </aside>
  )
}
