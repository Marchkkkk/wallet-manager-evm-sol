import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  cacheClear,
  cacheDelete,
  cacheGet,
  cacheSet,
} from '@/lib/cache'

const PREFIX = 'evm-wm-cache:'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('cacheGet — missing key', () => {
  it('returns null when the key has never been set', () => {
    expect(cacheGet<number>('does-not-exist', 1000)).toBeNull()
  })
})

describe('cacheSet + cacheGet — happy path', () => {
  it('round-trips a value within the TTL window', () => {
    cacheSet('foo', { x: 1, y: 'two' })
    const got = cacheGet<{ x: number; y: string }>('foo', 60_000)
    expect(got).toEqual({ x: 1, y: 'two' })
  })

  it('round-trips primitive values too', () => {
    cacheSet('n', 42)
    expect(cacheGet<number>('n', 60_000)).toBe(42)

    cacheSet('s', 'hello')
    expect(cacheGet<string>('s', 60_000)).toBe('hello')

    cacheSet<unknown[]>('a', [1, 2, 3])
    expect(cacheGet<unknown[]>('a', 60_000)).toEqual([1, 2, 3])
  })
})

describe('cacheGet — TTL expiry', () => {
  it('returns null and evicts when the value is older than ttlMs', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    cacheSet('expiring', 'still-good')
    expect(cacheGet<string>('expiring', 60_000)).toBe('still-good')

    vi.advanceTimersByTime(61_000)
    expect(cacheGet<string>('expiring', 60_000)).toBeNull()

    // Side-effect: stale entry was removed from storage.
    expect(localStorage.getItem(`${PREFIX}expiring`)).toBeNull()
  })
})

describe('cacheDelete', () => {
  it('removes a single namespaced key', () => {
    cacheSet('keep', 1)
    cacheSet('drop', 2)
    cacheDelete('drop')
    expect(cacheGet<number>('keep', 60_000)).toBe(1)
    expect(cacheGet<number>('drop', 60_000)).toBeNull()
  })

  it('is a no-op for missing keys', () => {
    expect(() => cacheDelete('never-set')).not.toThrow()
  })
})

describe('cacheClear', () => {
  it('removes every namespaced key', () => {
    cacheSet('a', 1)
    cacheSet('b', 2)
    cacheSet('c', 3)
    cacheClear()
    expect(cacheGet<number>('a', 60_000)).toBeNull()
    expect(cacheGet<number>('b', 60_000)).toBeNull()
    expect(cacheGet<number>('c', 60_000)).toBeNull()
  })

  it('leaves non-namespaced localStorage entries intact', () => {
    localStorage.setItem('foreign-key', 'do-not-touch')
    localStorage.setItem('evm-wallet-manager:v1', '{"state":{}}')

    cacheSet('a', 1)
    cacheSet('b', 2)
    cacheClear()

    expect(localStorage.getItem('foreign-key')).toBe('do-not-touch')
    expect(localStorage.getItem('evm-wallet-manager:v1')).toBe('{"state":{}}')
    expect(cacheGet<number>('a', 60_000)).toBeNull()
  })
})

describe('cacheSet — quota / serialization errors', () => {
  it('swallows errors thrown by localStorage.setItem', () => {
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      })

    expect(() => cacheSet('quota', { big: 'value' })).not.toThrow()
    expect(spy).toHaveBeenCalled()
  })
})

describe('cacheGet — malformed JSON', () => {
  it('returns null and removes the bad key when JSON.parse fails', () => {
    localStorage.setItem(`${PREFIX}corrupted`, '{not-json')

    expect(cacheGet<unknown>('corrupted', 60_000)).toBeNull()
    expect(localStorage.getItem(`${PREFIX}corrupted`)).toBeNull()
  })

  it('returns null when the parsed value lacks the {v,t} shape', () => {
    localStorage.setItem(`${PREFIX}bad-shape`, JSON.stringify({ hello: 1 }))
    expect(cacheGet<unknown>('bad-shape', 60_000)).toBeNull()
    expect(localStorage.getItem(`${PREFIX}bad-shape`)).toBeNull()
  })

  it('returns null when t is not a number', () => {
    localStorage.setItem(
      `${PREFIX}bad-t`,
      JSON.stringify({ v: 'x', t: 'not-a-number' }),
    )
    expect(cacheGet<unknown>('bad-t', 60_000)).toBeNull()
    expect(localStorage.getItem(`${PREFIX}bad-t`)).toBeNull()
  })
})
