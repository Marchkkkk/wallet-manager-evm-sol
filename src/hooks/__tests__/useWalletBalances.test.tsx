/**
 * Tests for `useWalletBalances` — the React Query ⇄ walletStore bridge.
 *
 * The bridge is the highest-risk surface in the project; this file exercises
 * the four corners that historically break in this kind of code:
 *
 *   1. Disabled queries (no `apiKey`)            — no fetches, no store writes
 *   2. Happy-path success (pending→loading→success)
 *   3. Already-success wallet                    — no refetch, MSW never hit
 *   4. Error propagation                         — RQ error → store `error`
 *   5. No infinite loop                          — `updateWallet` call count is bounded
 *
 * `fetchWalletPortfolio` is mocked with a delegating wrapper. The default
 * implementation calls through to the real module (which goes via MSW),
 * but individual tests override behaviour with `mockRejectedValueOnce`/
 * `mockResolvedValueOnce` when they need to inject a non-MSW outcome
 * (specifically the 401 error case — the real `fetchWalletPortfolio`
 * SWALLOWS per-chain errors via `Promise.allSettled`, so MSW alone can't
 * produce a thrown queryFn).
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
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { setupServer } from 'msw/node'

import { useWalletBalances } from '@/hooks/useWalletBalances'
import { useWalletStore } from '@/stores/walletStore'
import { makeHandlers } from '@/test/handlers'
import { makeAlchemyHandlers } from '@/test/alchemyHandlers'
import { MoralisError } from '@/lib/moralisClient'
import type { Address, NetworkData } from '@/types'

// `fetchWalletPortfolio` is the queryFn. The real implementation swallows
// per-chain errors, so to test the error path we replace it with a vitest
// mock that delegates to the real module by default.
vi.mock('@/lib/portfolioClient', async (importOriginal) => {
  const mod =
    await importOriginal<typeof import('@/lib/portfolioClient')>()
  return {
    ...mod,
    fetchWalletPortfolio: vi.fn(mod.fetchWalletPortfolio),
  }
})

// ---- Fixtures --------------------------------------------------------------

const ADDR: Address = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const MORALIS_KEY = 'moralis-test-key'
const ALCHEMY_KEY = 'alchemy-test-key'

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))

beforeEach(() => {
  localStorage.clear()
  useWalletStore.setState({ apiKey: '', alchemyApiKey: '', wallets: [] })
})

afterEach(() => {
  server.resetHandlers()
  // Clear call history but keep the vi.mock factory in place so subsequent
  // tests still go through the delegating wrapper.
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

/** Seed one pending wallet directly (bypasses the address-validation path). */
function seedOnePending(address: Address = ADDR): void {
  useWalletStore.setState({
    wallets: [
      {
        address,
        status: 'pending',
        data: null,
        totalUsd: 0,
        error: undefined,
        retryNonce: 0,
      },
    ],
  })
}

// ---- Tests -----------------------------------------------------------------

describe('useWalletBalances — no api key', () => {
  it('does not fire any HTTP requests and leaves the wallet at "pending"', async () => {
    // No MSW handler registered + `onUnhandledRequest: 'error'`.
    // Any actual fetch will fail the test, asserting that no query fired.
    seedOnePending()
    // apiKey === '' (default)

    const { rerender } = renderHook(() => useWalletBalances(), {
      wrapper: makeWrapper(),
    })

    // Give RQ a tick to settle.
    await new Promise((r) => setTimeout(r, 50))
    rerender()
    await new Promise((r) => setTimeout(r, 50))

    const wallet = useWalletStore.getState().wallets[0]
    expect(wallet?.status).toBe('pending')
    expect(wallet?.data).toBeNull()
    expect(wallet?.totalUsd).toBe(0)
    expect(wallet?.error).toBeUndefined()
  })
})

