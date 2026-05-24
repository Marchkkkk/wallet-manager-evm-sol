import type { ReactNode } from 'react'

interface Props {
  left: ReactNode
  center: ReactNode
  right: ReactNode
}

/**
 * 3-column flex layout. Left ~320px, right ~380px, center fills remaining.
 * Each column is independently scrollable so the page never scrolls as a whole.
 */
export function ThreeColumnLayout({ left, center, right }: Props): React.ReactElement {
  return (
    <div className="flex h-full min-h-0 w-full">
      <aside className="hidden md:flex md:w-[320px] md:shrink-0 md:flex-col md:min-w-0 md:overflow-hidden">
        {left}
      </aside>
      <main className="flex-1 min-w-0 overflow-hidden">{center}</main>
      <aside className="hidden lg:flex lg:w-[380px] lg:shrink-0 lg:flex-col lg:min-w-0 lg:overflow-hidden">
        {right}
      </aside>
    </div>
  )
}
