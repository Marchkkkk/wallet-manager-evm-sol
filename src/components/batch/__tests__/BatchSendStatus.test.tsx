import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { BatchSendStatus } from '@/components/batch/BatchSendStatus'
import type {
  BatchableToken,
  BatchableHolder,
} from '@/hooks/useBatchableTokens'
import type { BatchDraft } from '@/components/batch/BatchSendForm'
import type { BatchExecutionItem } from '@/components/batch/BatchSendPreview'
import type { Address } from '@/types'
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
  sendNative: vi.fn(),
  sendErc20: vi.fn(),
  waitForReceipt: vi.fn(),
  humanizeViemError: (e: unknown) =>
    e instanceof Error ? e.message : String(e),
}))

import { sendErc20, sendNative, waitForReceipt } from '@/lib/txSender'
import { toast } from 'sonner'

const sendNativeMock = vi.mocked(sendNative)
const sendErc20Mock = vi.mocked(sendErc20)
const waitForReceiptMock = vi.mocked(waitForReceipt)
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
  localStorage.clear()
  useWalletStore.setState({
    apiKey: 'alch-test',
    zeroExApiKey: '',
    wallets: [],
  })
  sendNativeMock.mockReset()
  sendErc20Mock.mockReset()
  waitForReceiptMock.mockReset()
  toastMock.success.mockReset()
  toastMock.error.mockReset()
  toastMock.info.mockReset()
})

afterEach(() => {
  cleanup()
})

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const HOLDER_A: Address = '0x1111111111111111111111111111111111111111'
const HOLDER_B: Address = '0x2222222222222222222222222222222222222222'
const HOLDER_C: Address = '0x3333333333333333333333333333333333333333'
const DEST: Address = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
const USDT_ETH = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const HASH_A =
  '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const
const HASH_B =
  '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const
const HASH_C =
  '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc' as const

function makeErc20Token(): BatchableToken {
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
    holders: [],
    totalAmount: '0',
    totalUsd: 0,
  }
}

function makeNativeToken(): BatchableToken {
  return {
    ...makeErc20Token(),
    key: `eth:${NATIVE_TOKEN_SENTINEL}`,
    symbol: 'ETH',
    name: 'Ether',
    decimals: 18,
    contractAddress: NATIVE_TOKEN_SENTINEL,
    isNative: true,
  }
}

function makeHolder(walletAddress: Address): BatchableHolder {
  return {
    walletAddress,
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
  }
}

function makeItem(
  walletAddress: Address,
  overrides: Partial<BatchExecutionItem> = {},
): BatchExecutionItem {
  return {
    ...makeHolder(walletAddress),
    sendAmountWei: 100_000_000n,
    ...overrides,
  }
}

function draftFor(token: BatchableToken): BatchDraft {
  return { destination: DEST, tokenKey: token.key }
}

function renderStatus(
  token: BatchableToken,
  items: BatchExecutionItem[],
  handlers: {
    onDone?: () => void
    onInFlightChange?: (b: boolean) => void
    concurrentTasks?: number
  } = {},
): ReturnType<typeof render> {
  return render(
    <TooltipProvider>
      <BatchSendStatus
        draft={draftFor(token)}
        token={token}
        selectedItems={items}
        concurrentTasks={handlers.concurrentTasks}
        onDone={handlers.onDone ?? (() => {})}
        onInFlightChange={handlers.onInFlightChange}
      />
    </TooltipProvider>,
  )
}

/**
 * Tiny deferred-promise helper used to gate broadcast resolution so the
 * tests can observe the in-flight window deterministically. Each holder
 * gets its own deferred; the test calls `.resolve(hash)` to release one
 * task at a time.
 */
interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function makeReceipt(
  hash: `0x${string}`,
  status: 'success' | 'reverted' = 'success',
) {
  return {
    status,
    transactionHash: hash,
  } as unknown as Awaited<ReturnType<typeof waitForReceipt>>
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BatchSendStatus — all confirmed', () => {
  it('sequentially marks each row confirmed and fires success toast', async () => {
    sendErc20Mock
      .mockResolvedValueOnce(HASH_A)
      .mockResolvedValueOnce(HASH_B)
    waitForReceiptMock
      .mockResolvedValueOnce(makeReceipt(HASH_A))
      .mockResolvedValueOnce(makeReceipt(HASH_B))

    const token = makeErc20Token()
    const items = [makeItem(HOLDER_A), makeItem(HOLDER_B)]
    renderStatus(token, items)

    // Per-row state inspection: both rows arrived at confirmed.
    await waitFor(() => {
      const rows = screen.getAllByText(/^Confirmed$/i)
      expect(rows.length).toBeGreaterThanOrEqual(2)
    })

    // Close enabled.
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })

    expect(toastMock.success).toHaveBeenCalledTimes(1)
    const msg = String(toastMock.success.mock.calls[0]?.[0] ?? '')
    expect(msg).toMatch(/2 confirmed/i)
  })

  it('invokes onInFlightChange(false) once everything is terminal', async () => {
    sendErc20Mock.mockResolvedValueOnce(HASH_A)
    waitForReceiptMock.mockResolvedValueOnce(makeReceipt(HASH_A))

    const token = makeErc20Token()
    const items = [makeItem(HOLDER_A)]
    const onInFlight = vi.fn<(b: boolean) => void>()
    renderStatus(token, items, { onInFlightChange: onInFlight })

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })

    // Last call must be `false` (terminal).
    const lastArg = onInFlight.mock.calls.at(-1)?.[0]
    expect(lastArg).toBe(false)
  })

  it('refreshes each confirmed wallet via retryWallet', async () => {
    sendErc20Mock
      .mockResolvedValueOnce(HASH_A)
      .mockResolvedValueOnce(HASH_B)
    waitForReceiptMock
      .mockResolvedValueOnce(makeReceipt(HASH_A))
      .mockResolvedValueOnce(makeReceipt(HASH_B))

    const retrySpy = vi.spyOn(useWalletStore.getState(), 'retryWallet')
    const token = makeErc20Token()
    const items = [makeItem(HOLDER_A), makeItem(HOLDER_B)]
    renderStatus(token, items)

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })

    expect(retrySpy).toHaveBeenCalledTimes(2)
    expect(retrySpy).toHaveBeenCalledWith(HOLDER_A)
    expect(retrySpy).toHaveBeenCalledWith(HOLDER_B)
  })
})

describe('BatchSendStatus — partial failures', () => {
  it('marks the failing row as failed and keeps going to the next', async () => {
    sendErc20Mock
      .mockResolvedValueOnce(HASH_A) // wallet A: ok
      .mockRejectedValueOnce(new Error('insufficient allowance')) // wallet B: broadcast fails
      .mockResolvedValueOnce(HASH_C) // wallet C: ok
    waitForReceiptMock
      .mockResolvedValueOnce(makeReceipt(HASH_A))
      .mockResolvedValueOnce(makeReceipt(HASH_C))

    const token = makeErc20Token()
    const items = [
      makeItem(HOLDER_A),
      makeItem(HOLDER_B),
      makeItem(HOLDER_C),
    ]
    renderStatus(token, items)

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })

    expect(sendErc20Mock).toHaveBeenCalledTimes(3)
    // Per-wallet rendered states: confirmed / failed / confirmed
    expect(screen.getAllByText(/^Confirmed$/i)).toHaveLength(2)
    expect(screen.getAllByText(/^Failed$/i)).toHaveLength(1)
    expect(screen.getByText(/insufficient allowance/i)).toBeInTheDocument()

    // Summary toast: NOT success (failures present).
    expect(toastMock.success).not.toHaveBeenCalled()
    expect(
      toastMock.info.mock.calls.length + toastMock.error.mock.calls.length,
    ).toBe(1)
  })

  it('marks reverted receipts as failed', async () => {
    sendErc20Mock.mockResolvedValueOnce(HASH_A)
    waitForReceiptMock.mockResolvedValueOnce(makeReceipt(HASH_A, 'reverted'))

    const token = makeErc20Token()
    renderStatus(token, [makeItem(HOLDER_A)])

    await waitFor(() => {
      expect(screen.getByText(/^Failed$/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/reverted on-chain/i)).toBeInTheDocument()
  })
})

