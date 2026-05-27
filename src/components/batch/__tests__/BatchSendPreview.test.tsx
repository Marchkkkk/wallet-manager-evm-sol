import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  BatchSendPreview,
  type BatchConfirmPayload,
} from '@/components/batch/BatchSendPreview'
import type { BatchableToken, BatchableHolder } from '@/hooks/useBatchableTokens'
import type { BatchDraft } from '@/components/batch/BatchSendForm'
import type { Address, NetworkData, TokenBalance, Wallet } from '@/types'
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
  estimateNativeSendGasReserve: vi.fn(),
  sendNative: vi.fn(),
  sendErc20: vi.fn(),
  waitForReceipt: vi.fn(),
  humanizeViemError: (e: unknown) =>
    e instanceof Error ? e.message : String(e),
}))

import {
  estimateGasFee,
  estimateNativeSendGasReserve,
  simulateErc20Send,
  simulateNativeSend,
} from '@/lib/txSender'

const simulateNativeMock = vi.mocked(simulateNativeSend)
const simulateErc20Mock = vi.mocked(simulateErc20Send)
const estimateGasMock = vi.mocked(estimateGasFee)
const estimateReserveMock = vi.mocked(estimateNativeSendGasReserve)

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

const HOLDER_A: Address = '0x1111111111111111111111111111111111111111'
const HOLDER_B: Address = '0x2222222222222222222222222222222222222222'
const DEST: Address = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
const USDT_ETH = '0xdac17f958d2ee523a2206206994597c13d831ec7'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeTokenRow(
  contract: string,
  overrides: Partial<TokenBalance> = {},
): TokenBalance {
  return {
    symbol: 'USDT',
    name: 'Tether USD',
    amount: '100',
    amountRaw: '100000000',
    decimals: 6,
    usdValue: 100,
    usdPrice: 1,
    logo: null,
    contractAddress: contract,
    isNative: false,
    possibleSpam: false,
    verifiedContract: true,
    ...overrides,
  }
}

