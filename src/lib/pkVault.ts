import { isAddress, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { Address } from '@/types'

/**
 * In-memory private-key vault.
 *
 * Private keys live ONLY in this module's closure — never localStorage,
 * never sessionStorage, never serialized into the Zustand persisted state.
 *
 * Consumers check {@link hasKey} to know whether a wallet is signable but
 * NEVER read the raw key value back out. Only signers (Phase B) pull keys
 * through {@link withKey} which takes a callback — keys never leave this
 * module via a public return value.
 *
 * The vault is wiped on `beforeunload` (see {@link installUnloadCleanup})
 * so closing the tab drops every key.
 */

/**
 * Validate a 0x-prefixed 32-byte (64 hex char) private key.
 *
 * Returns `true` for syntactically-valid PKs; does NOT check whether the
 * key derives to anything meaningful — that's a separate concern.
 *
 * Type predicate narrows to viem's {@link Hex} so the trimmed string can
 * be passed to {@link privateKeyToAccount} without further casts.
 */
export function isPrivateKey(value: string): value is Hex {
  return /^0x[0-9a-fA-F]{64}$/.test(value.trim())
}

/**
 * Derive the EIP-55 checksummed address from a private key.
 * Throws if the input isn't a valid hex private key.
 */
export function deriveAddressFromPrivateKey(pk: string): Address {
  const trimmed = pk.trim()
  if (!isPrivateKey(trimmed)) throw new Error('Not a valid private key')
  const account = privateKeyToAccount(trimmed as Hex)
  return account.address as Address
}

// ---------------------------------------------------------------------------
// Module-scoped vault — the Map is the ENTIRE storage surface. It is
// deliberately not exported and not exposed via any getter, so the only way
// to retrieve a key is through `withKey` (which never returns the key value).
// ---------------------------------------------------------------------------
const vault = new Map<string, Hex>() // lowercase address → private key

/**
 * Store a private key for an address. Both inputs are re-validated to
 * prevent garbage from sneaking in via untyped call sites.
 */
export function setKey(address: Address, privateKey: string): void {
  if (!isAddress(address, { strict: false })) throw new Error('Bad address')
  if (!isPrivateKey(privateKey)) throw new Error('Bad private key')
  vault.set(address.toLowerCase(), privateKey.trim() as Hex)
}

/** Does the vault have a key for this address? */
export function hasKey(address: Address): boolean {
  return vault.has(address.toLowerCase())
}

/** Remove the key for this address (no-op if absent). */
export function removeKey(address: Address): void {
  vault.delete(address.toLowerCase())
}

/** Empty the vault. Used by `clearAllWallets` and the unload listener. */
export function clearAll(): void {
  vault.clear()
}

/**
 * Run a callback with the private key for `address`. Returns `null` if the
 * vault doesn't have a key for that address. Used by Phase B sign/send.
 *
 * The key is passed into the callback but NEVER returned from this function,
 * to make accidental leaks (logs, console, devtools) harder.
 */
export function withKey<T>(
  address: Address,
  fn: (privateKey: Hex) => T,
): T | null {
  const k = vault.get(address.toLowerCase())
  if (!k) return null
  return fn(k)
}

/**
 * Number of keys currently in the vault. Useful for diagnostics; we never
 * expose the address list itself (would leak which wallets are signable to
 * any caller that managed to get a reference).
 */
export function vaultSize(): number {
  return vault.size
}

// ---------------------------------------------------------------------------
// Tab-close cleanup — install once, idempotent.
// ---------------------------------------------------------------------------
let unloadInstalled = false

/**
 * Install a `beforeunload` listener that wipes the vault. Idempotent: safe
 * to call from multiple boot points (App, tests). No-op in SSR / non-window
 * environments.
 */
export function installUnloadCleanup(): void {
  if (unloadInstalled) return
  if (typeof window === 'undefined') return
  window.addEventListener('beforeunload', () => {
    vault.clear()
  })
  unloadInstalled = true
}