describe('useWalletBalances — happy path', () => {
  it('transitions pending → loading → success with totals computed', async () => {
    // Default success handlers for BOTH backends (empty token lists).
    server.use(...makeHandlers(), ...makeAlchemyHandlers())

    useWalletStore.setState({
      apiKey: MORALIS_KEY,
      alchemyApiKey: ALCHEMY_KEY,
    })
    seedOnePending()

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
    // totalUsd === sum of every network's totalUsd. With empty token lists,
    // every NetworkData.totalUsd is 0 → grand total is 0. The data array
    // itself must still have one entry per CHAIN.
    expect(w?.totalUsd).toBe(0)
    expect(Array.isArray(w?.data)).toBe(true)
    expect((w?.data as NetworkData[]).length).toBeGreaterThan(0)
    expect(w?.error).toBeUndefined()
  })

  it('computes totalUsd as the sum across networks when tokens are present', async () => {
    const { fetchWalletPortfolio: mockedFetch } = await import(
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
    vi.mocked(mockedFetch).mockResolvedValueOnce(fakeData)

    useWalletStore.setState({
      apiKey: MORALIS_KEY,
      alchemyApiKey: ALCHEMY_KEY,
    })
    seedOnePending()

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

describe('useWalletBalances — already-success wallet', () => {
  it('does not refetch a wallet already in "success" state', async () => {
    // No handlers registered → any HTTP request would error.
    const preloadedData: NetworkData[] = [
      {
        chainSlug: 'eth',
        chainName: 'Ethereum',
        chainHex: '0x1',
        tokens: [],
        totalUsd: 42,
      },
    ]
    useWalletStore.setState({
      apiKey: MORALIS_KEY,
      alchemyApiKey: ALCHEMY_KEY,
      wallets: [
        {
          address: ADDR,
          status: 'success',
          data: preloadedData,
          totalUsd: 42,
          error: undefined,
          retryNonce: 0,
        },
      ],
    })

    renderHook(() => useWalletBalances(), { wrapper: makeWrapper() })

    // Let RQ + effects settle.
    await new Promise((r) => setTimeout(r, 100))

    const w = useWalletStore.getState().wallets[0]
    expect(w?.status).toBe('success')
    expect(w?.totalUsd).toBe(42)
    expect(w?.data).toEqual(preloadedData)

    const { fetchWalletPortfolio: mockedFetch } = await import(
      '@/lib/portfolioClient'
    )
    expect(vi.mocked(mockedFetch)).not.toHaveBeenCalled()
  })
})

describe('useWalletBalances — error path', () => {
  it('mirrors a thrown MoralisError into wallet.status = "error" with the message', async () => {
    const { fetchWalletPortfolio: mockedFetch } = await import(
      '@/lib/portfolioClient'
    )
    vi.mocked(mockedFetch).mockRejectedValueOnce(
      new MoralisError('Unauthorized', 401, { message: 'bad key' }),
    )

    useWalletStore.setState({
      apiKey: MORALIS_KEY,
      alchemyApiKey: ALCHEMY_KEY,
    })
    seedOnePending()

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
    server.use(...makeHandlers(), ...makeAlchemyHandlers())

    useWalletStore.setState({
      apiKey: MORALIS_KEY,
      alchemyApiKey: ALCHEMY_KEY,
    })
    seedOnePending()

    // Spy on updateWallet by replacing it with a counter that delegates.
    const original = useWalletStore.getState().updateWallet
    const spy = vi.fn(original)
    useWalletStore.setState({ updateWallet: spy })

    renderHook(() => useWalletBalances(), { wrapper: makeWrapper() })

    await waitFor(() => {
      const w = useWalletStore.getState().wallets[0]
      expect(w?.status).toBe('success')
    })

    // Give any stray follow-up effects time to fire so we'd catch a loop.
    await new Promise((r) => setTimeout(r, 200))

    // Legitimate flow: pending → loading → success ⇒ 2 calls.
    // A spy count of 100+ would indicate a render-update-render storm.
    expect(spy.mock.calls.length).toBeLessThan(10)
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(1)
  })
})
