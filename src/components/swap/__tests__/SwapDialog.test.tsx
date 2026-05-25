import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SwapDialog } from '@/components/swap/SwapDialog'
import type { NetworkData, TokenBalance, Wallet } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'
import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'
import { TooltipProvider } from '@/components/ui/tooltip'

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
  sendErc20Approval: vi.fn(),
  sendRawTransaction: vi.fn(),
  getErc20Allowance: vi.fn(),
  waitForReceipt: vi.fn(),
  humanizeViemError: (e: unknown) =>
    e instanceof Error ? e.message : String(e),
}))

vi.mock('@/lib/swapClient', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/swapClient')>(
      '@/lib/swapClient',
    )
  return {
    ...actual,
    getPrice: vi.fn(),
    getQuote: vi.fn(),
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

beforeEach(() => {
  localStorage.clear()
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: '',
    wallets: [],
  })
  useUiStore.setState({ apiKeyDialogOpen: false })
})

const OWNER = '0x1111111111111111111111111111111111111111'
const USDC_ADDR = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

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
  const usdc: TokenBalance = {
    symbol: 'USDC',
    name: 'USD Coin',
    amount: '100',
    amountRaw: '100000000',
    decimals: 6,
    usdValue: 100,
    usdPrice: 1,
    logo: null,
    contractAddress: USDC_ADDR,
    isNative: false,
    possibleSpam: false,
    verifiedContract: true,
  }
  const eth: NetworkData = {
    chainSlug: 'eth',
    chainName: 'Ethereum',
    chainHex: '0x1',
    tokens: [native, usdc],
    totalUsd: 3100,
  }
  return {
    address: OWNER,
    status: 'success',
    data: [eth],
    totalUsd: 3100,
    retryNonce: 0,
    canSign: true,
  }
}

function renderDialog(wallet: Wallet, onOpenChange?: (open: boolean) => void) {
  return render(
    <TooltipProvider>
      <SwapDialog
        wallet={wallet}
        open
        onOpenChange={onOpenChange ?? (() => {})}
      />
    </TooltipProvider>,
  )
}

describe('SwapDialog — 0x key gating', () => {
  it('shows the banner with "Add 0x API key" CTA when key is empty', () => {
    renderDialog(makeWallet())
    expect(screen.getByTestId('zerox-key-banner')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /add 0x api key/i }),
    ).toBeInTheDocument()
    // Form is hidden while banner is up.
    expect(screen.queryByLabelText(/^chain$/i)).toBeNull()
  })

  it('clicking the CTA opens the API-key dialog AND closes the SwapDialog', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn<(open: boolean) => void>()
    renderDialog(makeWallet(), onOpenChange)

    await user.click(
      screen.getByRole('button', { name: /add 0x api key/i }),
    )

    expect(useUiStore.getState().apiKeyDialogOpen).toBe(true)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('hides the banner and renders SwapForm once a key is set', () => {
    useWalletStore.setState({ zeroExApiKey: 'zx-key' })
    renderDialog(makeWallet())
    expect(screen.queryByTestId('zerox-key-banner')).toBeNull()
    expect(screen.getByLabelText(/^chain$/i)).toBeInTheDocument()
  })
})

describe('SwapDialog — shell', () => {
  it('renders heading + description', () => {
    renderDialog(makeWallet())
    expect(
      screen.getByRole('heading', { name: /^swap$/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/swap an erc-20 token/i)).toBeInTheDocument()
  })

  it('is hidden when open is false', () => {
    render(
      <TooltipProvider>
        <SwapDialog
          wallet={makeWallet()}
          open={false}
          onOpenChange={() => {}}
        />
      </TooltipProvider>,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
