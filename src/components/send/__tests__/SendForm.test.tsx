import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SendForm, type SendDraft } from '@/components/send/SendForm'
import type { NetworkData, TokenBalance, Wallet } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}))

// Radix DropdownMenu uses ResizeObserver — jsdom needs the stub.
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
  // Radix uses hasPointerCapture / scrollIntoView in some flows; stub both.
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
const STRANGER = '0x2222222222222222222222222222222222222222'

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
    contractAddress: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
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

describe('SendForm — initial render', () => {
  it('renders all four fields (chain, token, recipient, amount)', () => {
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative(), makeErc20()]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    expect(screen.getByLabelText(/^chain$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^token$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^recipient$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^amount$/i)).toBeInTheDocument()
  })

  it('preselects the first chain with a non-empty token list', () => {
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative()]),
      makeNetwork('polygon', 'Polygon', [makeNative({ symbol: 'POL' })]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    expect(
      screen.getByRole('button', { name: /select chain/i }),
    ).toHaveTextContent('Ethereum')
  })
})

describe('SendForm — chain dropdown', () => {
  it('lists only chains that have tokens (skips empty)', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative()]),
      makeNetwork('polygon', 'Polygon', [makeNative({ symbol: 'POL' })]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    await user.click(screen.getByRole('button', { name: /select chain/i }))

    const items = await screen.findAllByRole('menuitem')
    const labels = items.map((it) => it.textContent)
    expect(labels).toContain('Ethereum')
    expect(labels).toContain('Polygon')
    expect(labels.length).toBe(2)
  })
})

describe('SendForm — token dropdown', () => {
  it('updates token list when chain changes (reset to new chain default)', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative(), makeErc20()]),
      makeNetwork('polygon', 'Polygon', [
        makeNative({ symbol: 'POL', name: 'Polygon' }),
      ]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    // Default selection is ETH on Ethereum.
    expect(
      screen.getByRole('button', { name: /select token/i }),
    ).toHaveTextContent(/ETH/)

    // Switch chain to Polygon.
    await user.click(screen.getByRole('button', { name: /select chain/i }))
    await user.click(await screen.findByRole('menuitem', { name: 'Polygon' }))

    // Token should now be POL (the new chain's native).
    expect(
      screen.getByRole('button', { name: /select token/i }),
    ).toHaveTextContent(/POL/)
  })

  it('shows native token even when its balance is zero', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative({ amount: '0', amountRaw: '0' }),
        makeErc20(),
      ]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    await user.click(screen.getByRole('button', { name: /select token/i }))
    const items = await screen.findAllByRole('menuitem')
    const labels = items.map((it) => it.textContent ?? '')
    expect(labels.some((l) => l.includes('ETH'))).toBe(true)
    expect(labels.some((l) => l.includes('USDC'))).toBe(true)
  })

  it('skips non-native tokens whose balance is zero', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative(),
        makeErc20({ symbol: 'ZERO', amount: '0', amountRaw: '0' }),
      ]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    await user.click(screen.getByRole('button', { name: /select token/i }))
    const items = await screen.findAllByRole('menuitem')
    const labels = items.map((it) => it.textContent ?? '')
    expect(labels.some((l) => l.includes('ZERO'))).toBe(false)
  })
})

describe('SendForm — amount validation', () => {
  it('Max button fills the amount with the token balance', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative({ amount: '2.345' })]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    await user.click(
      screen.getByRole('button', { name: /set amount to max balance/i }),
    )
    expect(
      (screen.getByLabelText(/^amount$/i) as HTMLInputElement).value,
    ).toBe('2.345')
  })

  it('amount > balance shows an error and disables Next', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative({ amount: '1' })]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    await user.type(screen.getByLabelText(/^recipient$/i), STRANGER)
    await user.type(screen.getByLabelText(/^amount$/i), '5')

    expect(screen.getByText(/exceeds your balance/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /next: preview/i }),
    ).toBeDisabled()
  })

  it('amount = 0 disables Next', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative()]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    await user.type(screen.getByLabelText(/^recipient$/i), STRANGER)
    await user.type(screen.getByLabelText(/^amount$/i), '0')
    expect(
      screen.getByRole('button', { name: /next: preview/i }),
    ).toBeDisabled()
  })
})

describe('SendForm — recipient validation', () => {
  it('invalid recipient shows error and Next stays disabled', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative()]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    const recipient = screen.getByLabelText(/^recipient$/i)
    await user.type(recipient, 'not-an-address')
    await user.tab() // blur
    expect(screen.getByText(/not a valid evm address/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /next: preview/i }),
    ).toBeDisabled()
  })

  it('self-send shows warning and disables Next', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative()]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    await user.type(screen.getByLabelText(/^recipient$/i), OWNER)
    await user.tab()
    expect(
      screen.getByText(/cannot send to your own wallet/i),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /next: preview/i }),
    ).toBeDisabled()
  })
})

describe('SendForm — Next button', () => {
  it('is enabled when chain/token/recipient/amount are all valid', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative({ amount: '5' })]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    await user.type(screen.getByLabelText(/^recipient$/i), STRANGER)
    await user.type(screen.getByLabelText(/^amount$/i), '1.25')
    expect(
      screen.getByRole('button', { name: /next: preview/i }),
    ).toBeEnabled()
  })

  it('calls onNext with the exact draft shape on click', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative({ amount: '5' })]),
    ])
    const onNext = vi.fn<(d: SendDraft) => void>()
    render(<SendForm wallet={wallet} onNext={onNext} />)
    await user.type(screen.getByLabelText(/^recipient$/i), STRANGER)
    await user.type(screen.getByLabelText(/^amount$/i), '1.25')
    await user.click(
      screen.getByRole('button', { name: /next: preview/i }),
    )
    expect(onNext).toHaveBeenCalledTimes(1)
    const call = onNext.mock.calls[0]?.[0]
    expect(call).toBeDefined()
    if (!call) throw new Error('onNext should have been called with a draft')
    expect(call.chainSlug).toBe('eth')
    expect(call.tokenKey).toBe(`eth:${NATIVE_TOKEN_SENTINEL}`)
    expect(call.recipient.toLowerCase()).toBe(STRANGER.toLowerCase())
    expect(call.amount).toBe('1.25')
  })
})

describe('SendForm — initial draft', () => {
  it('respects an initial draft (used on Back from preview)', () => {
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative(), makeErc20()]),
    ])
    const usdcKey = `eth:${makeErc20().contractAddress.toLowerCase()}`
    render(
      <SendForm
        wallet={wallet}
        initial={{
          chainSlug: 'eth',
          tokenKey: usdcKey,
          recipient: STRANGER,
          amount: '12.5',
        }}
        onNext={() => {}}
      />,
    )
    expect(
      screen.getByRole('button', { name: /select token/i }),
    ).toHaveTextContent(/USDC/)
    expect(
      (screen.getByLabelText(/^recipient$/i) as HTMLInputElement).value,
    ).toBe(STRANGER)
    expect(
      (screen.getByLabelText(/^amount$/i) as HTMLInputElement).value,
    ).toBe('12.5')
  })
})

describe('SendForm — token dropdown content shows balance', () => {
  it('each dropdown row shows the token symbol + formatted amount', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative({ amount: '1.5' }),
        makeErc20({ amount: '100' }),
      ]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)
    await user.click(screen.getByRole('button', { name: /select token/i }))
    const items = await screen.findAllByRole('menuitem')
    const eth = items.find((i) => (i.textContent ?? '').includes('ETH'))
    expect(eth).toBeDefined()
    if (eth) {
      expect(within(eth).getByText('1.5')).toBeInTheDocument()
    }
  })
})