describe('BatchSendStatus — Stop button', () => {
  it('marks remaining rows as skipped after Stop', async () => {
    // First broadcast hangs forever so we can press Stop while it's running.
    let resolveA: (h: `0x${string}`) => void = () => {}
    sendErc20Mock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveA = resolve
        }),
    )

    const token = makeErc20Token()
    const items = [makeItem(HOLDER_A), makeItem(HOLDER_B), makeItem(HOLDER_C)]
    renderStatus(token, items)
    const user = userEvent.setup()

    // Wait for row A to enter signing state.
    await waitFor(() => {
      expect(screen.getAllByText(/^Signing…$/i)).toHaveLength(1)
    })

    // Press Stop. Row A's in-flight broadcast resolves, then the loop
    // checks the stop flag and marks B + C as skipped.
    await user.click(
      screen.getByRole('button', { name: /stop after current/i }),
    )

    // Now resolve A's broadcast + receipt so the loop proceeds.
    resolveA(HASH_A)
    waitForReceiptMock.mockResolvedValueOnce(makeReceipt(HASH_A))

    await waitFor(() => {
      // B and C must be skipped after the loop checks the flag again.
      expect(screen.getAllByText(/^Skipped$/i)).toHaveLength(2)
    })
    expect(screen.getByText(/^Confirmed$/i)).toBeInTheDocument()

    // Only ONE broadcast call (A) — B and C never broadcast.
    expect(sendErc20Mock).toHaveBeenCalledTimes(1)
  })
})

describe('BatchSendStatus — Close button', () => {
  it('is disabled while any row is non-terminal', async () => {
    // First broadcast hangs forever.
    sendErc20Mock.mockReturnValueOnce(new Promise(() => {}))
    const token = makeErc20Token()
    renderStatus(token, [makeItem(HOLDER_A)])
    expect(
      screen.getByRole('button', { name: /^close$/i }),
    ).toBeDisabled()
  })

  it('becomes enabled once all rows terminal', async () => {
    sendErc20Mock.mockResolvedValueOnce(HASH_A)
    waitForReceiptMock.mockResolvedValueOnce(makeReceipt(HASH_A))
    const token = makeErc20Token()
    renderStatus(token, [makeItem(HOLDER_A)])
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })
  })
})

describe('BatchSendStatus — native sweeps', () => {
  it('forwards nativeGasOverride to sendNative', async () => {
    sendNativeMock.mockResolvedValueOnce(HASH_A)
    waitForReceiptMock.mockResolvedValueOnce(makeReceipt(HASH_A))

    const token = makeNativeToken()
    const items = [
      makeItem(HOLDER_A, {
        sendAmountWei: 5n * 10n ** 17n, // 0.5 ETH
        nativeGasOverride: {
          gas: 21_000n,
          maxFeePerGas: 100n,
          maxPriorityFeePerGas: 10n,
        },
      }),
    ]
    renderStatus(token, items)

    await waitFor(() => {
      expect(sendNativeMock).toHaveBeenCalledTimes(1)
    })
    const call = sendNativeMock.mock.calls[0]?.[0]
    if (!call) throw new Error('expected sendNative call')
    expect(call.slug).toBe('eth')
    expect(call.signerAddress).toBe(HOLDER_A)
    expect(call.value).toBe(5n * 10n ** 17n)
    expect(call.gas).toBe(21_000n)
    expect(call.maxFeePerGas).toBe(100n)
    expect(call.maxPriorityFeePerGas).toBe(10n)
  })
})

describe('BatchSendStatus — no API key', () => {
  it('marks every row as failed with a clear reason', async () => {
    useWalletStore.setState({
      apiKey: '',
      zeroExApiKey: '',
      wallets: [],
    })
    const token = makeErc20Token()
    renderStatus(token, [makeItem(HOLDER_A), makeItem(HOLDER_B)])

    await waitFor(() => {
      expect(screen.getAllByText(/^Failed$/i)).toHaveLength(2)
    })
    expect(screen.getAllByText(/api key required/i).length).toBeGreaterThan(0)
    expect(sendErc20Mock).not.toHaveBeenCalled()
  })
})

