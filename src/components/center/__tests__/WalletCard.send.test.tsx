import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { WalletCard } from '@/components/center/WalletCard'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NetworkData, TokenBalance, Wallet } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'
import { useWalletStore } from '@/stores/walletStore'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}))

vi.mock('@/lib/txSender', () => ({
  simulateNativeSend: vi.fn(),
  simulateErc20Send: vi.fn(),
  estimateGasFee: vi.fn(),
  sendNative: vi.fn(),
  sendErc20: vi.fn(),
  waitForReceipt: vi.fn(),
  humanizeViemError: (e: unknown) =>
    e instanceof Error ? e.message : String(e),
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
  localStorage.clear()
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: '',
    wallets: [],
  })
})

afterEach(() => {
  cleanup()
})

const OWNER = '0x1111111111111111111111111111111111111111' as const

function makeWallet(overrides: Partial<Wallet> = {}): Wallet {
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
    ...overrides,
  }
}

describe('WalletCard — Send dialog wiring', () => {
  it('opens the Send dialog when the Send button is clicked', async () => {
    const user = userEvent.setup()
    render(
      <TooltipProvider>
        <WalletCard wallet={makeWallet()} />
      </TooltipProvider>,
    )

    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(
      screen.getByRole('button', { name: /^send from/i }),
    )
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
    expect(
      screen.getByRole('heading', { name: /^send$/i }),
    ).toBeInTheDocument()
  })

  it('does not mount a SendDialog when wallet is not signable', () => {
    render(
      <TooltipProvider>
        <WalletCard wallet={makeWallet({ canSign: false })} />
      </TooltipProvider>,
    )
    expect(
      screen.queryByRole('button', { name: /^send from/i }),
    ).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
