import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SendDialog } from '@/components/send/SendDialog'
import type { NetworkData, TokenBalance, Wallet } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}))

vi.mock('@/lib/txSender', async () => {
  // Future commits exercise the simulate / send paths; for COMMIT 8 we just
  // stub so SendForm tests don't accidentally import a live RPC client.
  return {
    simulateNativeSend: vi.fn(),
    simulateErc20Send: vi.fn(),
    estimateGasFee: vi.fn(),
    sendNative: vi.fn(),
    sendErc20: vi.fn(),
    waitForReceipt: vi.fn(),
    humanizeViemError: (e: unknown) =>
      e instanceof Error ? e.message : String(e),
  }
})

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

afterEach(() => {
  cleanup()
})

const OWNER = '0x1111111111111111111111111111111111111111'

function makeWallet(): Wallet {
  const native: TokenBalance = {
    symbol: 'ETH',
    name: 'Ether',
    amount: '1',
    amountRaw: '1000000000000000000',
    decimals: 18,
    usdValue: 3000,
    usdPrice: 3000,
    logo: null,
    contractAddress: NATIVE_TOKEN_SENTINEL,
    isNative: true,
    possibleSpam: false,
    verifiedContract: true,
  }
  const eth: NetworkData = {
    chainSlug: 'eth',
    chainName: 'Ethereum',
    chainHex: '0x1',
    tokens: [native],
    totalUsd: 3000,
  }
  return {
    address: OWNER,
    status: 'success',
    data: [eth],
    totalUsd: 3000,
    retryNonce: 0,
    canSign: true,
  }
}

describe('SendDialog', () => {
  it('renders SendForm in the form step when open', () => {
    const wallet = makeWallet()
    render(
      <SendDialog wallet={wallet} open onOpenChange={() => {}} />,
    )
    expect(screen.getByLabelText(/^chain$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^recipient$/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /next: preview/i }),
    ).toBeInTheDocument()
  })

  it('is hidden when open is false', () => {
    const wallet = makeWallet()
    render(
      <SendDialog wallet={wallet} open={false} onOpenChange={() => {}} />,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('calls onOpenChange(false) when ESC is pressed in the form step', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet()
    const onOpenChange = vi.fn<(open: boolean) => void>()
    render(
      <SendDialog wallet={wallet} open onOpenChange={onOpenChange} />,
    )
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })
  })

  it('shows the dialog title and description', () => {
    const wallet = makeWallet()
    render(
      <SendDialog wallet={wallet} open onOpenChange={() => {}} />,
    )
    expect(
      screen.getByRole('heading', { name: /^send$/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/sign and broadcast a transfer/i),
    ).toBeInTheDocument()
  })
})
