/**
 * Smoke test for the 0x MSW factory. Validates that:
 *   - The default success body has every required v2 field
 *   - The liquidity-unavailable shorthand flips the right flag
 *   - The error outcome propagates status + body verbatim
 *   - Per-endpoint sequences are honored
 *
 * Detailed contract tests for `swapClient` live alongside that module.
 */

import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import {
  ZEROX_PRICE_URL,
  ZEROX_QUOTE_URL,
  buildZeroExQuote,
  makeZeroExHandlers,
  type ZeroExResponseBody,
} from '@/test/zeroExHandlers'

describe('makeZeroExHandlers — default success body', () => {
  const server = setupServer(...makeZeroExHandlers())
  beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers(...makeZeroExHandlers())
  })
  afterAll(() => {
    server.close()
  })

  it('GET /price returns the canonical v2 body with liquidityAvailable: true', async () => {
    const res = await fetch(ZEROX_PRICE_URL)
    expect(res.ok).toBe(true)

    const body = (await res.json()) as ZeroExResponseBody
    expect(body.liquidityAvailable).toBe(true)
    expect(typeof body.blockNumber).toBe('string')
    expect(typeof body.buyAmount).toBe('string')
    expect(typeof body.sellAmount).toBe('string')
    expect(typeof body.minBuyAmount).toBe('string')
    expect(body.allowanceTarget).toBeTruthy()
    expect(body.issues).toBeDefined()
    expect(body.issues.allowance).toBeNull()
    expect(body.issues.balance).toBeNull()
    expect(body.issues.simulationIncomplete).toBe(false)
    expect(body.fees).toBeDefined()
    expect(body.route.fills.length).toBeGreaterThan(0)
    expect(body.tokenMetadata).toBeDefined()
    expect(typeof body.totalNetworkFee).toBe('string')
    expect(typeof body.zid).toBe('string')
  })

  it('GET /quote returns the canonical v2 body including transaction', async () => {
    const res = await fetch(ZEROX_QUOTE_URL)
    expect(res.ok).toBe(true)

    const body = (await res.json()) as ZeroExResponseBody
    expect(body.transaction).toBeDefined()
    expect(body.transaction.to).toMatch(/^0x[0-9a-fA-F]{40}$/)
    expect(body.transaction.data).toMatch(/^0x/)
    expect(typeof body.transaction.gas).toBe('string')
    expect(typeof body.transaction.gasPrice).toBe('string')
    expect(typeof body.transaction.value).toBe('string')
  })

  it('rejects forbidden legacy fields (tokenA, price, estimatedPriceImpact)', async () => {
    const res = await fetch(ZEROX_PRICE_URL)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.tokenA).toBeUndefined()
    expect(body.price).toBeUndefined()
    expect(body.estimatedPriceImpact).toBeUndefined()
  })
})

describe('makeZeroExHandlers — liquidity-unavailable', () => {
  const server = setupServer(
    ...makeZeroExHandlers({ default: { kind: 'liquidity-unavailable' } }),
  )
  beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterAll(() => {
    server.close()
  })

  it('returns 200 with liquidityAvailable: false', async () => {
    const res = await fetch(ZEROX_PRICE_URL)
    expect(res.status).toBe(200)
    const body = (await res.json()) as ZeroExResponseBody
    expect(body.liquidityAvailable).toBe(false)
    // allowanceTarget should be cleared when liquidity isn't available.
    expect(body.allowanceTarget).toBeNull()
  })
})

describe('makeZeroExHandlers — error outcome', () => {
  const server = setupServer(
    ...makeZeroExHandlers({
      default: {
        kind: 'error',
        status: 401,
        body: { message: 'Unauthorized', request_id: 'req-42' },
      },
    }),
  )
  beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterAll(() => {
    server.close()
  })

  it('propagates status and body for error outcomes', async () => {
    const res = await fetch(ZEROX_PRICE_URL)
    expect(res.status).toBe(401)
    const body = (await res.json()) as { message: string; request_id: string }
    expect(body.message).toBe('Unauthorized')
    expect(body.request_id).toBe('req-42')
  })
})

describe('makeZeroExHandlers — sequenced outcomes', () => {
  it('priceSequence consumes /price calls FIFO; quoteSequence consumes /quote', async () => {
    const server = setupServer(
      ...makeZeroExHandlers({
        default: { kind: 'success' },
        priceSequence: [
          { kind: 'success', body: { blockNumber: 'price-1' } },
          { kind: 'success', body: { blockNumber: 'price-2' } },
        ],
        quoteSequence: [
          { kind: 'success', body: { blockNumber: 'quote-1' } },
        ],
      }),
    )
    server.listen({ onUnhandledRequest: 'error' })
    try {
      const p1 = (await (await fetch(ZEROX_PRICE_URL)).json()) as ZeroExResponseBody
      const q1 = (await (await fetch(ZEROX_QUOTE_URL)).json()) as ZeroExResponseBody
      const p2 = (await (await fetch(ZEROX_PRICE_URL)).json()) as ZeroExResponseBody
      // After the sequences exhaust, the default kicks in.
      const p3 = (await (await fetch(ZEROX_PRICE_URL)).json()) as ZeroExResponseBody

      expect(p1.blockNumber).toBe('price-1')
      expect(q1.blockNumber).toBe('quote-1')
      expect(p2.blockNumber).toBe('price-2')
      // Default body uses the buildZeroExQuote() block number.
      expect(p3.blockNumber).toBe('20000000')
    } finally {
      server.close()
    }
  })

  it('shared `sequence` is consumed across both endpoints when the dedicated ones are empty', async () => {
    const server = setupServer(
      ...makeZeroExHandlers({
        sequence: [
          { kind: 'success', body: { blockNumber: 'shared-1' } },
          { kind: 'success', body: { blockNumber: 'shared-2' } },
        ],
      }),
    )
    server.listen({ onUnhandledRequest: 'error' })
    try {
      const a = (await (await fetch(ZEROX_PRICE_URL)).json()) as ZeroExResponseBody
      const b = (await (await fetch(ZEROX_QUOTE_URL)).json()) as ZeroExResponseBody
      expect(a.blockNumber).toBe('shared-1')
      expect(b.blockNumber).toBe('shared-2')
    } finally {
      server.close()
    }
  })
})

describe('buildZeroExQuote helper', () => {
  it('returns a sensibly-typed default body', () => {
    const body = buildZeroExQuote()
    expect(body.liquidityAvailable).toBe(true)
    expect(body.transaction.to).toMatch(/^0x[0-9a-fA-F]{40}$/)
  })

  it('shallow-merges overrides over the defaults', () => {
    const body = buildZeroExQuote({ blockNumber: '999' })
    expect(body.blockNumber).toBe('999')
    expect(body.liquidityAvailable).toBe(true)
  })
})
