/**
 * localStorage TTL cache for API responses.
 *
 * Stores values with an embedded timestamp; reads check freshness against a
 * caller-provided `ttlMs`. Expired or malformed entries are evicted
 * defensively so a single corrupted key never sticks around.
 *
 * On SSR / missing-window environments every operation is a no-op
 * (`get` returns `null`, `set` / `delete` / `clear` do nothing).
 *
 * Key namespace: every key is prefixed with `evm-wm-cache:` so `cacheClear()`
 * can wipe our entries without touching unrelated localStorage state.
 */

export interface CacheEntry<T> {
  /** Cached value. */
  v: T
  /** `Date.now()` when the entry was written. */
  t: number
}

const PREFIX = 'evm-wm-cache:'

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * Read a value if it exists and is younger than `ttlMs`.
 * Returns `null` on miss, expiry, parse error, or no-window environments.
 * Side-effect: malformed entries are deleted on encounter.
 */
export function cacheGet<T>(key: string, ttlMs: number): T | null {
  const storage = getStorage()
  if (!storage) return null

  const fullKey = `${PREFIX}${key}`
  let raw: string | null
  try {
    raw = storage.getItem(fullKey)
  } catch {
    return null
  }
  if (raw === null) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // Malformed JSON — clear it so we don't keep paying the parse cost.
    try {
      storage.removeItem(fullKey)
    } catch {
      // ignore
    }
    return null
  }

  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    !('t' in parsed) ||
    !('v' in parsed)
  ) {
    try {
      storage.removeItem(fullKey)
    } catch {
      // ignore
    }
    return null
  }

  const entry = parsed as CacheEntry<T>
  if (typeof entry.t !== 'number') {
    try {
      storage.removeItem(fullKey)
    } catch {
      // ignore
    }
    return null
  }

  if (Date.now() - entry.t > ttlMs) {
    try {
      storage.removeItem(fullKey)
    } catch {
      // ignore
    }
    return null
  }

  return entry.v
}

/**
 * Write `{ v, t: Date.now() }` under the namespaced key. Quota / serialization
 * errors are swallowed (logged via `console.warn`) — a cache write should
 * never crash the app.
 */
export function cacheSet<T>(key: string, value: T): void {
  const storage = getStorage()
  if (!storage) return

  const entry: CacheEntry<T> = { v: value, t: Date.now() }
  try {
    storage.setItem(`${PREFIX}${key}`, JSON.stringify(entry))
  } catch {
    // Quota exceeded or value not serializable. Best-effort: ignore.
  }
}

/** Delete one namespaced key. No-op if absent or no-window. */
export function cacheDelete(key: string): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.removeItem(`${PREFIX}${key}`)
  } catch {
    // ignore
  }
}

/**
 * Remove every key beginning with our prefix. Keys belonging to other apps
 * (or our own non-cache state, e.g. the Zustand `evm-wallet-manager:v1`
 * blob) are left untouched.
 */
export function cacheClear(): void {
  const storage = getStorage()
  if (!storage) return

  // Snapshot the keys first — removing during iteration shifts indices.
  const toDelete: string[] = []
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (k !== null && k.startsWith(PREFIX)) toDelete.push(k)
    }
  } catch {
    return
  }
  for (const k of toDelete) {
    try {
      storage.removeItem(k)
    } catch {
      // ignore individual failure; keep going
    }
  }
}
