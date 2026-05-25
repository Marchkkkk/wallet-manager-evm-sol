import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

import { TransactionStatus } from '@/components/send/TransactionStatus'
import type { SendDraft } from '@/components/send/SendForm'
import type { NetworkData, TokenBalance, Wallet } from '@/types'
import { NATIVE_TOKEN_SENTINEL, chainBySlug } from '@/lib/chains'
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
  sendErc20,
  sendNative,
  waitForReceipt,
} from '@/lib/txSender'
import { toast } from 'sonner'

const sendNativeMock = vi.mocked(sendNative)
const sendErc20Mock = vi.mocked(sendErc20)
const waitForReceiptMock = vi.mocked(waitForReceipt)
const toastMock = vi.mocked(toast)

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
  sendNativeMock.mockReset()
  sendErc20Mock.mockReset()
  waitForReceiptMock.mockReset()
  toastMock.success.mockReset()
  toastMock.error.mockReset()
})

afterEach(() => {
  cleanup()
})

const OWNER = '0x1111111111111111111111111111111111111111' as const
const STRANGER = '0x2222222222222222222222222222222222222222' as const
const USDC_ADDR = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as const
const HASH = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd' as const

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

function renderStatus(
  wallet: Wallet,
  draft: SendDraft,
  handlers: { onDone?: () => void } = {},
) {
  return render(
    <TooltipProvider>
      <TransactionStatus
        wallet={wallet}
        draft={draft}
        onDone={handlers.onDone ?? (() => {})}
      />
    </TooltipProvider>,
  )
}

describe('TransactionStatus — sending', () => {
  it('shows the sending state on mount', () => {
    // Hold the broadcast indefinitely to capture the 'sending' state.
    sendNativeMock.mockReturnValue(new Promise(() => {}))
    const wallet = makeWallet([makeNative()])
    renderStatus(wallet, nativeDraft())

    expect(
      screen.getByText(/signing and broadcasting/i),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^close$/i })).toBeDisabled()
  })
})

describe('TransactionStatus — pending', () => {
  it('transitions to the pending state once the hash is available', async () => {
    sendNativeMock.mockResolvedValue(HASH)
    // Keep the receipt unresolved so we observe the pending step.
    waitForReceiptMock.mockReturnValue(new Promise(() => {}))
    const wallet = makeWallet([makeNative()])
    renderStatus(wallet, nativeDraft())

    await waitFor(() => {
      expect(
        screen.getByText(/waiting for confirmation/i),
      ).toBeInTheDocument()
    })
    expect(screen.getByTestId('tx-hash')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /view on explorer/i })).toBeInTheDocument()
  })
})

describe('TransactionStatus — confirmed', () => {
  it('shows confirmed state, fires success toast, and refetches wallet', async () => {
    sendNativeMock.mockResolvedValue(HASH)
    waitForReceiptMock.mockResolvedValue({
      status: 'success',
      transactionHash: HASH,
    } as unknown as Awaited<ReturnType<typeof waitForReceipt>>)

    const wallet = makeWallet([makeNative()])

    // Spy on the store's retryWallet action.
    const retrySpy = vi.spyOn(useWalletStore.getState(), 'retryWallet')

    renderStatus(wallet, nativeDraft())

    await waitFor(() => {
      expect(screen.getByText(/^confirmed$/i)).toBeInTheDocument()
    })
    expect(toastMock.success).toHaveBeenCalledWith('Transaction confirmed')
    expect(retrySpy).toHaveBeenCalledWith(OWNER)
    expect(screen.getByRole('button', { name: /^close$/i })).toBeEnabled()
  })
})

