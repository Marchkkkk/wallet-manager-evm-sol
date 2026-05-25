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
import userEvent from '@testing-library/user-event'
import type { Address } from 'viem'

import { SwapPreview } from '@/components/swap/SwapPreview'
import type { SwapDraft } from '@/components/swap/SwapForm'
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

import { getQuote, ZeroExError } from '@/lib/swapClient'
import type { ZeroExQuoteResponse } from '@/lib/swapClient'

const getQuoteMock = vi.mocked(getQuote)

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
  // Defensive: ensure real timers in every test. Vitest doesn't auto-reset.
  vi.useRealTimers()
  localStorage.clear()
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: 'zx-key',
    wallets: [],
  })
  getQuoteMock.mockReset()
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
    sellAmount: '10000000', // 10 USDC at 6dec
    buyAmount: '5000000000000000', // 0.005 ETH at 18dec
    minBuyAmount: '4900000000000000', // 0.0049 ETH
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
      // 0.001 ETH total fee = 210000 * gasPrice; pick gasPrice so total = 1e15 wei = 0.001 ETH
      gasPrice: (1_000_000_000_000_000n / 210_000n).toString(),
      value: '0',
    },
    zid: '0xtestzid',
    ...overrides,
  }
}

function renderPreview(
  wallet: Wallet,
  draft: SwapDraft,
  handlers: {
    onBack?: () => void
    onApprove?: (q: ZeroExQuoteResponse) => void
    onSwap?: (q: ZeroExQuoteResponse) => void
  } = {},
) {
  return render(
    <TooltipProvider>
      <SwapPreview
        wallet={wallet}
        draft={draft}
        onBack={handlers.onBack ?? (() => {})}
        onApprove={handlers.onApprove ?? (() => {})}
        onSwap={handlers.onSwap ?? (() => {})}
      />
    </TooltipProvider>,
  )
}

describe('SwapPreview — fetch on mount', () => {
  it('calls getQuote with correct args', async () => {
    getQuoteMock.mockResolvedValue(makeQuote())
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft())
    await waitFor(() => {
      expect(getQuoteMock).toHaveBeenCalledTimes(1)
    })
    const args = getQuoteMock.mock.calls[0]
    expect(args).toBeDefined()
    if (!args) throw new Error('getQuote args')
    const [params, cfg] = args
    expect(params.chainId).toBe(1)
    expect(params.sellToken).toBe(USDC_ADDR)
    expect(params.buyToken).toBe(NATIVE_TOKEN_SENTINEL)
    expect(params.sellAmount).toBe(10_000_000n)
    expect(params.taker).toBe(OWNER)
    expect(params.slippageBps).toBe(100)
    expect(cfg.apiKey).toBe('zx-key')
  })
})

describe('SwapPreview — render quote', () => {
  it('renders rate, you-send, you-receive, min-received, slippage, gas + USD', async () => {
    getQuoteMock.mockResolvedValue(makeQuote())
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft())

    await waitFor(() => {
      expect(screen.getByTestId('swap-rate')).toBeInTheDocument()
    })
    // Rate: 0.005 ETH / 10 USDC = 0.0005 ETH per USDC.
    expect(screen.getByTestId('swap-rate')).toHaveTextContent(/USDC/)
    expect(screen.getByTestId('swap-rate')).toHaveTextContent(/ETH/)
    expect(screen.getByTestId('swap-send')).toHaveTextContent(/10 USDC/)
    expect(screen.getByTestId('swap-receive')).toHaveTextContent(/0\.005 ETH/)
    expect(screen.getByTestId('swap-min')).toHaveTextContent(/0\.0049 ETH/)
    expect(screen.getByTestId('swap-gas-native')).toHaveTextContent(/0\.001 ETH/)
    // gas USD: 0.001 ETH * 3000 = $3.00
    expect(screen.getByTestId('swap-gas-usd')).toHaveTextContent('$3.00')
  })
})

describe('SwapPreview — countdown', () => {
  it('disables Confirm at 0s and shows "Stale — refresh required"', async () => {
    // Pin Date.now so the mounted quote claims `fetchedAt = base`.
    const base = 1_000_000_000_000
    const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(base)
    try {
      getQuoteMock.mockResolvedValue(makeQuote())
      renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft())
      await waitFor(() => {
        expect(screen.getByTestId('swap-countdown')).toBeInTheDocument()
      })
      // Advance clock past TTL. The internal setInterval (real, 250ms) will
      // pick up the new Date.now() and re-render with `isStale === true`.
      dateSpy.mockReturnValue(base + 31_000)
      await waitFor(() => {
        expect(screen.getByTestId('swap-countdown')).toHaveTextContent(/stale/i)
      })
      expect(screen.getByTestId('swap-swap-btn')).toBeDisabled()
    } finally {
      dateSpy.mockRestore()
    }
  })
})

