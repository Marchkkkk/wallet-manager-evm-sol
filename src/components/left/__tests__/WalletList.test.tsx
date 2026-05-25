import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'

import { WalletList } from '@/components/left/WalletList'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useWalletStore } from '@/stores/walletStore'
import type { Address, Wallet, WalletStatus } from '@/types'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}))

const ADDR_A: Address = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const ADDR_B: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'
const ADDR_C: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const ADDR_D: Address = '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B'

const mkWallet = (
  address: Address,
  status: WalletStatus,
  canSign = false,
): Wallet => ({
  address,
  status,
  data: null,
  totalUsd: 0,
  retryNonce: 0,
  canSign,
})

function renderList() {
  return render(
    <TooltipProvider>
      <WalletList />
    </TooltipProvider>,
  )
}

// Radix tooltip (via AddressDisplay) hooks ResizeObserver; jsdom has none.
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
  useWalletStore.setState({ apiKey: '', wallets: [] })
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('WalletList — empty state', () => {
  it('shows the empty-state message when wallets is empty', () => {
    renderList()
    expect(
      screen.getByText(/no wallets yet\. paste addresses above\./i),
    ).toBeInTheDocument()
  })

  it('does NOT render the Clear all button when there are no wallets', () => {
    renderList()
    expect(
      screen.queryByRole('button', { name: /clear all/i }),
    ).toBeNull()
  })

  it('shows "0 wallets" count caption', () => {
    renderList()
    expect(screen.getByText('0 wallets')).toBeInTheDocument()
  })
})

describe('WalletList — populated', () => {
  it('renders one row per wallet', () => {
    useWalletStore.setState({
      wallets: [
        mkWallet(ADDR_A, 'pending'),
        mkWallet(ADDR_B, 'success'),
        mkWallet(ADDR_C, 'error'),
      ],
    })
    renderList()
    expect(screen.getAllByTestId('wallet-row')).toHaveLength(3)
  })

  it('uses singular caption for exactly one wallet', () => {
    useWalletStore.setState({ wallets: [mkWallet(ADDR_A, 'pending')] })
    renderList()
    expect(screen.getByText('1 wallet')).toBeInTheDocument()
  })

  it('uses plural caption otherwise', () => {
    useWalletStore.setState({
      wallets: [mkWallet(ADDR_A, 'pending'), mkWallet(ADDR_B, 'success')],
    })
    renderList()
    expect(screen.getByText('2 wallets')).toBeInTheDocument()
  })

  it.each<[WalletStatus, RegExp]>([
    ['pending', /bg-yellow-500\/80/],
    ['loading', /bg-yellow-500\/80/],
    ['success', /bg-emerald-500/],
    ['error', /bg-rose-500/],
  ])('renders the correct dot color for %s', (status, pattern) => {
    useWalletStore.setState({ wallets: [mkWallet(ADDR_A, status)] })
    renderList()
    const dot = screen.getByTestId('status-dot')
    // The colored inner pill is the first child of the role=status span.
    const inner = dot.firstElementChild
    expect(inner).not.toBeNull()
    expect(inner?.className).toMatch(pattern)
  })

  it('renders a spinner only on the loading row', () => {
    useWalletStore.setState({
      wallets: [
        mkWallet(ADDR_A, 'pending'),
        mkWallet(ADDR_B, 'loading'),
      ],
    })
    renderList()
    const loadingRow = screen
      .getAllByTestId('wallet-row')
      .find((el) => el.getAttribute('data-status') === 'loading')
    expect(loadingRow).toBeDefined()
    expect(
      loadingRow?.querySelector('svg.animate-spin'),
    ).not.toBeNull()
  })
})

describe('WalletList — row interactions', () => {
  it('clicking the X button removes the wallet', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({
      wallets: [mkWallet(ADDR_A, 'pending'), mkWallet(ADDR_B, 'pending')],
    })
    renderList()

    await user.click(
      screen.getByRole('button', { name: new RegExp(`Remove ${ADDR_A}`) }),
    )

    const remaining = useWalletStore.getState().wallets
    expect(remaining).toHaveLength(1)
    expect(remaining[0]?.address).toBe(ADDR_B)
  })

  it('renders the Retry button only for error rows', () => {
    useWalletStore.setState({
      wallets: [
        mkWallet(ADDR_A, 'pending'),
        mkWallet(ADDR_B, 'loading'),
        mkWallet(ADDR_C, 'success'),
        mkWallet(ADDR_D, 'error'),
      ],
    })
    renderList()

    const retryBtns = screen.getAllByRole('button', { name: /retry 0x/i })
    expect(retryBtns).toHaveLength(1)
    expect(retryBtns[0]?.getAttribute('aria-label')).toBe(`Retry ${ADDR_D}`)
  })

  it('clicking Retry calls retryWallet and resets status to pending', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({
      wallets: [{ ...mkWallet(ADDR_A, 'error'), error: 'boom' }],
    })
    renderList()

    await user.click(
      screen.getByRole('button', { name: new RegExp(`Retry ${ADDR_A}`) }),
    )

    const w = useWalletStore.getState().wallets[0]
    expect(w?.status).toBe('pending')
    expect(w?.error).toBeUndefined()
    expect(w?.retryNonce).toBe(1)
  })
})

describe('WalletList — signable badge', () => {
  it('renders a key badge only on signable rows', () => {
    useWalletStore.setState({
      wallets: [
        mkWallet(ADDR_A, 'pending', false),
        mkWallet(ADDR_B, 'success', true),
      ],
    })
    renderList()

    const badges = screen.getAllByTestId('signable-badge')
    expect(badges).toHaveLength(1)

    // The signable badge sits on the canSign:true row.
    const signableRow = screen
      .getAllByTestId('wallet-row')
      .find((el) => el.getAttribute('data-can-sign') === 'true')
    expect(signableRow).toBeDefined()
    expect(signableRow?.querySelector('[data-testid="signable-badge"]')).not.toBeNull()
  })

  it('does NOT render a key badge when no wallet is signable', () => {
    useWalletStore.setState({
      wallets: [
        mkWallet(ADDR_A, 'pending', false),
        mkWallet(ADDR_B, 'success', false),
      ],
    })
    renderList()

    expect(screen.queryByTestId('signable-badge')).toBeNull()
  })

  it('exposes a meaningful aria-label for the signable badge', () => {
    useWalletStore.setState({
      wallets: [mkWallet(ADDR_A, 'pending', true)],
    })
    renderList()

    const badge = screen.getByTestId('signable-badge')
    expect(badge.getAttribute('aria-label')).toMatch(/signable/i)
    expect(badge.getAttribute('aria-label')).toMatch(/private key/i)
  })
})

describe('WalletList — Clear all', () => {
  it('Clear all is visible only when wallets exist and calls clearAllWallets', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({
      wallets: [mkWallet(ADDR_A, 'pending'), mkWallet(ADDR_B, 'pending')],
    })
    renderList()

    const btn = screen.getByRole('button', { name: /clear all/i })
    expect(btn).toBeInTheDocument()

    await user.click(btn)

    expect(useWalletStore.getState().wallets).toEqual([])
    expect(toast.success).toHaveBeenCalledWith('Removed 2 wallets')
  })

  it('uses singular copy when only one wallet was cleared', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({ wallets: [mkWallet(ADDR_A, 'pending')] })
    renderList()

    await user.click(screen.getByRole('button', { name: /clear all/i }))
    expect(toast.success).toHaveBeenCalledWith('Removed 1 wallet')
  })
})
