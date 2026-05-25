import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SwapForm, type SwapDraft } from '@/components/swap/SwapForm'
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

const OWNER = '0x1111111111111111111111111111111111111111'
const USDC_ADDR = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const DAI_ADDR = '0x6B175474E89094C44Da98b954EedeAC495271d0F'

function makeNative(
  symbol = 'ETH',
  overrides: Partial<TokenBalance> = {},
): TokenBalance {
  return {
    symbol,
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

function makeErc20(
  overrides: Partial<TokenBalance> = {},
): TokenBalance {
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
    ...overrides,
  }
}

function makeNetwork(
  chainSlug: string,
  chainName: string,
  tokens: TokenBalance[],
): NetworkData {
  return {
    chainSlug,
    chainName,
    chainHex: '0x1',
    tokens,
    totalUsd: tokens.reduce((s, t) => s + t.usdValue, 0),
  }
}

function makeWallet(data: NetworkData[] | null): Wallet {
  return {
    address: OWNER,
    status: 'success',
    data,
    totalUsd: data?.reduce((s, n) => s + n.totalUsd, 0) ?? 0,
    retryNonce: 0,
    canSign: true,
  }
}

function renderForm(
  wallet: Wallet,
  handlers: { onNext?: (d: SwapDraft) => void } = {},
) {
  return render(
    <TooltipProvider>
      <SwapForm wallet={wallet} onNext={handlers.onNext ?? (() => {})} />
    </TooltipProvider>,
  )
}

describe('SwapForm — initial render', () => {
  it('renders chain, sell, receive, amount, slippage and Get quote', () => {
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative(), makeErc20()]),
    ])
    renderForm(wallet)
    expect(screen.getByLabelText(/^chain$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^sell$/i)).toBeInTheDocument()
    expect(screen.getByText(/^receive$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^amount$/i)).toBeInTheDocument()
    expect(screen.getByText(/slippage tolerance/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /get quote/i }),
    ).toBeInTheDocument()
  })
})

describe('SwapForm — chain dropdown', () => {
  it('filters out chains with no ERC-20 tokens', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative(), makeErc20()]),
      // Native-only — must NOT appear (nothing to swap from).
      makeNetwork('polygon', 'Polygon', [makeNative('POL')]),
    ])
    renderForm(wallet)
    await user.click(screen.getByRole('button', { name: /select chain/i }))
    const items = await screen.findAllByRole('menuitem')
    const labels = items.map((it) => it.textContent ?? '')
    expect(labels).toContain('Ethereum')
    expect(labels.some((l) => l.includes('Polygon'))).toBe(false)
  })

  it('disables unsupported chains (gnosis/zora/zksync-era) with tooltip', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative(), makeErc20()]),
      // 0x does NOT support gnosis — should appear, disabled.
      makeNetwork('gnosis', 'Gnosis', [
        makeErc20({ symbol: 'GNO', contractAddress: DAI_ADDR }),
      ]),
    ])
    renderForm(wallet)
    await user.click(screen.getByRole('button', { name: /select chain/i }))
    const items = await screen.findAllByRole('menuitem')
    const gnosis = items.find((it) => (it.textContent ?? '').includes('Gnosis'))
    expect(gnosis).toBeDefined()
    if (gnosis) {
      expect(gnosis).toHaveAttribute('data-disabled')
    }
  })
})

describe('SwapForm — sell token dropdown', () => {
  it('lists only ERC-20s (no native, no zero-balance)', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative(),
        makeErc20(),
        makeErc20({
          symbol: 'ZERO',
          contractAddress: DAI_ADDR,
          amount: '0',
          amountRaw: '0',
        }),
      ]),
    ])
    renderForm(wallet)
    await user.click(screen.getByRole('button', { name: /select token/i }))
    const items = await screen.findAllByRole('menuitem')
    const labels = items.map((it) => it.textContent ?? '')
    expect(labels.some((l) => l.includes('USDC'))).toBe(true)
    expect(labels.some((l) => l.includes('ETH'))).toBe(false)
    expect(labels.some((l) => l.includes('ZERO'))).toBe(false)
  })

  it('auto-resets sell token when chain changes', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative(), makeErc20()]),
      makeNetwork('arbitrum', 'Arbitrum One', [
        makeNative(),
        makeErc20({ symbol: 'ARB', contractAddress: DAI_ADDR }),
      ]),
    ])
    renderForm(wallet)
    // Default chain = Ethereum, token = USDC.
    expect(
      screen.getByRole('button', { name: /select token/i }),
    ).toHaveTextContent(/USDC/)

    await user.click(screen.getByRole('button', { name: /select chain/i }))
    await user.click(
      await screen.findByRole('menuitem', { name: 'Arbitrum One' }),
    )

    // Token should now be ARB (the first ERC-20 on Arbitrum).
    expect(
      screen.getByRole('button', { name: /select token/i }),
    ).toHaveTextContent(/ARB/)
  })
})

