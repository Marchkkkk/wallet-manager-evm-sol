import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SendDialog } from '@/components/send/SendDialog'
import type { NetworkData, TokenBalance, Wallet } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'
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
  waitForReceipt: vi.fn(),
  humanizeViemError: (e: unknown) =>
    e instanceof Error ? e.message : String(e),
}))

import {
  estimateGasFee,
  sendNative,
  simulateNativeSend,
  waitForReceipt,
} from '@/lib/txSender'
import { useWalletStore } from '@/stores/walletStore'

const simulateNativeMock = vi.mocked(simulateNativeSend)
const estimateGasMock = vi.mocked(estimateGasFee)
const sendNativeMock = vi.mocked(sendNative)
const waitForReceiptMock = vi.mocked(waitForReceipt)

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
  simulateNativeMock.mockReset()
  estimateGasMock.mockReset()
  sendNativeMock.mockReset()
  waitForReceiptMock.mockReset()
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

function renderDialog(
  ui: React.ReactElement,
): ReturnType<typeof render> {
  return render(<TooltipProvider>{ui}</TooltipProvider>)
}

describe('SendDialog', () => {
  it('renders SendForm in the form step when open', () => {
    const wallet = makeWallet()
    renderDialog(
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
    renderDialog(
      <SendDialog wallet={wallet} open={false} onOpenChange={() => {}} />,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('calls onOpenChange(false) when ESC is pressed in the form step', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet()
    const onOpenChange = vi.fn<(open: boolean) => void>()
    renderDialog(
      <SendDialog wallet={wallet} open onOpenChange={onOpenChange} />,
    )
    // Move focus away from any tooltip trigger that the dialog may have
    // auto-focused (the SenderHeader's address button is a tooltip
    // trigger; Escape on it dismisses the tooltip, not the dialog).
    screen.getByLabelText(/^recipient$/i).focus()
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })
  })

  it('shows the dialog title and description', () => {
    const wallet = makeWallet()
    renderDialog(
      <SendDialog wallet={wallet} open onOpenChange={() => {}} />,
    )
    expect(
      screen.getByRole('heading', { name: /^send$/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/sign and broadcast a transfer/i),
    ).toBeInTheDocument()
  })

  it('renders the SenderHeader (From caption + total USD) in the form step', () => {
    const wallet = makeWallet()
    renderDialog(
      <SendDialog wallet={wallet} open onOpenChange={() => {}} />,
    )
    // "From" caption — uppercase tracked text rendered by SenderHeader.
    // (Only one "From" exists in the form step; TransactionPreview is not
    // mounted yet.)
    expect(screen.getByText(/^from$/i)).toBeInTheDocument()
    // Total USD from the wallet ($3,000 per the fixture).
    expect(screen.getByText('$3,000.00')).toBeInTheDocument()
  })

  it('keeps the SenderHeader visible after advancing to the preview step', async () => {
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21000n })
    estimateGasMock.mockResolvedValue({
      gas: 21000n,
      totalWei: 21000n,
      mode: 'legacy',
      gasPrice: 1n,
    })

    const user = userEvent.setup()
    const wallet = makeWallet()
    renderDialog(
      <SendDialog wallet={wallet} open onOpenChange={() => {}} />,
    )

    const STRANGER = '0x2222222222222222222222222222222222222222'
    await user.type(screen.getByLabelText(/^recipient$/i), STRANGER)
    await user.type(screen.getByLabelText(/^amount$/i), '0.1')
    await user.click(
      screen.getByRole('button', { name: /next: preview/i }),
    )

    // Wait for the preview step (Confirm button is unique to that step).
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^confirm$/i }),
      ).toBeInTheDocument()
    })

    // In the preview step BOTH the SenderHeader and TransactionPreview
    // render their own "From" label — assert ≥1 (i.e. the SenderHeader is
    // still mounted). The wallet's total USD (rendered ONLY by
    // SenderHeader at this scope) is the disambiguator.
    expect(screen.getAllByText(/^from$/i).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('$3,000.00')).toBeInTheDocument()
  })
})

describe('SendDialog — dismiss-guard during broadcast', () => {
  it('blocks Escape while in the sending/pending status step', async () => {
    // Simulation succeeds so Confirm enables; broadcast hangs forever so the
    // status step stays in 'sending' / 'pending'.
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21000n })
    estimateGasMock.mockResolvedValue({
      gas: 21000n,
      totalWei: 21000n,
      mode: 'legacy',
      gasPrice: 1n,
    })
    sendNativeMock.mockReturnValue(new Promise(() => {}))
    waitForReceiptMock.mockReturnValue(new Promise(() => {}))

    const user = userEvent.setup()
    const wallet = makeWallet()
    const onOpenChange = vi.fn<(open: boolean) => void>()

    render(
      <TooltipProvider>
        <SendDialog wallet={wallet} open onOpenChange={onOpenChange} />
      </TooltipProvider>,
    )

    // Step 1: form. Fill in a recipient and amount, click Next.
    const STRANGER = '0x2222222222222222222222222222222222222222'
    await user.type(screen.getByLabelText(/^recipient$/i), STRANGER)
    await user.type(screen.getByLabelText(/^amount$/i), '0.1')
    await user.click(
      screen.getByRole('button', { name: /next: preview/i }),
    )

    // Step 2: preview — wait for Confirm to enable, then click.
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^confirm$/i }),
      ).toBeEnabled()
    })
    await user.click(screen.getByRole('button', { name: /^confirm$/i }))

    // Step 3: status, sending state — Escape must NOT close the dialog.
    await waitFor(() => {
      expect(
        screen.getByText(/signing and broadcasting|waiting for confirmation/i),
      ).toBeInTheDocument()
    })

    onOpenChange.mockClear()
    await user.keyboard('{Escape}')
    // onOpenChange(false) MUST NOT have fired while broadcast is in flight.
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