function makeNativeRow(overrides: Partial<TokenBalance> = {}): TokenBalance {
  return {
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

function makeWallet(
  address: Address,
  data: NetworkData[] | null,
): Wallet {
  return {
    address,
    status: 'success',
    data,
    totalUsd: data?.reduce((s, n) => s + n.totalUsd, 0) ?? 0,
    retryNonce: 0,
    canSign: true,
  }
}

function makeHolder(walletAddress: Address, amountRaw = '100000000'): BatchableHolder {
  return {
    walletAddress,
    amountRaw,
    amount: String(Number(amountRaw) / 1_000_000),
    usdValue: Number(amountRaw) / 1_000_000,
    token: makeTokenRow(USDT_ETH, {
      amountRaw,
      amount: String(Number(amountRaw) / 1_000_000),
    }),
  }
}

function makeBatchToken(holders: BatchableHolder[]): BatchableToken {
  const total = holders.reduce(
    (s, h) => s + BigInt(h.amountRaw),
    0n,
  )
  return {
    key: `eth:${USDT_ETH}`,
    chainSlug: 'eth',
    chainName: 'Ethereum',
    nativeSymbol: 'ETH',
    symbol: 'USDT',
    name: 'Tether USD',
    decimals: 6,
    logo: null,
    contractAddress: USDT_ETH,
    isNative: false,
    holders,
    totalAmount: String(Number(total) / 1_000_000),
    totalUsd: holders.reduce((s, h) => s + h.usdValue, 0),
  }
}

function makeNativeBatchToken(
  holders: BatchableHolder[],
): BatchableToken {
  return {
    key: `eth:${NATIVE_TOKEN_SENTINEL}`,
    chainSlug: 'eth',
    chainName: 'Ethereum',
    nativeSymbol: 'ETH',
    symbol: 'ETH',
    name: 'Ether',
    decimals: 18,
    logo: null,
    contractAddress: NATIVE_TOKEN_SENTINEL,
    isNative: true,
    holders,
    totalAmount: String(holders.length),
    totalUsd: holders.length * 3000,
  }
}

function nativeHolder(
  walletAddress: Address,
  amountRaw = '1000000000000000000',
): BatchableHolder {
  return {
    walletAddress,
    amountRaw,
    amount: '1',
    usdValue: 3000,
    token: makeNativeRow({ amountRaw }),
  }
}

function draftFor(token: BatchableToken): BatchDraft {
  return { destination: DEST, tokenKey: token.key }
}

function renderPreview(
  token: BatchableToken,
  onConfirm?: (payload: BatchConfirmPayload) => void,
  onBack?: () => void,
): ReturnType<typeof render> {
  return render(
    <TooltipProvider>
      <BatchSendPreview
        draft={draftFor(token)}
        token={token}
        onBack={onBack ?? (() => {})}
        onConfirm={onConfirm ?? (() => {})}
      />
    </TooltipProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  simulateNativeMock.mockReset()
  simulateErc20Mock.mockReset()
  estimateGasMock.mockReset()
  estimateReserveMock.mockReset()
  // Default: wallets exist with realistic native+ERC-20 rows.
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: '',
    wallets: [
      makeWallet(HOLDER_A, [
        makeNetwork('eth', 'Ethereum', [
          makeNativeRow({ amount: '1', amountRaw: '1000000000000000000' }),
          makeTokenRow(USDT_ETH),
        ]),
      ]),
      makeWallet(HOLDER_B, [
        makeNetwork('eth', 'Ethereum', [
          makeNativeRow({ amount: '0.5', amountRaw: '500000000000000000' }),
          makeTokenRow(USDT_ETH, { amountRaw: '200000000', amount: '200' }),
        ]),
      ]),
    ],
  })
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BatchSendPreview — basic ERC-20 flow', () => {
  it('renders one row per holder with all rows checked by default', async () => {
    simulateErc20Mock.mockResolvedValue({ ok: true, gas: 60_000n })
    estimateGasMock.mockResolvedValue({
      gas: 60_000n,
      totalWei: 1_000_000_000_000_000n, // 0.001 ETH
      mode: 'eip1559',
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 1n,
    })

    const token = makeBatchToken([makeHolder(HOLDER_A), makeHolder(HOLDER_B)])
    renderPreview(token)

    // Two checkboxes rendered, both checked.
    const cb1 = await screen.findByTestId(`batch-row-checkbox-${HOLDER_A.toLowerCase()}`)
    const cb2 = await screen.findByTestId(`batch-row-checkbox-${HOLDER_B.toLowerCase()}`)
    expect(cb1).toHaveAttribute('data-state', 'checked')
    expect(cb2).toHaveAttribute('data-state', 'checked')

    // Confirm enabled.
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /confirm/i }),
      ).toBeEnabled()
    })
  })

  it('updates totals when a row is unchecked', async () => {
    simulateErc20Mock.mockResolvedValue({ ok: true, gas: 60_000n })
    estimateGasMock.mockResolvedValue({
      gas: 60_000n,
      totalWei: 1_000_000_000_000_000n,
      mode: 'eip1559',
      maxFeePerGas: 10n,
    })

    const token = makeBatchToken([
      makeHolder(HOLDER_A, '100000000'), // 100 USDT
      makeHolder(HOLDER_B, '200000000'), // 200 USDT
    ])
    renderPreview(token)
    const user = userEvent.setup()

    await waitFor(() => {
      expect(screen.getByTestId('batch-total-amount').textContent).toMatch(
        /300/,
      )
    })

    await user.click(
      screen.getByTestId(`batch-row-checkbox-${HOLDER_B.toLowerCase()}`),
    )

    await waitFor(() => {
      // Now only HOLDER_A counted → 100 USDT total.
      expect(screen.getByTestId('batch-total-amount').textContent).toMatch(
        /^100/,
      )
    })
  })

  it('disables Confirm when zero rows are selected', async () => {
    simulateErc20Mock.mockResolvedValue({ ok: true, gas: 60_000n })
    estimateGasMock.mockResolvedValue({
      gas: 60_000n,
      totalWei: 1_000_000_000_000_000n,
      mode: 'eip1559',
      maxFeePerGas: 10n,
    })

    const token = makeBatchToken([makeHolder(HOLDER_A)])
    renderPreview(token)
    const user = userEvent.setup()

    const cb = await screen.findByTestId(
      `batch-row-checkbox-${HOLDER_A.toLowerCase()}`,
    )
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /confirm/i }),
      ).toBeEnabled()
    })
    await user.click(cb)
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /confirm/i }),
      ).toBeDisabled()
    })
  })

  it('Confirm hands the filtered list to onConfirm', async () => {
    simulateErc20Mock.mockResolvedValue({ ok: true, gas: 60_000n })
    estimateGasMock.mockResolvedValue({
      gas: 60_000n,
      totalWei: 1_000_000_000_000_000n,
      mode: 'eip1559',
      maxFeePerGas: 10n,
    })

    const token = makeBatchToken([
      makeHolder(HOLDER_A, '100000000'),
      makeHolder(HOLDER_B, '200000000'),
    ])
    const onConfirm = vi.fn<(payload: BatchConfirmPayload) => void>()
    renderPreview(token, onConfirm)
    const user = userEvent.setup()

    // Wait for both rows ready.
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /confirm/i }),
      ).toBeEnabled()
    })

    // Uncheck HOLDER_A, keeping HOLDER_B.
    await user.click(
      screen.getByTestId(`batch-row-checkbox-${HOLDER_A.toLowerCase()}`),
    )

    await user.click(screen.getByRole('button', { name: /confirm/i }))

    expect(onConfirm).toHaveBeenCalledTimes(1)
    const payload = onConfirm.mock.calls[0]?.[0]
    if (!payload) throw new Error('payload missing')
    const items = payload.items
    expect(items).toHaveLength(1)
    expect(items[0]?.walletAddress).toBe(HOLDER_B)
    // ERC-20: full amount, no native gas override.
    expect(items[0]?.sendAmountWei).toBe(200_000_000n)
    expect(items[0]?.nativeGasOverride).toBeUndefined()
    // Concurrency defaults to 1 when the input wasn't touched.
    expect(payload.concurrentTasks).toBe(1)
  })

  it('shows the per-row gas estimate in native + USD once ready', async () => {
    simulateErc20Mock.mockResolvedValue({ ok: true, gas: 60_000n })
    estimateGasMock.mockResolvedValue({
      gas: 60_000n,
      totalWei: 1_000_000_000_000_000n, // 0.001 ETH
      mode: 'eip1559',
      maxFeePerGas: 10n,
    })

    const token = makeBatchToken([makeHolder(HOLDER_A)])
    renderPreview(token)

    await waitFor(() => {
      // Wallet A native USD price = 3000 (from fixture), 0.001 ETH * 3000 = $3.00
      expect(screen.getByTestId('batch-total-gas').textContent).toMatch(
        /0\.001 ETH/,
      )
      expect(screen.getByTestId('batch-total-gas-usd').textContent).toMatch(
        /\$3\.00/,
      )
    })
  })
})

