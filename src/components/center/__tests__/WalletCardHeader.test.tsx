import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { WalletCardHeader } from '@/components/center/WalletCardHeader'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useWalletStore } from '@/stores/walletStore'
import type { NetworkData, TokenBalance, Wallet, WalletStatus } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}))

import { toast } from 'sonner'
const toastInfoMock = vi.mocked(toast.info)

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

/**
 * Build a wallet in a non-success status. `pending`/`loading`/`error` all
 * carry a null `data` to match the real lifecycle.
 */
function makeTransientWallet(status: WalletStatus): Wallet {
  return {
    address: OWNER,
    status,
    data: null,
    totalUsd: 0,
    retryNonce: 0,
    canSign: false,
    error: status === 'error' ? 'boom' : undefined,
  }
}

function renderHeader(
  wallet: Wallet,
  onSendClick?: () => void,
  onSwapClick?: () => void,
) {
  return render(
    <TooltipProvider>
      <WalletCardHeader
        wallet={wallet}
        onSendClick={onSendClick}
        onSwapClick={onSwapClick}
      />
    </TooltipProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  toastInfoMock.mockClear()
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: '',
    wallets: [],
  })
})

describe('WalletCardHeader — Send button visibility', () => {
  it('shows the Send button when canSign + status=success + data + handler', () => {
    renderHeader(makeWallet(), () => {})
    expect(
      screen.getByRole('button', { name: /^send from/i }),
    ).toBeInTheDocument()
  })

  it('hides the Send button when canSign is false', () => {
    renderHeader(makeWallet({ canSign: false }), () => {})
    expect(
      screen.queryByRole('button', { name: /^send from/i }),
    ).toBeNull()
  })

  it('hides the Send button when status !== success', () => {
    renderHeader(makeWallet({ status: 'loading' }), () => {})
    expect(
      screen.queryByRole('button', { name: /^send from/i }),
    ).toBeNull()
  })

  it('hides the Send button when data is null', () => {
    renderHeader(makeWallet({ data: null }), () => {})
    expect(
      screen.queryByRole('button', { name: /^send from/i }),
    ).toBeNull()
  })

  it('hides the Send button when no onSendClick handler is provided', () => {
    renderHeader(makeWallet())
    expect(
      screen.queryByRole('button', { name: /^send from/i }),
    ).toBeNull()
  })
})

describe('WalletCardHeader — click', () => {
  it('invokes onSendClick when the Send button is clicked', async () => {
    const user = userEvent.setup()
    const onSendClick = vi.fn()
    renderHeader(makeWallet(), onSendClick)
    await user.click(
      screen.getByRole('button', { name: /^send from/i }),
    )
    expect(onSendClick).toHaveBeenCalledTimes(1)
  })
})

describe('WalletCardHeader — address + USD', () => {
  it('renders address + total USD next to the button', () => {
    renderHeader(makeWallet({ totalUsd: 1234.56 }), () => {})
    expect(screen.getByText('$1,234.56')).toBeInTheDocument()
  })
})

describe('WalletCardHeader — Swap button visibility', () => {
  it('shows the Swap button when canSign + status=success + data + handler', () => {
    renderHeader(makeWallet(), undefined, () => {})
    expect(
      screen.getByRole('button', { name: /^swap from/i }),
    ).toBeInTheDocument()
  })

  it('hides the Swap button when canSign is false', () => {
    renderHeader(makeWallet({ canSign: false }), undefined, () => {})
    expect(
      screen.queryByRole('button', { name: /^swap from/i }),
    ).toBeNull()
  })

  it('hides the Swap button when no onSwapClick handler is provided', () => {
    renderHeader(makeWallet(), () => {})
    expect(
      screen.queryByRole('button', { name: /^swap from/i }),
    ).toBeNull()
  })
})

describe('WalletCardHeader — Swap click', () => {
  it('invokes onSwapClick when the Swap button is clicked', async () => {
    const user = userEvent.setup()
    const onSwapClick = vi.fn()
    renderHeader(makeWallet(), undefined, onSwapClick)
    await user.click(
      screen.getByRole('button', { name: /^swap from/i }),
    )
    expect(onSwapClick).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------
// Refresh button
// ---------------------------------------------------------------------------

describe('WalletCardHeader — Refresh button visibility', () => {
  it('shows the Refresh button for a view-only (canSign: false) wallet', () => {
    renderHeader(makeWallet({ canSign: false }))
    expect(
      screen.getByRole('button', { name: /refresh balances/i }),
    ).toBeInTheDocument()
  })

  it('shows the Refresh button for a signable wallet', () => {
    renderHeader(makeWallet({ canSign: true }))
    expect(
      screen.getByRole('button', { name: /refresh balances/i }),
    ).toBeInTheDocument()
  })

  it('shows the Refresh button during the pending status', () => {
    renderHeader(makeTransientWallet('pending'))
    expect(
      screen.getByRole('button', { name: /refresh balances/i }),
    ).toBeInTheDocument()
  })

  it('shows the Refresh button during the success status', () => {
    renderHeader(makeWallet({ status: 'success' }))
    expect(
      screen.getByRole('button', { name: /refresh balances/i }),
    ).toBeInTheDocument()
  })

  it('shows the Refresh button during the error status', () => {
    renderHeader(makeTransientWallet('error'))
    expect(
      screen.getByRole('button', { name: /refresh balances/i }),
    ).toBeInTheDocument()
  })

  it('disables the Refresh button while the wallet is loading', () => {
    renderHeader(makeTransientWallet('loading'))
    const btn = screen.getByRole('button', { name: /refresh balances/i })
    expect(btn).toBeInTheDocument()
    expect(btn).toBeDisabled()
  })
})

describe('WalletCardHeader — Refresh click', () => {
  it('invokes the wallet store retryWallet action with the wallet address', async () => {
    const user = userEvent.setup()
    const retrySpy = vi.fn<(address: `0x${string}`) => void>()
    // Replace the store action with our spy (zustand setState merges).
    useWalletStore.setState({ retryWallet: retrySpy })

    renderHeader(makeWallet())
    await user.click(
      screen.getByRole('button', { name: /refresh balances/i }),
    )
    expect(retrySpy).toHaveBeenCalledTimes(1)
    expect(retrySpy).toHaveBeenCalledWith(OWNER)
  })

  it('emits a sonner toast.info on click', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({ retryWallet: vi.fn() })

    renderHeader(makeWallet())
    await user.click(
      screen.getByRole('button', { name: /refresh balances/i }),
    )
    expect(toastInfoMock).toHaveBeenCalledTimes(1)
    // The message should mention the shortened address.
    const msg = toastInfoMock.mock.calls[0]?.[0]
    expect(typeof msg).toBe('string')
    expect(String(msg).toLowerCase()).toContain('refreshing')
  })
})
