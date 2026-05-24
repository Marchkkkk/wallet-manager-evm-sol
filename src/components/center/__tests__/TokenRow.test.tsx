import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import { TokenRow } from '@/components/center/TokenRow'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { TokenBalance } from '@/types'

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

afterEach(() => {
  cleanup()
})

function makeToken(overrides: Partial<TokenBalance> = {}): TokenBalance {
  return {
    symbol: 'USDC',
    name: 'USD Coin',
    amount: '1234.56',
    amountRaw: '1234560000',
    decimals: 6,
    usdValue: 1234.56,
    usdPrice: 1,
    logo: 'https://cdn.example/usdc.png',
    contractAddress: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
    isNative: false,
    possibleSpam: false,
    verifiedContract: true,
    ...overrides,
  }
}

function renderRow(token: TokenBalance, isSpamHidden = false) {
  return render(
    <TooltipProvider>
      <TokenRow token={token} isSpamHidden={isSpamHidden} />
    </TooltipProvider>,
  )
}

describe('TokenRow', () => {
  it('renders symbol, name, amount and USD value', () => {
    renderRow(makeToken())
    expect(screen.getByText('USDC')).toBeInTheDocument()
    expect(screen.getByText('USD Coin')).toBeInTheDocument()
    expect(screen.getByText('1,234.56')).toBeInTheDocument()
    expect(screen.getByText('$1,234.56')).toBeInTheDocument()
  })

  it('renders the logo image when logo is provided', () => {
    renderRow(makeToken())
    const img = screen.getByRole('img', { name: 'USDC' })
    expect(img).toHaveAttribute('src', 'https://cdn.example/usdc.png')
  })

  it('shows the initial-letter fallback when logo is null', () => {
    renderRow(makeToken({ logo: null, symbol: 'ABC' }))
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText('A')).toBeInTheDocument()
  })

  it('switches to the fallback when the image fails to load', () => {
    renderRow(makeToken({ symbol: 'XYZ' }))
    const img = screen.getByRole('img', { name: 'XYZ' })
    fireEvent.error(img)
    // <img> is gone; fallback rendered
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText('X')).toBeInTheDocument()
  })

  it('applies opacity-60 when the token is possibleSpam', () => {
    renderRow(makeToken({ possibleSpam: true }))
    const row = screen.getByTestId('token-row')
    expect(row.className).toMatch(/opacity-60/)
  })

  it('renders a Possible spam aria-label when possibleSpam is true', () => {
    renderRow(makeToken({ possibleSpam: true }))
    expect(
      screen.getByLabelText('Possible spam token'),
    ).toBeInTheDocument()
  })

  it('renders the "Native" badge when the token is native', () => {
    renderRow(makeToken({ isNative: true, symbol: 'ETH', name: 'Ethereum' }))
    expect(screen.getByText('Native')).toBeInTheDocument()
  })

  it('renders nothing when isSpamHidden is true and the token is spam', () => {
    const { container } = renderRow(
      makeToken({ possibleSpam: true }),
      true,
    )
    expect(container.firstChild).toBeNull()
  })
})
