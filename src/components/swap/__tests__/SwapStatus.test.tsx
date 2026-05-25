import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { Address } from 'viem'

import { SwapStatus } from '@/components/swap/SwapStatus'
import type { SwapDraft } from '@/components/swap/SwapForm'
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

import {
  sendErc20Approval,
  sendRawTransaction,
  waitForReceipt,
} from '@/lib/txSender'
import { getQuote, ZeroExError } from '@/lib/swapClient'
import { toast } from 'sonner'
import type { ZeroExQuoteResponse } from '@/lib/swapClient'

const sendApprovalMock = vi.mocked(sendErc20Approval)
const sendRawMock = vi.mocked(sendRawTransaction)
const waitReceiptMock = vi.mocked(waitForReceipt)
const getQuoteMock = vi.mocked(getQuote)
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
  vi.useRealTimers()
  localStorage.clear()
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: 'zx-key',
    wallets: [],
  })
  sendApprovalMock.mockReset()
  sendRawMock.mockReset()
  waitReceiptMock.mockReset()
  getQuoteMock.mockReset()
  toastMock.success.mockReset()
  toastMock.error.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

const OWNER = '0x1111111111111111111111111111111111111111' as const
const USDC_ADDR =
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as const
const ALLOWANCE_TARGET =
  '0x0000000000001fF3684f28c67538d4D072C22734' as const
const TX_TO = '0x0000000000001fF3684f28c67538d4D072C22734' as const

const SWAP_HASH =
  '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd' as const
const APPROVE_HASH =
  '0x1111111111111111111111111111111111111111111111111111111111111111' as const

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

