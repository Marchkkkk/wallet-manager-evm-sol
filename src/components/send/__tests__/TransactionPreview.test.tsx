import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { TransactionPreview } from '@/components/send/TransactionPreview'
import type { SendDraft } from '@/components/send/SendForm'
import type { NetworkData, TokenBalance, Wallet } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'
import { useWalletStore } from '@/stores/walletStore'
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
  simulateErc20Send,
  simulateNativeSend,
} from '@/lib/txSender'

const simulateNativeMock = vi.mocked(simulateNativeSend)
const simulateErc20Mock = vi.mocked(simulateErc20Send)
const estimateGasMock = vi.mocked(estimateGasFee)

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

beforeEach(() => {
  localStorage.clear()
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: '',
    wallets: [],
  })
  simulateNativeMock.mockReset()
  simulateErc20Mock.mockReset()
  estimateGasMock.mockReset()
})

afterEach(() => {
  cleanup()
})

const OWNER = '0x1111111111111111111111111111111111111111'
const STRANGER = '0x2222222222222222222222222222222222222222'
const USDC_ADDR = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

function makeNative(
  overrides: Partial<TokenBalance> = {},
): TokenBalance {
  return {
    symbol: 'ETH',
    name: 'Ether',
    amount: '1.5',
    amountRaw: '1500000000000000000',
    decimals: 18,
    usdValue: 4500,
    usdPrice: 3000,
    logo: null,
    contractAddress: NATIVE_TOKEN_SENTINEL,
    isNative: true,
    possibleSpam: false,
    verifiedContract: true,
    ...overrides,
  }
}

function makeUsdc(): TokenBalance {
  return {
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
}

function makeWallet(tokens: TokenBalance[]): Wallet {
  const eth: NetworkData = {
    chainSlug: 'eth',
    chainName: 'Ethereum',
    chainHex: '0x1',
    tokens,
    totalUsd: tokens.reduce((s, t) => s + t.usdValue, 0),
  }
  return {
    address: OWNER,
    status: 'success',
    data: [eth],
    totalUsd: eth.totalUsd,
    retryNonce: 0,
    canSign: true,
  }
}

function nativeDraft(amount = '0.5'): SendDraft {
  return {
    chainSlug: 'eth',
    tokenKey: `eth:${NATIVE_TOKEN_SENTINEL}`,
    recipient: STRANGER,
    amount,
  }
}

function erc20Draft(amount = '10'): SendDraft {
  return {
    chainSlug: 'eth',
    tokenKey: `eth:${USDC_ADDR.toLowerCase()}`,
    recipient: STRANGER,
    amount,
  }
}

function renderPreview(
  wallet: Wallet,
  draft: SendDraft,
  handlers: { onBack?: () => void; onConfirm?: () => void } = {},
) {
  return render(
    <TooltipProvider>
      <TransactionPreview
        wallet={wallet}
        draft={draft}
        onBack={handlers.onBack ?? (() => {})}
        onConfirm={handlers.onConfirm ?? (() => {})}
      />
    </TooltipProvider>,
  )
}

describe('TransactionPreview — rows', () => {
  it('renders From, To, Amount, Network fee and Estimated time rows', async () => {
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21000n })
    estimateGasMock.mockResolvedValue({
      gas: 21000n,
      totalWei: 21000n * 1_000_000_000n, // 21000 gwei = 0.000021 ETH
      maxFeePerGas: 1_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      mode: 'eip1559',
    })
    const wallet = makeWallet([makeNative()])
    renderPreview(wallet, nativeDraft())

    expect(screen.getByText(/^from$/i)).toBeInTheDocument()
    expect(screen.getByText(/^to$/i)).toBeInTheDocument()
    expect(screen.getByText(/^amount$/i)).toBeInTheDocument()
    expect(screen.getByText(/^network fee$/i)).toBeInTheDocument()
    expect(screen.getByText(/^estimated time$/i)).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByText(/transaction will succeed/i)).toBeInTheDocument()
    })
  })
})

describe('TransactionPreview — loading state', () => {
  it('shows "Simulating…" while simulation is pending, then resolves', async () => {
    let resolveSim: (v: { ok: true; gas: bigint }) => void = () => {}
    simulateNativeMock.mockReturnValue(
      new Promise((res) => {
        resolveSim = res
      }),
    )
    estimateGasMock.mockResolvedValue({
      gas: 21000n,
      totalWei: 21000n,
      mode: 'legacy',
      gasPrice: 1n,
    })
    const wallet = makeWallet([makeNative()])
    renderPreview(wallet, nativeDraft())

    expect(screen.getByText(/simulating/i)).toBeInTheDocument()
    // Confirm disabled while loading.
    expect(
      screen.getByRole('button', { name: /^confirm$/i }),
    ).toBeDisabled()

    resolveSim({ ok: true, gas: 21000n })

    await waitFor(() => {
      expect(screen.getByText(/transaction will succeed/i)).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^confirm$/i }),
      ).toBeEnabled()
    })
  })
})

describe('TransactionPreview — success state', () => {
  it('enables Confirm and shows the success indicator', async () => {
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21000n })
    estimateGasMock.mockResolvedValue({
      gas: 21000n,
      totalWei: 21000n,
      mode: 'legacy',
      gasPrice: 1n,
    })
    const wallet = makeWallet([makeNative()])
    renderPreview(wallet, nativeDraft())

    await waitFor(() => {
      expect(screen.getByText(/transaction will succeed/i)).toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: /^confirm$/i }),
    ).toBeEnabled()
  })
})

