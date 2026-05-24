/**
 * MSW v2 request handlers for the Moralis Web3 Data API.
 *
 * `handlers` is the default catch-all (returns an empty token list); tests
 * override behavior per-chain or globally via `makeHandlers({ ... })`.
 */

import { http, HttpResponse } from 'msw'
import type { MoralisTokensResponse } from '@/types'

export const MORALIS_TOKENS_URL =
  'https://deep-index.moralis.io/api/v2.2/wallets/:address/tokens'

/**
 * Per-chain mock outcome.
 *  - `success`: array of pages; the i-th page's `cursor` (if truthy) becomes
 *    the cursor that retrieves page i+1.
 *  - `error`: HTTP error status + JSON body.
 */
export type MockedResponse =
  | { kind: 'success'; pages: MoralisTokensResponse[] }
  | { kind: 'error'; status: number; body?: unknown }

export interface MakeHandlersOptions {
  /** Override response by chain slug (e.g. `eth`, `bsc`). */
  byChain?: Record<string, MockedResponse>
  /** Default response for any chain not listed in `byChain`. */
  default?: MockedResponse
}

const emptyPage: MoralisTokensResponse = {
  cursor: null,
  page: 0,
  page_size: 100,
  result: [],
}

const defaultSuccess: MockedResponse = {
  kind: 'success',
  pages: [emptyPage],
}

function respond(mock: MockedResponse, cursor: string): Response {
  if (mock.kind === 'error') {
    const body = mock.body ?? { message: `HTTP ${mock.status}` }
    return HttpResponse.json(body, { status: mock.status })
  }
  const pages = mock.pages
  if (pages.length === 0) return HttpResponse.json(emptyPage)
  if (cursor === '') return HttpResponse.json(pages[0])
  // Find the page whose immediate predecessor returned this cursor.
  for (let i = 1; i < pages.length; i++) {
    if (pages[i - 1].cursor === cursor) return HttpResponse.json(pages[i])
  }
  // Unknown cursor → terminate the pagination chain.
  return HttpResponse.json(emptyPage)
}

export function makeHandlers(opts: MakeHandlersOptions = {}) {
  return [
    http.get(MORALIS_TOKENS_URL, ({ request }) => {
      const url = new URL(request.url)
      const chain = url.searchParams.get('chain') ?? ''
      const cursor = url.searchParams.get('cursor') ?? ''
      const mock =
        opts.byChain?.[chain] ?? opts.default ?? defaultSuccess
      return respond(mock, cursor)
    }),
  ]
}

/** Default no-op handlers (returns one empty page for any chain). */
export const handlers = makeHandlers()
