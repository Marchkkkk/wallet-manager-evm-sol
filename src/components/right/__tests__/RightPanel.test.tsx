import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { RightPanel } from '@/components/right/RightPanel'
import { GrandTotal } from '@/components/right/GrandTotal'
import { TokenSearch } from '@/components/right/TokenSearch'
import { AggregatedTokenList } from '@/components/right/AggregatedTokenList'
import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'
import { TooltipProvider } from '@/components/ui/tooltip'
import type {
  Address,
  NetworkData,
  TokenBalance,
  Wallet,
  WalletStatus,
} from '@/types'

// ---------------------------------------------------------------------------
// Fixture builders (mirrors useAggregatedData.test.ts)
// ---------------------------------------------------------------------------

function makeToken(opts: Partial<TokenBalance> = {}): TokenBalance {
  return {
    symbol: 'TKN',
    name: 'Token',
    amount: '1',
    amountRaw: '1000000000000000000',
    decimals: 18,
    usdValue: 1,
    usdPrice: 1,
    logo: null,
    contractAddress: '0x0000000000000000000000000000000000000000',
    isNative: false,
    possibleSpam: false,
    verifiedContract: true,
    ...opts,
  }
}

function makeNetwork(slug: string, tokens: TokenBalance[]): NetworkData {
  return {
    chainSlug: slug,
    chainName: slug,
    chainHex: '0x0',
    tokens,
    totalUsd: tokens.reduce((acc, t) => acc + t.usdValue, 0),
  }
}

function makeWallet(
  address: string,
  data: NetworkData[] | null = null,
  status: WalletStatus = 'success',
): Wallet {
  return {
    address: address as Address,
    status,
    data,
    totalUsd: data ? data.reduce((acc, n) => acc + n.totalUsd, 0) : 0,
    retryNonce: 0,
    canSign: false,
  }
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const UI_INITIAL = useUiStore.getState()

beforeAll(() => {
  // Radix Tooltip depends on ResizeObserver, not in jsdom by default.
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
  useWalletStore.setState({ apiKey: '', wallets: [] })
  useUiStore.setState({
    sortBy: UI_INITIAL.sortBy,
    hideZeroBalances: UI_INITIAL.hideZeroBalances,
    selectedTokenKey: null,
    disabledChains: new Set<string>(),
    tokenSearch: '',
    apiKeyDialogOpen: false,
  })
})

function renderRight(node: React.ReactElement): ReturnType<typeof render> {
  return render(<TooltipProvider>{node}</TooltipProvider>)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('GrandTotal', () => {
  it('renders $0.00 with zero wallets and chains', () => {
    renderRight(<GrandTotal />)
    expect(screen.getByText('$0.00')).toBeInTheDocument()
    expect(screen.getByText(/across 0 wallets, 0 chains/i)).toBeInTheDocument()
  })

  it('renders the aggregated USD and a wallets/chains context line', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'ETH',
              name: 'Ether',
              amountRaw: '1000000000000000000',
              usdValue: 2500,
            }),
          ]),
          makeNetwork('polygon', [
            makeToken({
              symbol: 'MATIC',
              name: 'Polygon',
              amountRaw: '1000000000000000000',
              usdValue: 50,
            }),
          ]),
        ]),
        makeWallet('0xBBB', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'USDC',
              name: 'USD Coin',
              decimals: 6,
              amountRaw: '1000000',
              usdValue: 1,
            }),
          ]),
        ]),
      ],
    })

    renderRight(<GrandTotal />)
    expect(screen.getByText('$2,551.00')).toBeInTheDocument()
    expect(
      screen.getByText(/across 2 wallets, 2 chains/i),
    ).toBeInTheDocument()
  })

  it('singularises the labels at 1 wallet, 1 chain', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'ETH',
              name: 'Ether',
              amountRaw: '1000000000000000000',
              usdValue: 1,
            }),
          ]),
        ]),
      ],
    })

    renderRight(<GrandTotal />)
    expect(
      screen.getByText(/across 1 wallet, 1 chain$/i),
    ).toBeInTheDocument()
  })

  it('counts only success wallets with data — pending/error/null are skipped', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', null, 'loading'),
        makeWallet('0xBBB', null, 'error'),
        makeWallet('0xCCC', null, 'success'),
        makeWallet('0xDDD', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'ETH',
              name: 'Ether',
              amountRaw: '1000000000000000000',
              usdValue: 42,
            }),
          ]),
        ]),
      ],
    })

    renderRight(<GrandTotal />)
    expect(screen.getByText(/across 1 wallet, 1 chain$/i)).toBeInTheDocument()
    expect(screen.getByText('$42.00')).toBeInTheDocument()
  })
})

