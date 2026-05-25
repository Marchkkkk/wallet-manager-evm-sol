/**
 * MSW v2 request handlers for the Alchemy Portfolio API.
 *
 * Tests pick the mock outcome via `makeAlchemyHandlers({ default: ... })`.
 * Multi-page results are stitched via the `pageKey` cursor — page N's
 * `pageKey` becomes the cursor that fetches page N+1.
 *
 * `pages` is sequenced PER-REQUEST: the handler tracks a request counter so
 * different chunks (e.g. the 1st vs 2nd batch in a 5-wallet test) can resolve
 * to different mock outcomes. To simulate per-batch failures, pass a
 * `sequence` of responses instead of a single `default`.
 */

import { http, HttpResponse } from 'msw'

import type { AlchemyToken } from '@/lib/alchemyClient'

export const ALCHEMY_TOKENS_URL =
  'https://api.g.alchemy.com/data/v1/:apiKey/assets/tokens/by-address'

export interface AlchemyPage {
  tokens: AlchemyToken[]
  /** Set if there's another page after this one. */
  pageKey?: string
}

export type MockedAlchemyResponse =
  | { kind: 'success'; pages: AlchemyPage[] }
  | { kind: 'error'; status: number; body?: unknown; isPlainText?: boolean }

export interface MakeAlchemyHandlersOptions {
  /** Used for every request (or as a fallback when `sequence` runs out). */
  default?: MockedAlchemyResponse
  /**
   * Ordered list of per-INITIAL-REQUEST outcomes. The Nth fresh batch (a POST
   * arriving without a `pageKey`) consumes `sequence[N-1]`. Pagination
   * follow-ups for that batch continue to use the same outcome.
   */
  sequence?: MockedAlchemyResponse[]
}

const emptyPage: AlchemyPage = { tokens: [] }

const defaultSuccess: MockedAlchemyResponse = {
  kind: 'success',
  pages: [emptyPage],
}

interface AlchemyRequestBody {
  pageKey?: string
}

function buildPageResponse(page: AlchemyPage): Response {
  return HttpResponse.json({
    data: {
      tokens: page.tokens,
      pageKey: page.pageKey ?? null,
    },
  })
}

function respond(mock: MockedAlchemyResponse, cursor: string | undefined): Response {
  if (mock.kind === 'error') {
    if (mock.isPlainText && typeof mock.body === 'string') {
      return new HttpResponse(mock.body, {
        status: mock.status,
        headers: { 'content-type': 'text/plain' },
      })
    }
    return HttpResponse.json(
      mock.body ?? { error: { message: `HTTP ${mock.status}` } },
      { status: mock.status },
    )
  }

  const pages = mock.pages
  if (pages.length === 0) return buildPageResponse(emptyPage)

  if (!cursor) return buildPageResponse(pages[0] ?? emptyPage)

  for (let i = 1; i < pages.length; i++) {
    if (pages[i - 1]?.pageKey === cursor) {
      return buildPageResponse(pages[i] ?? emptyPage)
    }
  }
  // Unknown cursor → terminate.
  return buildPageResponse(emptyPage)
}

export function makeAlchemyHandlers(opts: MakeAlchemyHandlersOptions = {}) {
  const sequence = opts.sequence ?? []
  const fallback = opts.default ?? defaultSuccess
  // Track the current outcome for each in-flight batch, keyed by the page
  // cursor we issued. Initial requests (no cursor) consume the next entry
  // from `sequence`.
  const outcomeByCursor = new Map<string, MockedAlchemyResponse>()
  let nextInitialIndex = 0

  return [
    http.post(ALCHEMY_TOKENS_URL, async ({ request }) => {
      const body = (await request.json().catch(() => ({}))) as AlchemyRequestBody
      const cursor = body.pageKey

      let mock: MockedAlchemyResponse
      if (cursor && outcomeByCursor.has(cursor)) {
        mock = outcomeByCursor.get(cursor) ?? fallback
      } else if (!cursor && nextInitialIndex < sequence.length) {
        mock = sequence[nextInitialIndex++] ?? fallback
      } else {
        mock = fallback
      }

      const res = respond(mock, cursor)

      // If we just emitted a paginated success response with a forward
      // cursor, remember which outcome to keep returning for follow-ups.
      if (mock.kind === 'success') {
        const pages = mock.pages
        const matched = !cursor
          ? pages[0]
          : pages.find((_, i) => i > 0 && pages[i - 1]?.pageKey === cursor)
        if (matched?.pageKey) {
          outcomeByCursor.set(matched.pageKey, mock)
        }
      }

      return res
    }),
  ]
}

/** Default no-op handlers (returns one empty page). */
export const alchemyHandlers = makeAlchemyHandlers()
