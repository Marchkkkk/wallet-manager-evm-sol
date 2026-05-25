import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { SenderHeader } from '@/components/send/SenderHeader'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Wallet } from '@/types'
import { shortAddress } from '@/lib/shortAddress'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}))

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

afterEach(() => {
  cleanup()
})

const OWNER = '0x1111111111111111111111111111111111111111' as const

function makeWallet(overrides: Partial<Wallet> = {}): Wallet {
  return {
    address: OWNER,
    status: 'success',
    data: [],
    totalUsd: 1234.56,
    retryNonce: 0,
    canSign: true,
    ...overrides,
  }
}

function renderHeader(wallet: Wallet) {
  return render(
    <TooltipProvider>
      <SenderHeader wallet={wallet} />
    </TooltipProvider>,
  )
}

describe('SenderHeader', () => {
  it('renders the shortened address and the "From" caption', () => {
    renderHeader(makeWallet())
    // "From" caption present.
    expect(screen.getByText(/^from$/i)).toBeInTheDocument()
    // Shortened address (via AddressDisplay) present.
    expect(
      screen.getByRole('button', { name: /^copy address 0x1111/i }),
    ).toHaveTextContent(shortAddress(OWNER))
  })

  it('renders the wallet totalUsd via formatUsd', () => {
    renderHeader(makeWallet({ totalUsd: 1234.56 }))
    expect(screen.getByText('$1,234.56')).toBeInTheDocument()
  })

  it('renders correctly for a wallet with totalUsd = 0', () => {
    renderHeader(makeWallet({ totalUsd: 0 }))
    // formatUsd(0) → "$0.00"
    expect(screen.getByText('$0.00')).toBeInTheDocument()
    expect(screen.getByText(/^from$/i)).toBeInTheDocument()
  })

  it('renders for a signable wallet (canSign: true) without any extra affordance', () => {
    renderHeader(makeWallet({ canSign: true, totalUsd: 42 }))
    expect(screen.getByText(/^from$/i)).toBeInTheDocument()
    expect(screen.getByText('$42.00')).toBeInTheDocument()
  })
})
