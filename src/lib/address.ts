import { getAddress, isAddress } from 'viem'
import type { Address } from '@/types'
import {
  deriveAddressFromPrivateKey,
  isPrivateKey,
} from '@/lib/pkVault'

/**
 * Lenient EVM address validity check.
 * Accepts all-lowercase, all-uppercase, and mixed-case (without enforcing EIP-55
 * checksum) — checksumming is applied later via {@link normalizeAddress}.
 */
export function isValidAddress(s: string): boolean {
  return isAddress(s, { strict: false })
}

/**
 * Trim the input and, if valid, return its EIP-55 checksummed form.
 * Never throws. Returns `null` for any invalid input (including whitespace-only).
 */
export function normalizeAddress(s: string): Address | null {
  const trimmed = s.trim()
  if (!isValidAddress(trimmed)) return null
  try {
    return getAddress(trimmed)
  } catch {
    return null
  }
}

/**
 * Split bulk text input into individual raw tokens.
 *
 * Separators: comma, whitespace (space/tab/newline/carriage return). Multiple
 * consecutive separators collapse. Leading/trailing whitespace is dropped.
 * No validation is performed — pair with {@link dedupeAndValidate} for that.
 */
export function parseBulkAddresses(input: string): string[] {
  return input
    .split(/[,\s\t\n\r]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
}

export interface ParsedAddresses {
  /** EIP-55 checksummed, deduped (case-insensitive). First-seen order preserved. */
  valid: Address[]
  /** Raw inputs that failed validation. Order preserved. */
  invalid: string[]
  /** Number of case-insensitive duplicates removed. */
  duplicates: number
}

/**
 * Validate + dedupe a list of raw address tokens.
 *
 * Each token is run through {@link normalizeAddress}; invalid tokens are
 * collected in `invalid` (raw form), valid ones are checksummed and deduped
 * by their lowercased form. `duplicates` counts how many valid entries were
 * collapsed.
 */
export function dedupeAndValidate(rawTokens: string[]): ParsedAddresses {
  const seen = new Set<string>()
  const valid: Address[] = []
  const invalid: string[] = []
  let duplicates = 0

  for (const token of rawTokens) {
    const normalized = normalizeAddress(token)
    if (normalized === null) {
      invalid.push(token)
      continue
    }
    const key = normalized.toLowerCase()
    if (seen.has(key)) {
      duplicates += 1
      continue
    }
    seen.add(key)
    valid.push(normalized)
  }

  return { valid, invalid, duplicates }
}

// ---------------------------------------------------------------------------
// Address-OR-private-key bulk parsing (Phase A)
// ---------------------------------------------------------------------------

export interface ParsedEntry {
  /** EIP-55 checksummed address (either the original or derived from a PK). */
  address: Address
  /** The raw private key string when this entry came from a PK; otherwise null. */
  privateKey: string | null
}

export interface ParsedBulkInput {
  /** Deduped (case-insensitive) entries in first-seen order. */
  entries: ParsedEntry[]
  /** Raw tokens that matched neither an address nor a private key. */
  invalid: string[]
  /** In-input duplicates that were collapsed. */
  duplicates: number
}

/**
 * Parse a bulk input string that can mix EVM addresses and private keys.
 *
 * Tokenisation re-uses {@link parseBulkAddresses} (comma / whitespace /
 * newline separators). For each token:
 *   - `0x` + 64 hex chars → treated as a private key, derived to its address
 *   - valid 40-hex address → checksummed and kept as-is
 *   - anything else       → pushed to `invalid`
 *
 * Dedup is case-insensitive on the resulting address. When the same address
 * appears multiple times AND at least one occurrence was a private key, the
 * PK-bearing entry WINS the dedup — being signable beats being view-only.
 */
export function parseBulkInput(input: string): ParsedBulkInput {
  const tokens = parseBulkAddresses(input)
  // Track entries by lowercased address to dedupe across mixed PK/addr input.
  const byAddress = new Map<string, ParsedEntry>()
  const invalid: string[] = []
  let duplicates = 0

  for (const token of tokens) {
    let entry: ParsedEntry | null = null

    if (isPrivateKey(token)) {
      try {
        const address = deriveAddressFromPrivateKey(token)
        entry = { address, privateKey: token.trim() }
      } catch {
        // Shouldn't happen because isPrivateKey already validated, but
        // belt-and-braces: treat as invalid.
        invalid.push(token)
        continue
      }
    } else if (isAddress(token, { strict: false })) {
      entry = { address: getAddress(token), privateKey: null }
    } else {
      invalid.push(token)
      continue
    }

    const key = entry.address.toLowerCase()
    const existing = byAddress.get(key)
    if (!existing) {
      byAddress.set(key, entry)
      continue
    }

    duplicates += 1
    // PK-bearing entry wins dedup so callers learn the wallet is signable.
    if (existing.privateKey === null && entry.privateKey !== null) {
      byAddress.set(key, entry)
    }
  }

  return {
    entries: Array.from(byAddress.values()),
    invalid,
    duplicates,
  }
}