describe('BatchSendStatus — onDone callback', () => {
  it('Close click invokes onDone', async () => {
    sendErc20Mock.mockResolvedValueOnce(HASH_A)
    waitForReceiptMock.mockResolvedValueOnce(makeReceipt(HASH_A))
    const token = makeErc20Token()
    const onDone = vi.fn()
    renderStatus(token, [makeItem(HOLDER_A)], { onDone })
    const user = userEvent.setup()
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })
    await user.click(screen.getByRole('button', { name: /^close$/i }))
    expect(onDone).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------
// Parallel execution via p-limit
// ---------------------------------------------------------------------------

describe('BatchSendStatus — parallel execution', () => {
  const HOLDER_D: Address = '0x4444444444444444444444444444444444444444'
  const HOLDER_E: Address = '0x5555555555555555555555555555555555555555'
  const HASH_D =
    '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd' as const
  const HASH_E =
    '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' as const

  it('runs at most `concurrentTasks` broadcasts in flight at once', async () => {
    // 5 holders, concurrentTasks=3 → at the peak, 3 sends must be active
    // and 2 must still be queued.
    const deferreds = [
      makeDeferred<`0x${string}`>(),
      makeDeferred<`0x${string}`>(),
      makeDeferred<`0x${string}`>(),
      makeDeferred<`0x${string}`>(),
      makeDeferred<`0x${string}`>(),
    ]
    let inFlight = 0
    let maxInFlight = 0
    sendErc20Mock.mockImplementation((args) => {
      inFlight += 1
      if (inFlight > maxInFlight) maxInFlight = inFlight
      // Match the holder to its deferred by address.
      const idx = [HOLDER_A, HOLDER_B, HOLDER_C, HOLDER_D, HOLDER_E].indexOf(
        args.signerAddress,
      )
      const d = deferreds[idx]
      if (!d) throw new Error(`no deferred for ${args.signerAddress}`)
      return d.promise.finally(() => {
        inFlight -= 1
      })
    })
    waitForReceiptMock.mockImplementation(async ({ hash }) =>
      makeReceipt(hash),
    )

    const token = makeErc20Token()
    const items = [
      makeItem(HOLDER_A),
      makeItem(HOLDER_B),
      makeItem(HOLDER_C),
      makeItem(HOLDER_D),
      makeItem(HOLDER_E),
    ]
    renderStatus(token, items, { concurrentTasks: 3 })

    // Wait for the parallel wave to fire — sendErc20 should be called 3x
    // (the cap), no more, until we resolve the first deferreds.
    await waitFor(() => {
      expect(sendErc20Mock).toHaveBeenCalledTimes(3)
    })
    expect(maxInFlight).toBe(3)

    // 3 rows are simultaneously in `signing` or `pending`.
    const signingOrPending = screen
      .queryAllByText(/^(Signing…|Waiting for receipt…)$/i)
      .length
    expect(signingOrPending).toBe(3)
    // Two rows still queued.
    expect(screen.getAllByText(/^Queued$/i)).toHaveLength(2)

    // Release them in order so the queue drains.
    const hashes = [HASH_A, HASH_B, HASH_C, HASH_D, HASH_E]
    for (let i = 0; i < deferreds.length; i++) {
      deferreds[i]!.resolve(hashes[i]!)
    }

    await waitFor(() => {
      expect(screen.getAllByText(/^Confirmed$/i)).toHaveLength(5)
    })
    // Never exceeded the cap even after all five completed.
    expect(maxInFlight).toBe(3)
    expect(sendErc20Mock).toHaveBeenCalledTimes(5)
  })

  it('with Stop pressed mid-flight: queued tasks skip, in-flight finish', async () => {
    // 4 holders, concurrentTasks=2. We resolve A immediately, then press
    // Stop. B is in-flight → completes; C + D are queued → skipped.
    const deferredA = makeDeferred<`0x${string}`>()
    const deferredB = makeDeferred<`0x${string}`>()
    sendErc20Mock.mockImplementation((args) => {
      if (args.signerAddress === HOLDER_A) return deferredA.promise
      if (args.signerAddress === HOLDER_B) return deferredB.promise
      // C and D should never be called — they should skip without running.
      throw new Error(`unexpected broadcast for ${args.signerAddress}`)
    })
    waitForReceiptMock.mockImplementation(async ({ hash }) =>
      makeReceipt(hash),
    )

    const token = makeErc20Token()
    const items = [
      makeItem(HOLDER_A),
      makeItem(HOLDER_B),
      makeItem(HOLDER_C),
      makeItem(HOLDER_D),
    ]
    renderStatus(token, items, { concurrentTasks: 2 })
    const user = userEvent.setup()

    // Wait for A + B to enter signing.
    await waitFor(() => {
      expect(sendErc20Mock).toHaveBeenCalledTimes(2)
    })

    // Press Stop. A + B are still in flight; C + D haven't started.
    await user.click(
      screen.getByRole('button', { name: /stop after current/i }),
    )

    // Resolve the in-flight broadcasts so the tasks complete.
    deferredA.resolve(HASH_A)
    deferredB.resolve(HASH_B)

    await waitFor(() => {
      // A + B confirmed, C + D skipped → all four terminal.
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })
    expect(screen.getAllByText(/^Confirmed$/i)).toHaveLength(2)
    expect(screen.getAllByText(/^Skipped$/i)).toHaveLength(2)
    // C + D never broadcast.
    expect(sendErc20Mock).toHaveBeenCalledTimes(2)
  })

  it('silently clamps concurrentTasks above the max to 10', async () => {
    // 12 holders, concurrentTasks=15 (above max). At the peak we expect
    // EXACTLY 10 broadcasts in flight — never 11+, never 15.
    const holders = Array.from({ length: 12 }, (_, i) => {
      const addr = ('0x' + String(i + 1).padStart(40, '0')) as Address
      return makeItem(addr)
    })
    const deferreds = holders.map(() => makeDeferred<`0x${string}`>())
    let inFlight = 0
    let maxInFlight = 0
    sendErc20Mock.mockImplementation((args) => {
      const idx = holders.findIndex((h) => h.walletAddress === args.signerAddress)
      inFlight += 1
      if (inFlight > maxInFlight) maxInFlight = inFlight
      return deferreds[idx]!.promise.finally(() => {
        inFlight -= 1
      })
    })
    waitForReceiptMock.mockImplementation(async ({ hash }) =>
      makeReceipt(hash),
    )

    const token = makeErc20Token()
    renderStatus(token, holders, { concurrentTasks: 15 })

    // Allow the first wave to fire — should saturate at 10, not 15.
    await waitFor(() => {
      expect(sendErc20Mock).toHaveBeenCalledTimes(10)
    })
    expect(maxInFlight).toBe(10)

    // Drain everything.
    for (let i = 0; i < holders.length; i++) {
      deferreds[i]!.resolve(
        ('0x' + 'a'.repeat(64).slice(0, 63) + String(i)) as `0x${string}`,
      )
    }
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })
    expect(maxInFlight).toBe(10)
    expect(sendErc20Mock).toHaveBeenCalledTimes(12)
  })

  it('clamps concurrentTasks of 0 to 1 (still progresses)', async () => {
    sendErc20Mock
      .mockResolvedValueOnce(HASH_A)
      .mockResolvedValueOnce(HASH_B)
    waitForReceiptMock
      .mockResolvedValueOnce(makeReceipt(HASH_A))
      .mockResolvedValueOnce(makeReceipt(HASH_B))

    const token = makeErc20Token()
    renderStatus(
      token,
      [makeItem(HOLDER_A), makeItem(HOLDER_B)],
      { concurrentTasks: 0 },
    )

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })
    expect(screen.getAllByText(/^Confirmed$/i)).toHaveLength(2)
  })

  it('clamps NaN concurrentTasks to 1', async () => {
    sendErc20Mock.mockResolvedValueOnce(HASH_A)
    waitForReceiptMock.mockResolvedValueOnce(makeReceipt(HASH_A))

    const token = makeErc20Token()
    renderStatus(token, [makeItem(HOLDER_A)], {
      concurrentTasks: Number.NaN,
    })

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })
    expect(screen.getByText(/^Confirmed$/i)).toBeInTheDocument()
  })

  it('with concurrentTasks=1 behaves identically to sequential', async () => {
    // Only one send may be in flight at a time. Use deferreds to assert it.
    const deferredA = makeDeferred<`0x${string}`>()
    const deferredB = makeDeferred<`0x${string}`>()
    let inFlight = 0
    let maxInFlight = 0
    sendErc20Mock.mockImplementation((args) => {
      inFlight += 1
      if (inFlight > maxInFlight) maxInFlight = inFlight
      const d = args.signerAddress === HOLDER_A ? deferredA : deferredB
      return d.promise.finally(() => {
        inFlight -= 1
      })
    })
    waitForReceiptMock.mockImplementation(async ({ hash }) =>
      makeReceipt(hash),
    )

    const token = makeErc20Token()
    renderStatus(
      token,
      [makeItem(HOLDER_A), makeItem(HOLDER_B)],
      { concurrentTasks: 1 },
    )

    // Only the first send fires.
    await waitFor(() => {
      expect(sendErc20Mock).toHaveBeenCalledTimes(1)
    })
    expect(maxInFlight).toBe(1)

    deferredA.resolve(HASH_A)
    await waitFor(() => {
      expect(sendErc20Mock).toHaveBeenCalledTimes(2)
    })
    deferredB.resolve(HASH_B)

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^close$/i }),
      ).toBeEnabled()
    })
    expect(maxInFlight).toBe(1)
  })
})