describe('TransactionStatus — receipt reverted', () => {
  it('marks as failed when receipt.status === reverted', async () => {
    sendNativeMock.mockResolvedValue(HASH)
    waitForReceiptMock.mockResolvedValue({
      status: 'reverted',
      transactionHash: HASH,
    } as unknown as Awaited<ReturnType<typeof waitForReceipt>>)

    const wallet = makeWallet([makeNative()])
    renderStatus(wallet, nativeDraft())

    await waitFor(() => {
      expect(screen.getByText(/reverted on-chain/i)).toBeInTheDocument()
    })
    expect(toastMock.error).toHaveBeenCalledWith('Transaction reverted on-chain')
    expect(screen.getByRole('button', { name: /^close$/i })).toBeEnabled()
  })
})

describe('TransactionStatus — broadcast throws', () => {
  it('marks as failed, shows the error message, and emits no hash', async () => {
    sendNativeMock.mockRejectedValue(new Error('user rejected'))
    const wallet = makeWallet([makeNative()])
    renderStatus(wallet, nativeDraft())

    await waitFor(() => {
      expect(screen.getByText(/^transaction failed$/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/user rejected/i)).toBeInTheDocument()
    expect(screen.queryByTestId('tx-hash')).toBeNull()
    expect(toastMock.error).toHaveBeenCalledWith('user rejected')
    expect(screen.getByRole('button', { name: /^close$/i })).toBeEnabled()
  })
})

describe('TransactionStatus — explorer link', () => {
  it('builds the explorer href from chain.explorerUrl + hash', async () => {
    sendNativeMock.mockResolvedValue(HASH)
    waitForReceiptMock.mockReturnValue(new Promise(() => {}))
    const wallet = makeWallet([makeNative()])
    renderStatus(wallet, nativeDraft())

    const expectedHref = `${chainBySlug.eth.explorerUrl}/${HASH}`
    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: /view on explorer/i }),
      ).toHaveAttribute('href', expectedHref)
    })
    const link = screen.getByRole('link', { name: /view on explorer/i })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel') ?? '').toMatch(/noopener/)
  })
})

describe('TransactionStatus — native vs ERC-20 routing', () => {
  it('uses sendNative for native token', async () => {
    sendNativeMock.mockResolvedValue(HASH)
    waitForReceiptMock.mockReturnValue(new Promise(() => {}))
    const wallet = makeWallet([makeNative()])
    renderStatus(wallet, nativeDraft())

    await waitFor(() => {
      expect(sendNativeMock).toHaveBeenCalledTimes(1)
    })
    expect(sendErc20Mock).not.toHaveBeenCalled()
    const call = sendNativeMock.mock.calls[0]?.[0]
    expect(call).toBeDefined()
    if (call) {
      expect(call.slug).toBe('eth')
      expect(call.signerAddress).toBe(OWNER)
      expect(call.value).toBe(500_000_000_000_000_000n) // 0.5 ETH
    }
  })

  it('uses sendErc20 for ERC-20 token', async () => {
    sendErc20Mock.mockResolvedValue(HASH)
    waitForReceiptMock.mockReturnValue(new Promise(() => {}))
    const wallet = makeWallet([makeNative(), makeUsdc()])
    renderStatus(wallet, erc20Draft('10'))

    await waitFor(() => {
      expect(sendErc20Mock).toHaveBeenCalledTimes(1)
    })
    expect(sendNativeMock).not.toHaveBeenCalled()
    const call = sendErc20Mock.mock.calls[0]?.[0]
    expect(call).toBeDefined()
    if (call) {
      expect(call.token.toLowerCase()).toBe(USDC_ADDR.toLowerCase())
      expect(call.amountUnits).toBe(10_000_000n)
      expect(call.decimals).toBe(6)
    }
  })
})

describe('TransactionStatus — missing token edge', () => {
  it('marks as failed when the token has vanished from wallet.data', () => {
    const wallet = makeWallet([makeNative()]) // no USDC
    renderStatus(wallet, erc20Draft('10'))
    expect(screen.getByText(/^transaction failed$/i)).toBeInTheDocument()
    expect(screen.getByText(/no longer in wallet/i)).toBeInTheDocument()
    expect(toastMock.error).toHaveBeenCalled()
  })
})
