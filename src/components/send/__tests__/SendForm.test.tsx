import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SendForm, type SendDraft } from '@/components/send/SendForm'
import type { NetworkData, TokenBalance, Wallet } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'
import { useWalletStore } from '@/stores/walletStore'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}))

// Smart-Max only mocks the helper we care about; all other txSender exports
// pass through untouched so unrelated callers keep working.
vi.mock('@/lib/txSender', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/txSender')>('@/lib/txSender')
  return {
    ...actual,
    estimateNativeSendGasReserve: vi.fn(),
  }
})

import { toast } from 'sonner'
import { estimateNativeSendGasReserve } from '@/lib/txSender'

const estimateReserveMock = vi.mocked(estimateNativeSendGasReserve)
const toastErrorMock = vi.mocked(toast.error)
const toastWarningMock = vi.mocked(toast.warning)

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

beforeEach(() => {
  localStorage.clear()
  estimateReserveMock.mockReset()
  toastErrorMock.mockClear()
  toastWarningMock.mockClear()
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: '',
    wallets: [],
  })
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
  it('Max button on an ERC-20 fills the amount with the full token balance', async () => {
    const user = userEvent.setup()
    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative({ amount: '5' }),
        makeErc20({ amount: '123.456' }),
      ]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    // Switch the token to the ERC-20 (USDC) — Max on native triggers the
    // gas-reserve path which we cover in a dedicated suite below.
    await user.click(screen.getByRole('button', { name: /select token/i }))
    await user.click(
      await screen.findByRole('menuitem', { name: /USDC/i }),
    )

    await user.click(
      screen.getByRole('button', { name: /set amount to max balance/i }),
    )
    expect(
      (screen.getByLabelText(/^amount$/i) as HTMLInputElement).value,
    ).toBe('123.456')
    // No gas-reserve call expected for ERC-20 Max.
    expect(estimateReserveMock).not.toHaveBeenCalled()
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

// ---------------------------------------------------------------------------
// Smart-Max — native token paths
// ---------------------------------------------------------------------------
//
// For the native token, "Max" MUST reserve gas. The exercise plan:
//   1. Mock estimateNativeSendGasReserve to return a predictable wei amount.
//   2. Click Max → assert the amount = balance − reserve and the visible
//      info note carries the reserved-amount text.
//   3. Verify the note clears on chain change, token change, and manual
//      amount edits.
//   4. Cover the two failure modes: balance ≤ reserve and helper rejection.
//
// All numbers stay in raw wei (BigInt) inside the math; the assertions
// re-derive expected human strings via `formatUnits` for clarity.

const ETH_DECIMALS = 18

describe('SendForm — smart Max on native tokens', () => {
  it('subtracts the gas reserve from the balance and shows the info note', async () => {
    const user = userEvent.setup()
    // Reserve: 0.001 ETH (a comfortable round number, well below balance).
    const RESERVE_WEI = 10n ** 15n
    estimateReserveMock.mockResolvedValue({
      totalWei: RESERVE_WEI,
      gas: 21_000n,
      mode: 'eip1559',
    })

    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        // Balance: 1.5 ETH → expect 1.499 ETH filled.
        makeNative({
          amount: '1.5',
          amountRaw: (15n * 10n ** (BigInt(ETH_DECIMALS) - 1n)).toString(),
        }),
      ]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    await user.click(
      screen.getByRole('button', { name: /set amount to max balance/i }),
    )

    // 1.5 ETH − 0.001 ETH = 1.499 ETH
    await waitFor(() => {
      expect(
        (screen.getByLabelText(/^amount$/i) as HTMLInputElement).value,
      ).toBe('1.499')
    })

    // Visible info note carries the reserved amount + native symbol.
    const note = await screen.findByRole('note')
    expect(note.textContent ?? '').toMatch(/reserved/i)
    expect(note.textContent ?? '').toMatch(/0\.001/)
    expect(note.textContent ?? '').toMatch(/ETH/)

    // Helper was invoked with the active chain + the api key + signer.
    expect(estimateReserveMock).toHaveBeenCalledTimes(1)
    expect(estimateReserveMock).toHaveBeenCalledWith({
      slug: 'eth',
      alchemyApiKey: 'alch-test',
      signerAddress: wallet.address,
    })
  })

  it('clears the info note when the chain changes', async () => {
    const user = userEvent.setup()
    estimateReserveMock.mockResolvedValue({
      totalWei: 10n ** 15n,
      gas: 21_000n,
      mode: 'eip1559',
    })

    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative({ amount: '1' })]),
      makeNetwork('polygon', 'Polygon', [
        makeNative({ symbol: 'POL', name: 'Polygon', amount: '10' }),
      ]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    await user.click(
      screen.getByRole('button', { name: /set amount to max balance/i }),
    )
    expect(await screen.findByRole('note')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /select chain/i }))
    await user.click(await screen.findByRole('menuitem', { name: 'Polygon' }))

    await waitFor(() => {
      expect(screen.queryByRole('note')).toBeNull()
    })
  })

  it('clears the info note when the token changes', async () => {
    const user = userEvent.setup()
    estimateReserveMock.mockResolvedValue({
      totalWei: 10n ** 15n,
      gas: 21_000n,
      mode: 'eip1559',
    })

    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative({ amount: '1' }), makeErc20()]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    await user.click(
      screen.getByRole('button', { name: /set amount to max balance/i }),
    )
    expect(await screen.findByRole('note')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /select token/i }))
    await user.click(await screen.findByRole('menuitem', { name: /USDC/i }))

    await waitFor(() => {
      expect(screen.queryByRole('note')).toBeNull()
    })
  })

  it('clears the info note when the user manually edits the amount', async () => {
    const user = userEvent.setup()
    estimateReserveMock.mockResolvedValue({
      totalWei: 10n ** 15n,
      gas: 21_000n,
      mode: 'eip1559',
    })

    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [makeNative({ amount: '1' })]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    await user.click(
      screen.getByRole('button', { name: /set amount to max balance/i }),
    )
    expect(await screen.findByRole('note')).toBeInTheDocument()

    await user.clear(screen.getByLabelText(/^amount$/i))
    await user.type(screen.getByLabelText(/^amount$/i), '0.5')

    expect(screen.queryByRole('note')).toBeNull()
  })

  it('handles a balance below the gas reserve with amount=0 and an error toast', async () => {
    const user = userEvent.setup()
    // Reserve: 0.001 ETH; balance: 0.0001 ETH → can't even pay gas.
    estimateReserveMock.mockResolvedValue({
      totalWei: 10n ** 15n,
      gas: 21_000n,
      mode: 'eip1559',
    })

    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative({ amount: '0.0001', amountRaw: (10n ** 14n).toString() }),
      ]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    await user.click(
      screen.getByRole('button', { name: /set amount to max balance/i }),
    )

    await waitFor(() => {
      expect(
        (screen.getByLabelText(/^amount$/i) as HTMLInputElement).value,
      ).toBe('0')
    })
    expect(toastErrorMock).toHaveBeenCalledTimes(1)
    expect(
      String(toastErrorMock.mock.calls[0]?.[0] ?? '').toLowerCase(),
    ).toContain('balance too low')
    // No info note in this branch — the toast IS the message.
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('falls back to a 1% buffer + warning toast when the gas helper rejects', async () => {
    const user = userEvent.setup()
    estimateReserveMock.mockRejectedValue(new Error('rpc unavailable'))

    const wallet = makeWallet([
      makeNetwork('eth', 'Ethereum', [
        makeNative({
          amount: '1',
          amountRaw: (10n ** BigInt(ETH_DECIMALS)).toString(),
        }),
      ]),
    ])
    render(<SendForm wallet={wallet} onNext={() => {}} />)

    await user.click(
      screen.getByRole('button', { name: /set amount to max balance/i }),
    )

    // 1 ETH * 99% = 0.99 ETH.
    await waitFor(() => {
      expect(
        (screen.getByLabelText(/^amount$/i) as HTMLInputElement).value,
      ).toBe('0.99')
    })

    expect(toastWarningMock).toHaveBeenCalledTimes(1)
    expect(
      String(toastWarningMock.mock.calls[0]?.[0] ?? '').toLowerCase(),
    ).toContain('1% buffer')

    const note = await screen.findByRole('note')
    expect(note.textContent ?? '').toMatch(/1% buffer/i)
  })
})