describe('SwapForm — receive (buy) label', () => {
  it('shows the native symbol of the selected chain', () => {
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative(), makeErc20()]),
    ])
    renderForm(wallet)
    const label = screen.getByTestId('swap-receive-label')
    expect(label).toHaveTextContent(/ETH/)
    expect(label).toHaveTextContent(/Ether/)
  })
})

describe('SwapForm — amount validation', () => {
  it('Max button fills the amount with the token balance', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative(),
        makeErc20({ amount: '42.5' }),
      ]),
    ])
    renderForm(wallet)
    await user.click(
      screen.getByRole('button', { name: /set amount to max balance/i }),
    )
    expect(
      (screen.getByLabelText(/^amount$/i) as HTMLInputElement).value,
    ).toBe('42.5')
  })

  it('amount > balance shows error and disables Get quote', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative(),
        makeErc20({ amount: '100' }),
      ]),
    ])
    renderForm(wallet)
    await user.type(screen.getByLabelText(/^amount$/i), '500')
    expect(screen.getByText(/exceeds your balance/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /get quote/i }),
    ).toBeDisabled()
  })
})

describe('SwapForm — slippage', () => {
  it('chips toggle; Custom reveals a numeric input', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative(), makeErc20()]),
    ])
    renderForm(wallet)

    // Default is 1% (100 bps). The "1%" chip should be pressed.
    expect(
      screen.getByRole('button', { name: /slippage 1%/i }),
    ).toHaveAttribute('aria-pressed', 'true')

    // Pick the "2%" chip.
    await user.click(screen.getByRole('button', { name: /slippage 2%/i }))
    expect(
      screen.getByRole('button', { name: /slippage 2%/i }),
    ).toHaveAttribute('aria-pressed', 'true')

    // Pick "Custom" → numeric input appears.
    await user.click(screen.getByRole('button', { name: /slippage custom/i }))
    expect(
      screen.getByLabelText(/custom slippage in percent/i),
    ).toBeInTheDocument()
  })

  it('slippage > 3% shows warning text but does NOT disable Get quote', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative(),
        makeErc20({ amount: '100' }),
      ]),
    ])
    renderForm(wallet)
    // Switch to Custom, enter 5%.
    await user.click(screen.getByRole('button', { name: /slippage custom/i }))
    await user.type(
      screen.getByLabelText(/custom slippage in percent/i),
      '5',
    )
    await user.type(screen.getByLabelText(/^amount$/i), '1.25')

    expect(screen.getByTestId('slippage-warning')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /get quote/i }),
    ).toBeEnabled()
  })
})

describe('SwapForm — Get quote button', () => {
  it('is enabled only when chain/token/amount/slippage are valid', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative(),
        makeErc20({ amount: '100' }),
      ]),
    ])
    renderForm(wallet)
    // Initially no amount → disabled.
    expect(
      screen.getByRole('button', { name: /get quote/i }),
    ).toBeDisabled()

    await user.type(screen.getByLabelText(/^amount$/i), '10')
    expect(
      screen.getByRole('button', { name: /get quote/i }),
    ).toBeEnabled()
  })

  it('calls onNext with the full draft shape on click', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative(),
        makeErc20({ amount: '100' }),
      ]),
    ])
    const onNext = vi.fn<(d: SwapDraft) => void>()
    renderForm(wallet, { onNext })
    await user.type(screen.getByLabelText(/^amount$/i), '12.5')
    await user.click(screen.getByRole('button', { name: /get quote/i }))
    expect(onNext).toHaveBeenCalledTimes(1)
    const draft = onNext.mock.calls[0]?.[0]
    expect(draft).toBeDefined()
    if (!draft) throw new Error('onNext should receive a draft')
    expect(draft.chainSlug).toBe('eth')
    expect(draft.sellTokenContract.toLowerCase()).toBe(USDC_ADDR.toLowerCase())
    expect(draft.sellTokenSymbol).toBe('USDC')
    expect(draft.sellTokenDecimals).toBe(6)
    expect(draft.sellAmount).toBe('12.5')
    expect(draft.slippageBps).toBe(100)
  })
})
