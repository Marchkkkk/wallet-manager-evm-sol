/**
 * Tests for `useWalletBalances` — the React Query ⇄ walletStore bridge +
 * DataLoader-style batcher.
 *
 * Covers:
 *   1. No api key → no fetches; status stays pending
 *   2. Multi-wallet → ONE batched Alchemy call (counts MSW request hits)
 *   3. Single happy path → pending → loading → success
 *   4. Rate-limit retry path actually retries
 *   5. Error path (401) → wallet.status = 'error'
 *   6. No infinite loop (updateWallet call count bounded)
 *   7. Adding a new wallet AFTER first batch → a SECOND batch fires
 */

import type { ReactElement, ReactNode } from 'react'

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { setupServer } from 'msw/node'

import { useWalletBalances } from '@/hooks/useWalletBalances'
import { useWalletStore } from '@/stores/walletStore'
import { makeAlchemyHandlers } from '@/test/alchemyHandlers'
import { cacheClear } from '@/lib/cache'
import { AlchemyError } from '@/lib/alchemyClient'
import type { Address, NetworkData } from '@/types'

// We mock `fetchPortfoliosForWallets` for tests that need to inject specific
// outcomes (errors, retry) that the real network path can't produce
// deterministically.
vi.mock('@/lib/portfolioClient', async (importOriginal) => {
  const mod =
    await importOriginal<typeof import('@/lib/portfolioClient')>()
  return {
    ...mod,
    fetchPortfoliosForWallets: vi.fn(mod.fetchPortfoliosForWallets),
  }
})

// ---- Fixtures --------------------------------------------------------------

const ADDR_A: Address = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const ADDR_B: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'
const ADDR_C: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const API_KEY = 'alchemy-test-key'

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))

beforeEach(() => {
  localStorage.clear()
  cacheClear()
  useWalletStore.setState({ apiKey: '', wallets: [] })
})

afterEach(() => {
  server.resetHandlers()
  vi.clearAllMocks()
})

afterAll(() => server.close())

function makeWrapper(): (p: { children: ReactNode }) => ReactElement {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
  return function Wrapper({ children }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  }
}

/** Seed wallets directly (bypasses validation/dedupe). */
function seedPending(addrs: Address[]): void {
  useWalletStore.setState({
    wallets: addrs.map((address) => ({
      address,
      status: 'pending',
      data: null,
      totalUsd: 0,
      error: undefined,
      retryNonce: 0,
      canSign: false,
    })),
  })
}

// ---- Tests -----------------------------------------------------------------

describe('useWalletBalances — no api key', () => {
  it('does not fire any HTTP requests and leaves the wallet at "pending"', async () => {
    seedPending([ADDR_A])
    // apiKey === '' (default)

    const { rerender } = renderHook(() => useWalletBalances(), {
      wrapper: makeWrapper(),
    })

    await new Promise((r) => setTimeout(r, 100))
    rerender()
    await new Promise((r) => setTimeout(r, 100))

    const wallet = useWalletStore.getState().wallets[0]
    expect(wallet?.status).toBe('pending')
    expect(wallet?.data).toBeNull()
    expect(wallet?.totalUsd).toBe(0)
    expect(wallet?.error).toBeUndefined()

    const { fetchPortfoliosForWallets: spy } = await import(
      '@/lib/portfolioClient'
    )
    expect(vi.mocked(spy)).not.toHaveBeenCalled()
  })
})

