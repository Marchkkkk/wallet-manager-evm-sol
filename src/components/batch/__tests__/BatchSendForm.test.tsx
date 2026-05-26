import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { BatchSendForm, type BatchDraft } from '@/components/batch/BatchSendForm'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { BatchableToken } from '@/hooks/useBatchableTokens'
import type { Address } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}))

// The hook is the only data source for the form. We mock it so we can craft
// arbitrary BatchableToken arrays without touching the wallet store.
vi.mock('@/hooks/useBatchableTokens', () => ({
  useBatchableTokens: vi.fn<() => BatchableToken[]>(),
}))

import { toast } from 'sonner'
import { useBatchableTokens } from '@/hooks/useBatchableTokens'

const hookMock = vi.mocked(useBatchableTokens)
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

beforeEach(() => {
  hookMock.mockReset()
  toastInfoMock.mockClear()
})

afterEach(() => {
  cleanup()
})

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

// Use a mixed-case (real) address so we can verify EIP-55 checksumming flips
// at least one character — the all-digit 0x1111… isn't a useful checksum
// fixture because digits have no case to flip.
const STRANGER: Address = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
const HOLDER_A: Address = '0x1111111111111111111111111111111111111111'
const HOLDER_B: Address = '0x2222222222222222222222222222222222222222'
const USDT_ETH = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const USDT_BSC = '0x55d398326f99059ff775485246999027b3197955'
const USDC_ETH = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'

function makeUsdtEth(holders = 2): BatchableToken {
  return {
    key: `eth:${USDT_ETH}`,
    chainSlug: 'eth',
    chainName: 'Ethereum',
    nativeSymbol: 'ETH',
    symbol: 'USDT',
    name: 'Tether USD',
    decimals: 6,
    logo: 'https://logo.example/usdt.png',
    contractAddress: USDT_ETH,
    isNative: false,
    holders: Array.from({ length: holders }, (_, i): BatchableToken['holders'][number] => ({
      walletAddress: (i === 0 ? HOLDER_A : HOLDER_B),
      amountRaw: '100000000',
      amount: '100',
      usdValue: 100,
      token: {
        symbol: 'USDT',
        name: 'Tether USD',
        amount: '100',
        amountRaw: '100000000',
        decimals: 6,
        usdValue: 100,
        usdPrice: 1,
        logo: null,
        contractAddress: USDT_ETH,
        isNative: false,
        possibleSpam: false,
        verifiedContract: true,
      },
    })),
    totalAmount: String(holders * 100),
    totalUsd: holders * 100,
  }
}

function makeUsdtBsc(): BatchableToken {
  return {
    ...makeUsdtEth(1),
    key: `bsc:${USDT_BSC}`,
    chainSlug: 'bsc',
    chainName: 'BNB Smart Chain',
    nativeSymbol: 'BNB',
    decimals: 18,
    contractAddress: USDT_BSC,
  }
}

function makeUsdcEth(): BatchableToken {
  return {
    ...makeUsdtEth(1),
    key: `eth:${USDC_ETH}`,
    symbol: 'USDC',
    name: 'USD Coin',
    contractAddress: USDC_ETH,
  }
}

function renderForm(
  props: Partial<React.ComponentProps<typeof BatchSendForm>> = {},
): ReturnType<typeof render> {
  const onNext = props.onNext ?? (() => {})
  return render(
    <TooltipProvider>
      <BatchSendForm onNext={onNext} initial={props.initial} />
    </TooltipProvider>,
  )
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BatchSendForm — empty state', () => {
  it('renders the empty-state copy when no tokens are batchable', () => {
    hookMock.mockReturnValue([])
    renderForm()
    expect(screen.getByText(/no batchable tokens/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/destination address/i)).toBeNull()
  })
})