describe('SwapPreview — refresh button', () => {
  it('re-calls getQuote when Refresh is clicked', async () => {
    const user = userEvent.setup()
    getQuoteMock.mockResolvedValue(makeQuote())
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft())
    await waitFor(() => {
      expect(getQuoteMock).toHaveBeenCalledTimes(1)
    })
    await user.click(screen.getByRole('button', { name: /refresh quote/i }))
    await waitFor(() => {
      expect(getQuoteMock).toHaveBeenCalledTimes(2)
    })
  })
})

describe('SwapPreview — liquidity branch', () => {
  it('renders empty-state with Back + Refresh on isLiquidity', async () => {
    const err = new ZeroExError('No liquidity available', 200, null)
    err.isLiquidity = true
    getQuoteMock.mockRejectedValue(err)
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft())
    await waitFor(() => {
      expect(
        screen.getByText(/no route available for this size/i),
      ).toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: /^back$/i }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^refresh$/i })).toBeInTheDocument()
  })
})

describe('SwapPreview — auth branch', () => {
  it('renders key-rejected message on isAuth (no refresh button)', async () => {
    const err = new ZeroExError('Unauthorized', 401, null)
    getQuoteMock.mockRejectedValue(err)
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft())
    await waitFor(() => {
      expect(screen.getByText(/0x api key rejected/i)).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: /^refresh$/i })).toBeNull()
    expect(
      screen.getByRole('button', { name: /^back$/i }),
    ).toBeInTheDocument()
  })
})

describe('SwapPreview — generic error', () => {
  it('shows humanized error + Back + Refresh', async () => {
    getQuoteMock.mockRejectedValue(new Error('rpc offline'))
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft())
    await waitFor(() => {
      expect(screen.getByText(/rpc offline/i)).toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: /^back$/i }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^refresh$/i })).toBeInTheDocument()
  })
})

describe('SwapPreview — approval gating', () => {
  it('renders Approve + disabled Swap when allowance issue exists', async () => {
    getQuoteMock.mockResolvedValue(
      makeQuote({
        issues: {
          allowance: { actual: '0', spender: ALLOWANCE_TARGET },
          balance: null,
          simulationIncomplete: false,
          invalidSourcesPassed: [],
        },
      }),
    )
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft())
    await waitFor(() => {
      expect(screen.getByTestId('swap-approve-btn')).toBeInTheDocument()
    })
    expect(screen.getByTestId('swap-swap-btn-disabled')).toBeDisabled()
  })

  it('renders single Swap button when allowance is null', async () => {
    getQuoteMock.mockResolvedValue(makeQuote()) // allowance: null by default
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft())
    await waitFor(() => {
      expect(screen.getByTestId('swap-swap-btn')).toBeInTheDocument()
    })
    expect(screen.queryByTestId('swap-approve-btn')).toBeNull()
  })
})

describe('SwapPreview — handoff', () => {
  it('clicking Approve calls onApprove with the quote', async () => {
    const user = userEvent.setup()
    const quote = makeQuote({
      issues: {
        allowance: { actual: '0', spender: ALLOWANCE_TARGET },
        balance: null,
        simulationIncomplete: false,
        invalidSourcesPassed: [],
      },
    })
    getQuoteMock.mockResolvedValue(quote)
    const onApprove = vi.fn<(q: ZeroExQuoteResponse) => void>()
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft(), {
      onApprove,
    })
    await waitFor(() => {
      expect(screen.getByTestId('swap-approve-btn')).toBeInTheDocument()
    })
    await user.click(screen.getByTestId('swap-approve-btn'))
    expect(onApprove).toHaveBeenCalledWith(quote)
  })

  it('clicking Swap calls onSwap with the quote', async () => {
    const user = userEvent.setup()
    const quote = makeQuote()
    getQuoteMock.mockResolvedValue(quote)
    const onSwap = vi.fn<(q: ZeroExQuoteResponse) => void>()
    renderPreview(makeWallet([makeNative(), makeUsdc()]), makeDraft(), {
      onSwap,
    })
    await waitFor(() => {
      expect(screen.getByTestId('swap-swap-btn')).toBeInTheDocument()
    })
    await user.click(screen.getByTestId('swap-swap-btn'))
    expect(onSwap).toHaveBeenCalledWith(quote)
  })
})
