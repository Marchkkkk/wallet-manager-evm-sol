import { getAddress, isAddress } from 'viem'
import type { Address } from '@/types'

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