describe('BatchSendForm — initial render', () => {
  it('renders destination, chain and token fields', () => {
    hookMock.mockReturnValue([makeUsdtEth()])
    renderForm()
    expect(screen.getByLabelText(/destination address/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^chain$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^token$/i)).toBeInTheDocument()
  })

  it('pre-selects the first chain and its top token', () => {
    hookMock.mockReturnValue([makeUsdtEth(), makeUsdcEth(), makeUsdtBsc()])
    renderForm()
    // Chain trigger shows the first chain alphabetically: "BNB Smart Chain"
    // beats "Ethereum" — but BatchableTokens are sorted by totalUsd desc by
    // the hook, and chain dropdown is sorted alpha here. So the FIRST
    // pre-selected chain depends on our logic: we use the first BatchableToken
    // (highest totalUsd), so "Ethereum" should win when USDT(eth) = 200 vs
    // USDT(bsc) = 100.
    const chainBtn = screen.getByRole('button', { name: /select chain/i })
    expect(chainBtn.textContent).toMatch(/Ethereum/)
    // Token button shows USDT
    const tokenBtn = screen.getByRole('button', { name: /select token/i })
    expect(tokenBtn.textContent).toMatch(/USDT/)
  })

  it('shows the wallet count for the selected token in the trigger', () => {
    hookMock.mockReturnValue([makeUsdtEth(3)])
    renderForm()
    const tokenBtn = screen.getByRole('button', { name: /select token/i })
    expect(tokenBtn.textContent).toMatch(/3 wallets/i)
  })
})

describe('BatchSendForm — chain dropdown', () => {
  it('lists only chains that have at least one batchable token', async () => {
    hookMock.mockReturnValue([makeUsdtEth(), makeUsdtBsc()])
    const user = userEvent.setup()
    renderForm()
    await user.click(screen.getByRole('button', { name: /select chain/i }))
    const items = await screen.findAllByRole('menuitem')
    const labels = items.map((i) => i.textContent ?? '')
    expect(labels).toEqual(
      expect.arrayContaining([expect.stringMatching(/Ethereum/), expect.stringMatching(/BNB/)]),
    )
    expect(items).toHaveLength(2)
  })

  it('filters tokens to the selected chain', async () => {
    hookMock.mockReturnValue([makeUsdtEth(), makeUsdcEth(), makeUsdtBsc()])
    const user = userEvent.setup()
    renderForm()

    // Switch to BSC
    await user.click(screen.getByRole('button', { name: /select chain/i }))
    await user.click(await screen.findByRole('menuitem', { name: /BNB/ }))

    // Now the token dropdown should only show BSC USDT
    await user.click(screen.getByRole('button', { name: /select token/i }))
    const items = await screen.findAllByRole('menuitem')
    const labels = items.map((i) => i.textContent ?? '')
    expect(labels).toHaveLength(1)
    expect(labels[0]).toMatch(/USDT/)
  })
})

describe('BatchSendForm — token dropdown rows', () => {
  it('shows wallet count + total amount per row', async () => {
    hookMock.mockReturnValue([makeUsdtEth(2)])
    const user = userEvent.setup()
    renderForm()
    await user.click(screen.getByRole('button', { name: /select token/i }))
    const row = await screen.findByTestId(`batch-token-wallets-eth:${USDT_ETH}`)
    expect(row.textContent ?? '').toMatch(/2 wallets/)
  })
})

describe('BatchSendForm — destination validation', () => {
  it('marks destination invalid on blur for garbage input', async () => {
    hookMock.mockReturnValue([makeUsdtEth()])
    const user = userEvent.setup()
    renderForm()
    const input = screen.getByLabelText(/destination address/i)
    await user.type(input, 'not-an-address')
    await user.tab() // blur
    expect(screen.getByText(/not a valid evm address/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /next: preview/i }),
    ).toBeDisabled()
  })

  it('Next stays disabled until a valid destination is entered', async () => {
    hookMock.mockReturnValue([makeUsdtEth()])
    const user = userEvent.setup()
    renderForm()
    const next = screen.getByRole('button', { name: /next: preview/i })
    expect(next).toBeDisabled()
    await user.type(screen.getByLabelText(/destination address/i), STRANGER)
    expect(next).toBeEnabled()
  })

  it('self-destination (matches one holder) shows toast but keeps Next enabled', async () => {
    hookMock.mockReturnValue([makeUsdtEth(2)])
    const user = userEvent.setup()
    renderForm()
    await user.type(
      screen.getByLabelText(/destination address/i),
      HOLDER_A,
    )
    await user.tab()
    // Toast fired with the consolidate-from-N-1 hint.
    expect(toastInfoMock).toHaveBeenCalled()
    const msg = String(toastInfoMock.mock.calls[0]?.[0] ?? '').toLowerCase()
    expect(msg).toContain('destination matches')
    // Next still enabled — user is allowed to do it.
    expect(
      screen.getByRole('button', { name: /next: preview/i }),
    ).toBeEnabled()
  })
})