describe('TokenSearch', () => {
  it('writes to uiStore.tokenSearch as the user types', async () => {
    const user = userEvent.setup()
    renderRight(<TokenSearch />)

    const input = screen.getByRole('searchbox', { name: /search tokens/i })
    await user.type(input, 'usdc')

    expect(useUiStore.getState().tokenSearch).toBe('usdc')
  })

  it('hides the clear button while the input is empty', () => {
    renderRight(<TokenSearch />)
    expect(
      screen.queryByRole('button', { name: /clear search/i }),
    ).toBeNull()
  })

  it('shows a clear button that empties the search', async () => {
    const user = userEvent.setup()
    useUiStore.setState({ tokenSearch: 'eth' })
    renderRight(<TokenSearch />)

    const clear = screen.getByRole('button', { name: /clear search/i })
    await user.click(clear)
    expect(useUiStore.getState().tokenSearch).toBe('')
  })
})

describe('AggregatedTokenList', () => {
  it('shows the empty-portfolio message when there are no wallets', () => {
    renderRight(<AggregatedTokenList />)
    expect(
      screen.getByText(/no tokens yet\. check wallets/i),
    ).toBeInTheDocument()
  })

  it('shows the no-search-match message when the search has text but no result', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'ETH',
              name: 'Ether',
              amountRaw: '1000000000000000000',
              usdValue: 1,
            }),
          ]),
        ]),
      ],
    })
    useUiStore.setState({ tokenSearch: 'no-such-token' })

    renderRight(<AggregatedTokenList />)
    expect(
      screen.getByText(/no tokens match your search/i),
    ).toBeInTheDocument()
  })

  it('renders one row per aggregated token, sorted by USD desc', () => {
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'ETH',
              name: 'Ether',
              amountRaw: '1000000000000000000',
              usdValue: 2500,
            }),
            makeToken({
              symbol: 'USDC',
              name: 'USD Coin',
              decimals: 6,
              amountRaw: '5000000',
              usdValue: 5,
            }),
          ]),
        ]),
      ],
    })

    renderRight(<AggregatedTokenList />)
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(2)
    // ETH appears twice in each row (token symbol + chain badge label
    // override) — assert via `getAllByText` and require at least one match.
    expect(
      within(options[0] as HTMLElement).getAllByText('ETH').length,
    ).toBeGreaterThan(0)
    expect(
      within(options[1] as HTMLElement).getAllByText('USDC').length,
    ).toBeGreaterThan(0)
  })

  it('selects a token on click and deselects on a second click', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'ETH',
              name: 'Ether',
              amountRaw: '1000000000000000000',
              usdValue: 100,
            }),
          ]),
        ]),
      ],
    })

    renderRight(<AggregatedTokenList />)

    const row = screen.getByRole('option', { name: /ETH/i })
    await user.click(row)

    const ethKey = useUiStore.getState().selectedTokenKey
    expect(ethKey).not.toBeNull()
    // The aggregator keys as `${symbol.toLowerCase()}|${name.toLowerCase()}|${decimals}`
    expect(ethKey).toBe('eth|ether|18')

    // Selected row reflects aria-selected.
    expect(
      screen.getByRole('option', { selected: true }),
    ).toBeInTheDocument()

    // Click again → deselect.
    await user.click(screen.getByRole('option', { name: /ETH/i }))
    expect(useUiStore.getState().selectedTokenKey).toBeNull()
  })

  it('renders up to 3 chain badges + a "+N" overflow when a token spans more chains', () => {
    const sharedTokenOpts = {
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      amountRaw: '1000000',
      usdValue: 1,
    } as const
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [makeToken(sharedTokenOpts)]),
          makeNetwork('polygon', [makeToken(sharedTokenOpts)]),
          makeNetwork('arbitrum', [makeToken(sharedTokenOpts)]),
          makeNetwork('base', [makeToken(sharedTokenOpts)]),
          makeNetwork('optimism', [makeToken(sharedTokenOpts)]),
        ]),
      ],
    })

    renderRight(<AggregatedTokenList />)
    const row = screen.getByRole('option', { name: /USDC/i })
    expect(within(row).getByText('+2')).toBeInTheDocument()
  })
})

describe('RightPanel', () => {
  it('composes GrandTotal + TokenSearch + AggregatedTokenList', () => {
    renderRight(<RightPanel />)
    expect(screen.getByText(/total portfolio value/i)).toBeInTheDocument()
    expect(
      screen.getByRole('searchbox', { name: /search tokens/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/no tokens yet\. check wallets/i),
    ).toBeInTheDocument()
  })

  it('does not show "Clear token filter" until a token is selected', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({
      wallets: [
        makeWallet('0xAAA', [
          makeNetwork('eth', [
            makeToken({
              symbol: 'ETH',
              name: 'Ether',
              amountRaw: '1000000000000000000',
              usdValue: 1,
            }),
          ]),
        ]),
      ],
    })

    renderRight(<RightPanel />)
    expect(
      screen.queryByRole('button', { name: /clear token filter/i }),
    ).toBeNull()

    await user.click(screen.getByRole('option', { name: /ETH/i }))
    const clear = screen.getByRole('button', { name: /clear token filter/i })
    expect(clear).toBeInTheDocument()

    await user.click(clear)
    expect(useUiStore.getState().selectedTokenKey).toBeNull()
    expect(
      screen.queryByRole('button', { name: /clear token filter/i }),
    ).toBeNull()
  })
})
