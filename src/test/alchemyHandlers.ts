/**
 * MSW v2 request handlers for the Alchemy Portfolio API.
 *
 * Mirrors the shape of `src/test/handlers.ts` for Moralis. Tests pick the
 * mock outcome via `makeAlchemyHandlers({ default: ... })`. Multi-page
 * results are stitched via the `pageKey` cursor — page N's `pageKey` becomes
 * the cursor that fetches page N+1.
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
  default?: MockedAlchemyResponse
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
    data: page.pageKey
      ? { tokens: page.tokens, pageKey: page.pageKey }
      : { tokens: page.tokens },
  })
}

export function makeAlchemyHandlers(opts: MakeAlchemyHandlersOptions = {}) {
  return [
    http.post(ALCHEMY_TOKENS_URL, async ({ request }) => {
      const body = (await request.json().catch(() => ({}))) as AlchemyRequestBody
      const mock = opts.default ?? defaultSuccess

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

      const cursor = body.pageKey
      if (!cursor) return buildPageResponse(pages[0] ?? emptyPage)

      for (let i = 1; i < pages.length; i++) {
        if (pages[i - 1]?.pageKey === cursor) {
          return buildPageResponse(pages[i] ?? emptyPage)
        }
      }
      // Unknown cursor → terminate.
      return buildPageResponse(emptyPage)
    }),
  ]
}

/** Default no-op handlers (returns one empty page). */
export const alchemyHandlers = makeAlchemyHandlers()
