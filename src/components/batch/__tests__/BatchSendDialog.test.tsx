import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { BatchSendDialog } from '@/components/batch/BatchSendDialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { BatchableToken } from '@/hooks/useBatchableTokens'
import type { Address } from '@/types'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}))

vi.mock('@/hooks/useBatchableTokens', () => ({
  useBatchableTokens: vi.fn<() => BatchableToken[]>(),
}))

import { useBatchableTokens } from '@/hooks/useBatchableTokens'

const hookMock = vi.mocked(useBatchableTokens)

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
  const proto = window.HTMLElement.prototype as unknown as {
    hasPointerCapture?: (id: number) => boolean
    releasePointerCapture?: (id: number) => void
    setPointerCapture?: (id: number) => void
    scrollIntoView?: () => void
  }
  if (typeof proto.hasPointerCapture !== 'function') {
    proto.hasPointerCapture = () => false
  }
  if (typeof proto.releasePointerCapture !== 'function') {
    proto.releasePointerCapture = () => {}
  }
  if (typeof proto.setPointerCapture !== 'function') {
    proto.setPointerCapture = () => {}
  }
  if (typeof proto.scrollIntoView !== 'function') {
    proto.scrollIntoView = () => {}
  }
})

beforeEach(() => {
  hookMock.mockReset()
})

afterEach(() => {
  cleanup()
})

const USDT_ETH = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const HOLDER_A: Address = '0x1111111111111111111111111111111111111111'

function batchableUsdt(): BatchableToken {
  return {
    key: `eth:${USDT_ETH}`,
    chainSlug: 'eth',
    chainName: 'Ethereum',
    nativeSymbol: 'ETH',
    symbol: 'USDT',
    name: 'Tether USD',
    decimals: 6,
    logo: null,
    contractAddress: USDT_ETH,
    isNative: false,
    holders: [
      {
        walletAddress: HOLDER_A,
        amountRaw: '100000000',
        amount: '100',
        usdValue: 100,
        token: {
          symbol: 'USDT',
          name: 'Tether USD',
          amount: '100',
          amountRaw: '100000000',
          decimals: 6,
          usdValue: 100,
          usdPrice: 1,
          logo: null,
          contractAddress: USDT_ETH,
          isNative: false,
          possibleSpam: false,
          verifiedContract: true,
        },
      },
    ],
    totalAmount: '100',
    totalUsd: 100,
  }
}

function renderDialog(
  ui: React.ReactElement,
): ReturnType<typeof render> {
  return render(<TooltipProvider>{ui}</TooltipProvider>)
}

describe('BatchSendDialog', () => {
  it('is hidden when open is false', () => {
    hookMock.mockReturnValue([batchableUsdt()])
    renderDialog(<BatchSendDialog open={false} onOpenChange={() => {}} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders the dialog title and description when open', () => {
    hookMock.mockReturnValue([batchableUsdt()])
    renderDialog(<BatchSendDialog open onOpenChange={() => {}} />)
    expect(
      screen.getByRole('heading', { name: /batch send/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/sweep one token from all wallets/i),
    ).toBeInTheDocument()
  })

  it('shows the "FROM (multiple wallets)" hint instead of a SenderHeader', () => {
    hookMock.mockReturnValue([batchableUsdt()])
    renderDialog(<BatchSendDialog open onOpenChange={() => {}} />)
    expect(screen.getByText(/multiple wallets/i)).toBeInTheDocument()
  })

  it('mounts the BatchSendForm in the form step', () => {
    hookMock.mockReturnValue([batchableUsdt()])
    renderDialog(<BatchSendDialog open onOpenChange={() => {}} />)
    expect(screen.getByLabelText(/destination address/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^chain$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^token$/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /next: preview/i }),
    ).toBeInTheDocument()
  })

  it('renders the empty state inside the dialog when no tokens', () => {
    hookMock.mockReturnValue([])
    renderDialog(<BatchSendDialog open onOpenChange={() => {}} />)
    expect(screen.getByText(/no batchable tokens/i)).toBeInTheDocument()
  })
})