function makeWallet(tokens: TokenBalance[] = [makeNative(), makeUsdc()]): Wallet {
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

function makeDraft(): SwapDraft {
  return {
    chainSlug: 'eth',
    sellTokenContract: USDC_ADDR,
    sellTokenSymbol: 'USDC',
    sellTokenDecimals: 6,
    sellAmount: '10',
    slippageBps: 100,
  }
}

function makeQuote(
  overrides: Partial<ZeroExQuoteResponse> = {},
): ZeroExQuoteResponse {
  return {
    blockNumber: '20000000',
    sellAmount: '10000000',
    buyAmount: '5000000000000000',
    minBuyAmount: '4900000000000000',
    sellToken: USDC_ADDR,
    buyToken: NATIVE_TOKEN_SENTINEL as Address,
    allowanceTarget: ALLOWANCE_TARGET,
    liquidityAvailable: true,
    fees: {
      integratorFee: null,
      zeroExFee: null,
      gasFee: null,
    },
    issues: {
      allowance: null,
      balance: null,
      simulationIncomplete: false,
      invalidSourcesPassed: [],
    },
    route: {
      fills: [
        {
          from: USDC_ADDR,
          to: NATIVE_TOKEN_SENTINEL as Address,
          source: 'Uniswap_V3',
          proportionBps: '10000',
        },
      ],
      tokens: [
        { address: USDC_ADDR, symbol: 'USDC' },
        { address: NATIVE_TOKEN_SENTINEL as Address, symbol: 'ETH' },
      ],
    },
    tokenMetadata: {
      buyToken: { buyTaxBps: '0', sellTaxBps: '0' },
      sellToken: { buyTaxBps: '0', sellTaxBps: '0' },
    },
    totalNetworkFee: '500000000000000',
    transaction: {
      to: TX_TO,
      data: '0xdeadbeef',
      gas: '210000',
      gasPrice: '1000000000',
      value: '0',
    },
    zid: '0xtestzid',
    ...overrides,
  }
}

function quoteWithApproval(): ZeroExQuoteResponse {
  return makeQuote({
    issues: {
      allowance: { actual: '0', spender: ALLOWANCE_TARGET },
      balance: null,
      simulationIncomplete: false,
      invalidSourcesPassed: [],
    },
  })
}

function renderStatus(
  args: {
    wallet?: Wallet
    draft?: SwapDraft
    quote?: ZeroExQuoteResponse
    mode: 'approve' | 'swap'
    onDone?: () => void
  },
) {
  return render(
    <TooltipProvider>
      <SwapStatus
        wallet={args.wallet ?? makeWallet()}
        draft={args.draft ?? makeDraft()}
        quote={args.quote ?? makeQuote()}
        mode={args.mode}
        onDone={args.onDone ?? (() => {})}
      />
    </TooltipProvider>,
  )
}

const successReceipt = {
  status: 'success',
  transactionHash: SWAP_HASH,
} as unknown as Awaited<ReturnType<typeof waitForReceipt>>

const revertedReceipt = {
  status: 'reverted',
  transactionHash: SWAP_HASH,
} as unknown as Awaited<ReturnType<typeof waitForReceipt>>

describe('SwapStatus — mode=swap happy path', () => {
  it('swapping → confirmed-swap; toasts + retryWallet fire', async () => {
    sendRawMock.mockResolvedValue(SWAP_HASH)
    waitReceiptMock.mockResolvedValue(successReceipt)
    const retrySpy = vi.spyOn(useWalletStore.getState(), 'retryWallet')

    renderStatus({ mode: 'swap' })

    await waitFor(() => {
      expect(screen.getByText(/swap confirmed/i)).toBeInTheDocument()
    })
    expect(toastMock.success).toHaveBeenCalledWith('Swap confirmed')
    expect(retrySpy).toHaveBeenCalledWith(OWNER)
    expect(screen.getByRole('button', { name: /^close$/i })).toBeEnabled()
    expect(screen.getByTestId('swap-tx-hash')).toBeInTheDocument()
  })
})

describe('SwapStatus — mode=swap failed broadcast', () => {
  it('marks as failed with humanized error on send throw', async () => {
    sendRawMock.mockRejectedValue(new Error('user rejected'))
    renderStatus({ mode: 'swap' })
    await waitFor(() => {
      expect(screen.getByText(/^swap failed$/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/user rejected/i)).toBeInTheDocument()
    expect(toastMock.error).toHaveBeenCalledWith('user rejected')
  })
})

describe('SwapStatus — mode=swap reverted receipt', () => {
  it('marks as failed with "Swap reverted on-chain"', async () => {
    sendRawMock.mockResolvedValue(SWAP_HASH)
    waitReceiptMock.mockResolvedValue(revertedReceipt)
    renderStatus({ mode: 'swap' })
    await waitFor(() => {
      expect(screen.getByText(/reverted on-chain/i)).toBeInTheDocument()
    })
    expect(toastMock.error).toHaveBeenCalledWith('Swap reverted on-chain')
  })
})

describe('SwapStatus — mode=approve happy path', () => {
  it('approving → requoting → swapping → confirmed-swap', async () => {
    sendApprovalMock.mockResolvedValue(APPROVE_HASH)
    // First receipt = approval; second receipt = swap.
    waitReceiptMock.mockResolvedValueOnce(successReceipt)
    waitReceiptMock.mockResolvedValueOnce(successReceipt)
    // After approval, requote returns a fresh quote with no allowance issue.
    getQuoteMock.mockResolvedValue(makeQuote())
    sendRawMock.mockResolvedValue(SWAP_HASH)

    renderStatus({ mode: 'approve', quote: quoteWithApproval() })

    // Approving label appears immediately.
    expect(screen.getByText(/approving USDC/i)).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByText(/swap confirmed/i)).toBeInTheDocument()
    })

    // Both hashes shown in confirmed state.
    expect(screen.getByTestId('swap-approve-hash')).toBeInTheDocument()
    expect(screen.getByTestId('swap-tx-hash')).toBeInTheDocument()

    // Calls happened with correct args.
    expect(sendApprovalMock).toHaveBeenCalledTimes(1)
    const approvalArgs = sendApprovalMock.mock.calls[0]?.[0]
    expect(approvalArgs).toBeDefined()
    if (approvalArgs) {
      expect(approvalArgs.spender).toBe(ALLOWANCE_TARGET)
      expect(approvalArgs.token).toBe(USDC_ADDR)
      // maxUint256
      expect(approvalArgs.amountUnits).toBe(2n ** 256n - 1n)
    }
    expect(getQuoteMock).toHaveBeenCalledTimes(1)
    expect(sendRawMock).toHaveBeenCalledTimes(1)
  })
})