describe('useWalletBalances — batching', () => {
  it('3 wallets in one render → 3 Alchemy HTTP requests (1-per-wallet)', async () => {
    // Alchemy enforces a ≤20 (addr × net) slot cap per request. With 12
    // networks we MUST cap addresses-per-batch at 1; otherwise the API
    // rejects with "Maximum number of unique networks is 20". So N wallets
    // → N requests. The DataLoader batcher still coalesces concurrent
    // queryFn calls — just into per-wallet batches rather than wider ones.
    let callCount = 0
    server.events.on('request:start', () => {
      callCount++
    })
    server.use(
      ...makeAlchemyHandlers({
        default: { kind: 'success', pages: [{ tokens: [] }] },
      }),
    )

    useWalletStore.setState({ apiKey: API_KEY })
    seedPending([ADDR_A, ADDR_B, ADDR_C])

    renderHook(() => useWalletBalances(), { wrapper: makeWrapper() })

    await waitFor(
      () => {
        const ws = useWalletStore.getState().wallets
        expect(ws.every((w) => w.status === 'success')).toBe(true)
      },
      { timeout: 3000 },
    )

    expect(callCount).toBe(3)
  })
})

describe('useWalletBalances — happy path', () => {
  it('transitions pending → loading → success with totals computed', async () => {
    server.use(...makeAlchemyHandlers())
    useWalletStore.setState({ apiKey: API_KEY })
    seedPending([ADDR_A])

    renderHook(() => useWalletBalances(), { wrapper: makeWrapper() })

    await waitFor(
      () => {
        const w = useWalletStore.getState().wallets[0]
        expect(w?.status).toBe('success')
      },
      { timeout: 3000 },
    )

    const w = useWalletStore.getState().wallets[0]
    expect(w?.data).not.toBeNull()
    expect(w?.totalUsd).toBe(0)
    expect(Array.isArray(w?.data)).toBe(true)
    expect((w?.data as NetworkData[]).length).toBeGreaterThan(0)
    expect(w?.error).toBeUndefined()
  })

  it('computes totalUsd as the sum across networks when tokens are present', async () => {
    const { fetchPortfoliosForWallets: mockedFetch } = await import(
      '@/lib/portfolioClient'
    )
    const fakeData: NetworkData[] = [
      {
        chainSlug: 'eth',
        chainName: 'Ethereum',
        chainHex: '0x1',
        tokens: [],
        totalUsd: 12.5,
      },
      {
        chainSlug: 'polygon',
        chainName: 'Polygon',
        chainHex: '0x89',
        tokens: [],
        totalUsd: 7.5,
      },
    ]
    vi.mocked(mockedFetch).mockResolvedValueOnce(
      new Map([[ADDR_A.toLowerCase(), fakeData]]),
    )

    useWalletStore.setState({ apiKey: API_KEY })
    seedPending([ADDR_A])

    renderHook(() => useWalletBalances(), { wrapper: makeWrapper() })

    await waitFor(() => {
      const w = useWalletStore.getState().wallets[0]
      expect(w?.status).toBe('success')
    })

    const w = useWalletStore.getState().wallets[0]
    expect(w?.totalUsd).toBe(20)
    expect(w?.data).toEqual(fakeData)
  })
})

describe('useWalletBalances — retry on rate limit', () => {
  it('retries when the queryFn rejects with isRateLimit=true', async () => {
    const { fetchPortfoliosForWallets: mockedFetch } = await import(
      '@/lib/portfolioClient'
    )
    // First call rejects with rate-limit, second resolves successfully.
    vi.mocked(mockedFetch)
      .mockRejectedValueOnce(
        new AlchemyError('Too Many Requests', 429, {
          error: { message: 'rate-limit' },
        }),
      )
      .mockResolvedValueOnce(
        new Map([
          [
            ADDR_A.toLowerCase(),
            [
              {
                chainSlug: 'eth',
                chainName: 'Ethereum',
                chainHex: '0x1',
                tokens: [],
                totalUsd: 0,
              },
            ],
          ],
        ]),
      )

    // Override the wrapper to allow retries.
    const qc = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    })
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    }

    useWalletStore.setState({ apiKey: API_KEY })
    seedPending([ADDR_A])

    renderHook(() => useWalletBalances(), { wrapper: Wrapper })

    await waitFor(
      () => {
        const w = useWalletStore.getState().wallets[0]
        expect(w?.status).toBe('success')
      },
      { timeout: 5000 },
    )

    // Both attempts (one fail + one success) happened.
    expect(vi.mocked(mockedFetch).mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})

