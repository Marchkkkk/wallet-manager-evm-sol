import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react'
import { toast } from 'sonner'

import { AddressDisplay } from '@/components/shared/AddressDisplay'
import { WalletCardSkeleton } from '@/components/shared/WalletCardSkeleton'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Address } from '@/types'

const FULL: Address = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
// Default head=6, tail=4 → first 6 chars '0xd8dA' + ellipsis + last 4 '6045'
const SHORTENED = '0xd8dA\u20266045'

function renderAD(props?: Partial<Parameters<typeof AddressDisplay>[0]>) {
  return render(
    <TooltipProvider>
      <AddressDisplay address={FULL} {...props} />
    </TooltipProvider>,
  )
}

// Radix Tooltip uses ResizeObserver internally; jsdom doesn't ship one.
beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver =
      ResizeObserverStub as unknown as typeof ResizeObserver
  }
})

// JSDOM 25+ ships its own navigator.clipboard; spy on its writeText rather
// than redefining the (often non-configurable) clipboard property.
let writeSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  if (!navigator.clipboard) {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.resolve() },
    })
  }
  writeSpy = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('AddressDisplay', () => {
  it('renders the shortened address', () => {
    renderAD()
    expect(screen.getByText(SHORTENED)).toBeInTheDocument()
  })

  it('shows the full address inside a tooltip on focus', async () => {
    renderAD()
    const trigger = screen.getByRole('button', {
      name: /Copy address 0xd8dA6BF/i,
    })
    trigger.focus()
    await waitFor(() => {
      const matches = screen.getAllByText(FULL)
      expect(matches.length).toBeGreaterThan(0)
    })
  })

  it('clicking the address triggers clipboard write + success toast', async () => {
    const toastSpy = vi.spyOn(toast, 'success')
    renderAD()
    fireEvent.click(
      screen.getByRole('button', { name: /Copy address 0xd8dA6BF/i }),
    )
    await waitFor(() => {
      expect(writeSpy).toHaveBeenCalledWith(FULL)
      expect(toastSpy).toHaveBeenCalledWith('Address copied')
    })
  })

  it('clicking the copy icon button also copies', async () => {
    const toastSpy = vi.spyOn(toast, 'success')
    renderAD()
    const iconBtn = screen.getByRole('button', { name: 'Copy address' })
    fireEvent.click(iconBtn)
    await waitFor(() => {
      expect(writeSpy).toHaveBeenCalledWith(FULL)
      expect(toastSpy).toHaveBeenCalledWith('Address copied')
    })
  })

  it('hides the copy icon button when showCopy=false', () => {
    renderAD({ showCopy: false })
    expect(
      screen.queryByRole('button', { name: 'Copy address' }),
    ).toBeNull()
    expect(
      screen.getByRole('button', { name: /Copy address 0xd8dA6BF/i }),
    ).toBeInTheDocument()
  })

  it('shows error toast when clipboard write fails', async () => {
    const errSpy = vi.spyOn(toast, 'error')
    writeSpy.mockRejectedValueOnce(new Error('denied'))
    renderAD()
    fireEvent.click(
      screen.getByRole('button', { name: /Copy address 0xd8dA6BF/i }),
    )
    await waitFor(() => {
      expect(errSpy).toHaveBeenCalledWith('Failed to copy address')
    })
  })

  it('respects custom head/tail truncation', () => {
    // head=4 → '0xd8', tail=4 → '6045'
    renderAD({ head: 4, tail: 4 })
    expect(screen.getByText('0xd8\u20266045')).toBeInTheDocument()
  })
})

describe('WalletCardSkeleton', () => {
  it('renders without crashing', () => {
    render(<WalletCardSkeleton />)
    expect(screen.getByTestId('wallet-card-skeleton')).toBeInTheDocument()
  })
})