describe('BatchSendPreview — sim revert warning (non-blocking)', () => {
  it('renders the revert warning icon but keeps the row selectable', async () => {
    simulateErc20Mock.mockResolvedValue({
      ok: false,
      reason: 'execution reverted: paused',
    })
    estimateGasMock.mockResolvedValue({
      gas: 100_000n,
      totalWei: 1_000_000_000_000_000n,
      mode: 'eip1559',
      maxFeePerGas: 10n,
    })

    const token = makeBatchToken([makeHolder(HOLDER_A)])
    renderPreview(token)

    await waitFor(() => {
      expect(screen.getByTestId('batch-warn-revert')).toBeInTheDocument()
    })
    // Row still checked.
    const cb = screen.getByTestId(`batch-row-checkbox-${HOLDER_A.toLowerCase()}`)
    expect(cb).toHaveAttribute('data-state', 'checked')
    // Confirm still enabled.
    expect(
      screen.getByRole('button', { name: /confirm/i }),
    ).toBeEnabled()
  })
})

describe('BatchSendPreview — native sweep', () => {
  it('subtracts the per-wallet gas reserve from the sent amount', async () => {
    // Reserve: 0.001 ETH (1e15 wei). Balance: 1 ETH (1e18 wei).
    estimateReserveMock.mockResolvedValue({
      totalWei: 10n ** 15n,
      gas: 21_000n,
      mode: 'eip1559',
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 1n,
    })
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21_000n })

    const holder = nativeHolder(HOLDER_A)
    const token = makeNativeBatchToken([holder])
    const onConfirm = vi.fn<(payload: BatchConfirmPayload) => void>()
    renderPreview(token, onConfirm)
    const user = userEvent.setup()

    // Amount cell shows the post-reserve human number (1 - 0.001 = 0.999).
    await waitFor(() => {
      const cell = screen.getByTestId(
        `batch-row-amount-${HOLDER_A.toLowerCase()}`,
      )
      expect(cell.textContent ?? '').toMatch(/0\.999/)
      expect(cell.textContent ?? '').toMatch(/gas reserve/)
    })

    await user.click(screen.getByRole('button', { name: /confirm/i }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    const payload = onConfirm.mock.calls[0]?.[0]
    if (!payload) throw new Error('payload missing')
    const items = payload.items
    expect(items).toHaveLength(1)
    expect(items[0]?.sendAmountWei).toBe(10n ** 18n - 10n ** 15n)
    expect(items[0]?.nativeGasOverride).toBeDefined()
    expect(items[0]?.nativeGasOverride?.gas).toBe(21_000n)
    expect(items[0]?.nativeGasOverride?.maxFeePerGas).toBe(10n)
  })

  it('auto-unchecks and warns when balance <= reserve', async () => {
    estimateReserveMock.mockResolvedValue({
      totalWei: 2n * 10n ** 18n, // 2 ETH reserve
      gas: 21_000n,
      mode: 'eip1559',
      maxFeePerGas: 10n,
    })
    simulateNativeMock.mockResolvedValue({ ok: true, gas: 21_000n })

    const holder = nativeHolder(HOLDER_A, '1000000000000000000') // 1 ETH balance
    const token = makeNativeBatchToken([holder])
    renderPreview(token)

    await waitFor(() => {
      expect(screen.getByTestId('batch-warn-underfunded')).toBeInTheDocument()
    })
    const cb = screen.getByTestId(
      `batch-row-checkbox-${HOLDER_A.toLowerCase()}`,
    )
    expect(cb).toHaveAttribute('data-state', 'unchecked')
    expect(cb).toBeDisabled()
  })
})