describe('useWalletBalances — error path (401)', () => {
  it('mirrors a thrown AlchemyError(401) into wallet.status = "error"', async () => {
    const { fetchPortfoliosForWallets: mockedFetch } = await import(
      '@/lib/portfolioClient'
    )
    vi.mocked(mockedFetch).mockRejectedValueOnce(
      new AlchemyError('Unauthorized', 401, { message: 'bad key' }),
    )

    useWalletStore.setState({ apiKey: API_KEY })
    seedPending([ADDR_A])

    renderHook(() => useWalletBalances(), { wrapper: makeWrapper() })

    await waitFor(() => {
      const w = useWalletStore.getState().wallets[0]
      expect(w?.status).toBe('error')
    })

    const w = useWalletStore.getState().wallets[0]
    expect(w?.error).toBe('Unauthorized')
    expect(w?.data).toBeNull()
  })
})

describe('useWalletBalances — no infinite loop', () => {
  it('updateWallet is called a bounded number of times in the happy path', async () => {
    server.use(...makeAlchemyHandlers())
    useWalletStore.setState({ apiKey: API_KEY })
    seedPending([ADDR_A])

    const original = useWalletStore.getState().updateWallet
    const spy = vi.fn(original)
    useWalletStore.setState({ updateWallet: spy })

    renderHook(() => useWalletBalances(), { wrapper: makeWrapper() })

    await waitFor(() => {
      const w = useWalletStore.getState().wallets[0]
      expect(w?.status).toBe('success')
    })

    await new Promise((r) => setTimeout(r, 200))

    expect(spy.mock.calls.length).toBeLessThan(10)
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(1)
  })
})

describe('useWalletBalances — new wallet after first batch', () => {
  it('adding a wallet AFTER first batch fires another call carrying only the new wallet', async () => {
    let callCount = 0
    const observed: Array<{ address: string }[]> = []
    server.events.on('request:start', async ({ request }) => {
      callCount++
      const body = (await request.clone().json()) as {
        addresses: { address: string }[]
      }
      observed.push(body.addresses)
    })
    server.use(
      ...makeAlchemyHandlers({
        default: { kind: 'success', pages: [{ tokens: [] }] },
      }),
    )

    useWalletStore.setState({ apiKey: API_KEY })
    seedPending([ADDR_A, ADDR_B])

    renderHook(() => useWalletBalances(), { wrapper: makeWrapper() })

    await waitFor(
      () => {
        const ws = useWalletStore.getState().wallets
        expect(ws.every((w) => w.status === 'success')).toBe(true)
      },
      { timeout: 3000 },
    )
    // ADDRESSES_PER_BATCH=1 → 2 wallets means 2 requests, each carrying
    // exactly one address.
    expect(callCount).toBe(2)
    for (const sent of observed) {
      expect(sent).toHaveLength(1)
    }

    // Now add a third wallet — should trigger ONE more call (1 wallet × 12
    // networks fits in the limit), carrying only the new address.
    act(() => {
      useWalletStore.setState({
        wallets: [
          ...useWalletStore.getState().wallets,
          {
            address: ADDR_C,
            status: 'pending',
            data: null,
            totalUsd: 0,
            error: undefined,
            retryNonce: 0,
            canSign: false,
          },
        ],
      })
    })

    await waitFor(
      () => {
        const w = useWalletStore
          .getState()
          .wallets.find((x) => x.address === ADDR_C)
        expect(w?.status).toBe('success')
      },
      { timeout: 3000 },
    )

    expect(callCount).toBe(3)
    // The new call must carry exactly the new wallet (not re-fetch others).
    expect(observed[2]).toHaveLength(1)
    expect(observed[2]?.[0]?.address.toLowerCase()).toBe(ADDR_C.toLowerCase())
  })
})