describe('TransactionPreview — failure state', () => {
  it('disables Confirm and shows the reason from simulation', async () => {
    simulateNativeMock.mockResolvedValue({
      ok: false,
      reason: 'insufficient funds for gas',
    })
    const wallet = makeWallet([makeNative()])
    renderPreview(wallet, nativeDraft())

    await waitFor(() => {
      expect(screen.getByText(/insufficient funds for gas/i)).toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: /^confirm$/i }),
    ).toBeDisabled()
    expect(estimateGasMock).not.toHaveBeenCalled()
  })

  it('shows the error message when estimateGasFee throws', async () => {
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21000n })
    estimateGasMock.mockRejectedValue(new Error('rpc offline'))
    const wallet = makeWallet([makeNative()])
    renderPreview(wallet, nativeDraft())

    await waitFor(() => {
      expect(screen.getByText(/rpc offline/i)).toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: /^confirm$/i }),
    ).toBeDisabled()
  })
})

describe('TransactionPreview — USD fee', () => {
  it('multiplies fee gas-token amount by native USD price for display', async () => {
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21000n })
    // totalWei = 1e15 = 0.001 ETH; native usdPrice = 3000 → USD fee = $3.00
    estimateGasMock.mockResolvedValue({
      gas: 21000n,
      totalWei: 1_000_000_000_000_000n,
      mode: 'legacy',
      gasPrice: 1n,
    })
    const wallet = makeWallet([makeNative({ usdPrice: 3000 })])
    renderPreview(wallet, nativeDraft())

    await waitFor(() => {
      expect(screen.getByTestId('gas-native')).toHaveTextContent(/0\.001 ETH/)
    })
    expect(screen.getByTestId('gas-usd')).toHaveTextContent('$3.00')
  })
})

describe('TransactionPreview — ETA', () => {
  it('shows ETA derived from chain.blockTimeMs (eth → ~12s)', async () => {
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21000n })
    estimateGasMock.mockResolvedValue({
      gas: 21000n,
      totalWei: 21000n,
      mode: 'legacy',
      gasPrice: 1n,
    })
    const wallet = makeWallet([makeNative()])
    renderPreview(wallet, nativeDraft())

    expect(screen.getByText('~12s')).toBeInTheDocument()
  })
})

describe('TransactionPreview — back button', () => {
  it('calls onBack when Back is clicked', async () => {
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21000n })
    estimateGasMock.mockResolvedValue({
      gas: 21000n,
      totalWei: 21000n,
      mode: 'legacy',
      gasPrice: 1n,
    })
    const onBack = vi.fn()
    const wallet = makeWallet([makeNative()])
    renderPreview(wallet, nativeDraft(), { onBack })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^back$/i }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})

describe('TransactionPreview — native vs ERC-20 routing', () => {
  it('uses simulateNativeSend for native token', async () => {
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21000n })
    estimateGasMock.mockResolvedValue({
      gas: 21000n,
      totalWei: 21000n,
      mode: 'legacy',
      gasPrice: 1n,
    })
    const wallet = makeWallet([makeNative()])
    renderPreview(wallet, nativeDraft('0.5'))

    await waitFor(() => {
      expect(simulateNativeMock).toHaveBeenCalledTimes(1)
    })
    expect(simulateErc20Mock).not.toHaveBeenCalled()

    const call = simulateNativeMock.mock.calls[0]?.[0]
    expect(call).toBeDefined()
    if (call) {
      expect(call.slug).toBe('eth')
      expect(call.signerAddress).toBe(OWNER)
      expect(call.to.toLowerCase()).toBe(STRANGER)
      // 0.5 ETH in wei
      expect(call.value).toBe(500_000_000_000_000_000n)
    }
  })

  it('uses simulateErc20Send for ERC-20 token', async () => {
    simulateErc20Mock.mockResolvedValue({ ok: true, gas: 60000n })
    estimateGasMock.mockResolvedValue({
      gas: 60000n,
      totalWei: 60000n,
      mode: 'legacy',
      gasPrice: 1n,
    })
    const wallet = makeWallet([makeNative(), makeUsdc()])
    renderPreview(wallet, erc20Draft('10'))

    await waitFor(() => {
      expect(simulateErc20Mock).toHaveBeenCalledTimes(1)
    })
    expect(simulateNativeMock).not.toHaveBeenCalled()
    const call = simulateErc20Mock.mock.calls[0]?.[0]
    expect(call).toBeDefined()
    if (call) {
      expect(call.token.toLowerCase()).toBe(USDC_ADDR.toLowerCase())
      // 10 USDC at 6 decimals = 10_000_000
      expect(call.amountUnits).toBe(10_000_000n)
    }
  })
})

describe('TransactionPreview — missing token edge case', () => {
  it('shows an error if the token is no longer in wallet.data', () => {
    const wallet = makeWallet([makeNative()]) // wallet has only ETH
    renderPreview(wallet, erc20Draft('10'))   // draft asks for USDC
    expect(
      screen.getByText(/no longer in wallet/i),
    ).toBeInTheDocument()
  })
})