describe('BatchSendPreview — Concurrent tasks input', () => {
  // The estimator mocks fire once the preview mounts; resolve them so the
  // Confirm button is enabled in time for the click in the payload test.
  beforeEach(() => {
    simulateErc20Mock.mockResolvedValue({ ok: true, gas: 60_000n })
    estimateGasMock.mockResolvedValue({
      gas: 60_000n,
      totalWei: 1_000_000_000_000_000n,
      mode: 'eip1559',
      maxFeePerGas: 10n,
    })
  })

  it('renders with a default value of 1', async () => {
    const token = makeBatchToken([makeHolder(HOLDER_A)])
    renderPreview(token)
    const input = await screen.findByTestId('batch-concurrent-input')
    expect((input as HTMLInputElement).value).toBe('1')
  })

  it('accepts a typed value within range (5)', async () => {
    const token = makeBatchToken([makeHolder(HOLDER_A)])
    renderPreview(token)
    const user = userEvent.setup()
    const input = (await screen.findByTestId(
      'batch-concurrent-input',
    )) as HTMLInputElement

    await user.clear(input)
    await user.type(input, '5')
    expect(input.value).toBe('5')
  })

  it('clamps values above the max (15 → 10)', async () => {
    const token = makeBatchToken([makeHolder(HOLDER_A)])
    renderPreview(token)
    const user = userEvent.setup()
    const input = (await screen.findByTestId(
      'batch-concurrent-input',
    )) as HTMLInputElement

    await user.clear(input)
    await user.type(input, '15')
    // After typing "1" the field reads "1", then "15" clamps to "10".
    expect(input.value).toBe('10')
  })

  it('clamps values below the min (0 → 1)', async () => {
    const token = makeBatchToken([makeHolder(HOLDER_A)])
    renderPreview(token)
    const user = userEvent.setup()
    const input = (await screen.findByTestId(
      'batch-concurrent-input',
    )) as HTMLInputElement

    await user.clear(input)
    await user.type(input, '0')
    expect(input.value).toBe('1')
  })

  it('clears the field transiently then restores default on blur', async () => {
    const token = makeBatchToken([makeHolder(HOLDER_A)])
    renderPreview(token)
    const user = userEvent.setup()
    const input = (await screen.findByTestId(
      'batch-concurrent-input',
    )) as HTMLInputElement

    await user.clear(input)
    // Transient: empty allowed so the user can retype from scratch.
    expect(input.value).toBe('')
    // Tab away → blur fires → default re-appears.
    await user.tab()
    expect(input.value).toBe('1')
  })

  it('falls back to default in the payload even when field is empty', async () => {
    const token = makeBatchToken([makeHolder(HOLDER_A)])
    const onConfirm = vi.fn<(payload: BatchConfirmPayload) => void>()
    renderPreview(token, onConfirm)
    const user = userEvent.setup()

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /confirm/i }),
      ).toBeEnabled()
    })

    const input = (await screen.findByTestId(
      'batch-concurrent-input',
    )) as HTMLInputElement
    await user.clear(input)
    // Click Confirm WITHOUT tabbing away — payload should still receive 1.
    await user.click(screen.getByRole('button', { name: /confirm/i }))

    const payload = onConfirm.mock.calls[0]?.[0]
    if (!payload) throw new Error('payload missing')
    expect(payload.concurrentTasks).toBe(1)
  })

  it('passes the chosen concurrency to onConfirm', async () => {
    const token = makeBatchToken([makeHolder(HOLDER_A)])
    const onConfirm = vi.fn<(payload: BatchConfirmPayload) => void>()
    renderPreview(token, onConfirm)
    const user = userEvent.setup()

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /confirm/i }),
      ).toBeEnabled()
    })

    const input = (await screen.findByTestId(
      'batch-concurrent-input',
    )) as HTMLInputElement
    await user.clear(input)
    await user.type(input, '4')

    await user.click(screen.getByRole('button', { name: /confirm/i }))

    expect(onConfirm).toHaveBeenCalledTimes(1)
    const payload = onConfirm.mock.calls[0]?.[0]
    if (!payload) throw new Error('payload missing')
    expect(payload.concurrentTasks).toBe(4)
    expect(payload.items).toHaveLength(1)
  })

  it('still passes a clamped value of 10 when user types 99', async () => {
    const token = makeBatchToken([makeHolder(HOLDER_A)])
    const onConfirm = vi.fn<(payload: BatchConfirmPayload) => void>()
    renderPreview(token, onConfirm)
    const user = userEvent.setup()

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /confirm/i }),
      ).toBeEnabled()
    })

    const input = (await screen.findByTestId(
      'batch-concurrent-input',
    )) as HTMLInputElement
    await user.clear(input)
    await user.type(input, '99')

    await user.click(screen.getByRole('button', { name: /confirm/i }))

    const payload = onConfirm.mock.calls[0]?.[0]
    if (!payload) throw new Error('payload missing')
    expect(payload.concurrentTasks).toBe(10)
  })
})

describe('BatchSendPreview — onBack', () => {
  it('calls onBack when Back is clicked', async () => {
    simulateErc20Mock.mockResolvedValue({ ok: true, gas: 60_000n })
    estimateGasMock.mockResolvedValue({
      gas: 60_000n,
      totalWei: 1n,
      mode: 'legacy',
      gasPrice: 1n,
    })

    const token = makeBatchToken([makeHolder(HOLDER_A)])
    const onBack = vi.fn()
    renderPreview(token, undefined, onBack)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^back$/i }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})