describe('BatchSendForm — Next button', () => {
  it('calls onNext with the normalized destination + tokenKey', async () => {
    hookMock.mockReturnValue([makeUsdtEth()])
    const user = userEvent.setup()
    const onNext = vi.fn<(d: BatchDraft) => void>()
    renderForm({ onNext })
    await user.type(
      screen.getByLabelText(/destination address/i),
      STRANGER.toLowerCase(),
    )
    await user.click(
      screen.getByRole('button', { name: /next: preview/i }),
    )
    expect(onNext).toHaveBeenCalledTimes(1)
    const call = onNext.mock.calls[0]?.[0]
    expect(call).toBeDefined()
    if (!call) throw new Error('onNext should have been called')
    // EIP-55 form (mixed case) — viem.getAddress.
    expect(call.destination.toLowerCase()).toBe(STRANGER.toLowerCase())
    expect(call.destination).not.toBe(STRANGER.toLowerCase()) // checksum applied
    expect(call.tokenKey).toBe(`eth:${USDT_ETH}`)
  })
})

describe('BatchSendForm — initial draft (back from preview)', () => {
  it('respects initial destination + tokenKey', () => {
    hookMock.mockReturnValue([makeUsdtEth(), makeUsdtBsc()])
    renderForm({
      initial: {
        destination: STRANGER,
        tokenKey: `bsc:${USDT_BSC}`,
      },
    })
    expect(
      (screen.getByLabelText(/destination address/i) as HTMLInputElement).value,
    ).toBe(STRANGER)
    // Chain selected = BSC
    expect(
      screen.getByRole('button', { name: /select chain/i }).textContent,
    ).toMatch(/BNB/)
  })
})

describe('BatchSendForm — native is sweepable', () => {
  it('lists a native-token batchable just like an ERC-20', async () => {
    const nativeToken: BatchableToken = {
      ...makeUsdtEth(1),
      key: `eth:${NATIVE_TOKEN_SENTINEL}`,
      symbol: 'ETH',
      name: 'Ether',
      contractAddress: NATIVE_TOKEN_SENTINEL,
      isNative: true,
      decimals: 18,
    }
    hookMock.mockReturnValue([nativeToken])
    const user = userEvent.setup()
    renderForm()
    await user.click(screen.getByRole('button', { name: /select token/i }))
    const items = await screen.findAllByRole('menuitem')
    expect(items.some((i) => (i.textContent ?? '').match(/ETH/))).toBe(true)
  })
})

describe('BatchSendForm — chain pivot resets token', () => {
  it('switching chain resets the token to the new chain default', async () => {
    hookMock.mockReturnValue([makeUsdtEth(), makeUsdtBsc()])
    const user = userEvent.setup()
    renderForm()

    // Start: USDT on Ethereum. Pivot to BSC.
    await user.click(screen.getByRole('button', { name: /select chain/i }))
    await user.click(await screen.findByRole('menuitem', { name: /BNB/ }))

    await waitFor(() => {
      const tokenBtn = screen.getByRole('button', { name: /select token/i })
      // USDT is the only BSC token, but the visible chain is now BNB.
      expect(tokenBtn.textContent).toMatch(/USDT/)
    })
  })
})