describe('SwapStatus — mode=approve failure at approval', () => {
  it('marks as failed when sendErc20Approval throws', async () => {
    sendApprovalMock.mockRejectedValue(new Error('approval rejected'))
    renderStatus({ mode: 'approve', quote: quoteWithApproval() })
    await waitFor(() => {
      expect(screen.getByText(/^swap failed$/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/approval rejected/i)).toBeInTheDocument()
  })
})

describe('SwapStatus — mode=approve requote returns liquidity error', () => {
  it('marks as failed with "No route available"', async () => {
    sendApprovalMock.mockResolvedValue(APPROVE_HASH)
    waitReceiptMock.mockResolvedValue(successReceipt)
    const liqErr = new ZeroExError('No liquidity', 200, null)
    liqErr.isLiquidity = true
    getQuoteMock.mockRejectedValue(liqErr)

    renderStatus({ mode: 'approve', quote: quoteWithApproval() })

    await waitFor(() => {
      expect(
        screen.getByText(/no route available for this size/i),
      ).toBeInTheDocument()
    })
    expect(screen.getByTestId('swap-approve-hash')).toBeInTheDocument()
  })
})

describe('SwapStatus — explorer links', () => {
  it('builds approve/swap explorer hrefs from chain.explorerUrl + hash', async () => {
    sendApprovalMock.mockResolvedValue(APPROVE_HASH)
    waitReceiptMock.mockResolvedValue(successReceipt)
    getQuoteMock.mockResolvedValue(makeQuote())
    sendRawMock.mockResolvedValue(SWAP_HASH)

    renderStatus({ mode: 'approve', quote: quoteWithApproval() })

    await waitFor(() => {
      expect(screen.getByText(/swap confirmed/i)).toBeInTheDocument()
    })

    const approveLink = screen.getByRole('link', {
      name: /view approval transaction on explorer/i,
    })
    const swapLink = screen.getByRole('link', {
      name: /view swap transaction on explorer/i,
    })
    expect(approveLink).toHaveAttribute(
      'href',
      `${chainBySlug.eth.explorerUrl}/${APPROVE_HASH}`,
    )
    expect(swapLink).toHaveAttribute(
      'href',
      `${chainBySlug.eth.explorerUrl}/${SWAP_HASH}`,
    )
    expect(approveLink).toHaveAttribute('target', '_blank')
    expect(swapLink).toHaveAttribute('target', '_blank')
  })
})

describe('SwapStatus — onStateChange', () => {
  it('reports the live state transitions for dismiss-guard', async () => {
    sendRawMock.mockResolvedValue(SWAP_HASH)
    waitReceiptMock.mockResolvedValue(successReceipt)

    const transitions: string[] = []
    const onStateChange = (s: import('@/components/swap/SwapStatus').SwapState): void => {
      transitions.push(s.kind)
    }

    render(
      <TooltipProvider>
        <SwapStatus
          wallet={makeWallet()}
          draft={makeDraft()}
          quote={makeQuote()}
          mode="swap"
          onDone={() => {}}
          onStateChange={onStateChange}
        />
      </TooltipProvider>,
    )

    await waitFor(() => {
      expect(transitions).toContain('confirmed-swap')
    })
    // First and last expected transitions.
    expect(transitions[0]).toBe('swapping')
    expect(transitions[transitions.length - 1]).toBe('confirmed-swap')
  })
})

describe('SwapStatus — Close button gating', () => {
  it('Close is disabled while in flight', () => {
    // sendRawTransaction never resolves → stays in swapping forever.
    sendRawMock.mockReturnValue(new Promise(() => {}))
    renderStatus({ mode: 'swap' })
    expect(screen.getByRole('button', { name: /^close$/i })).toBeDisabled()
  })
})
