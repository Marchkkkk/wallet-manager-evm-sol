import { getAddress, isAddress } from 'viem'
import type { Address } from '@/types'
import {
  deriveAccountFromMnemonic,
  deriveAddressFromPrivateKey,
  isMnemonic,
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
 * Parse a bulk input string that can mix EVM addresses, private keys, AND
 * BIP-39 mnemonics.
 *
 * Strategy:
 *   1. Split the input on NEWLINES first. This lets a single line contain
 *      a 12/15/18/21/24-word mnemonic (which is space-separated) without
 *      getting shredded into invalid tokens.
 *   2. For each line, trim and classify:
 *      - Whole line is a valid BIP-39 mnemonic → derive account 0
 *        (BIP-44 path `m/44'/60'/0'/0/0`, MetaMask-compatible) and treat as
 *        a signable entry. The PK is returned for storage in pkVault.
 *      - Single token starting with 0x → split on commas/spaces and
 *        classify each sub-token as an address (40-hex) or PK (64-hex).
 *      - Otherwise → split on commas/spaces and run each sub-token through
 *        the same address/PK classifier.
 *
 * Dedup is case-insensitive on the resulting address. When the same address
 * appears multiple times AND at least one occurrence was a private key (or
 * a derived mnemonic), the PK-bearing entry WINS the dedup — being signable
 * beats being view-only.
 */
export function parseBulkInput(input: string): ParsedBulkInput {
  // Track entries by lowercased address to dedupe across mixed input.
  const byAddress = new Map<string, ParsedEntry>()
  const invalid: string[] = []
  let duplicates = 0

  const recordEntry = (entry: ParsedEntry): void => {
    const key = entry.address.toLowerCase()
    const existing = byAddress.get(key)
    if (!existing) {
      byAddress.set(key, entry)
      return
    }
    duplicates += 1
    // PK-bearing (or mnemonic-derived) entry wins dedup so callers learn
    // the wallet is signable.
    if (existing.privateKey === null && entry.privateKey !== null) {
      byAddress.set(key, entry)
    }
  }

  // Classify a single non-mnemonic token as address / PK / invalid.
  const classifyToken = (token: string): void => {
    if (isPrivateKey(token)) {
      try {
        const address = deriveAddressFromPrivateKey(token)
        recordEntry({ address, privateKey: token.trim() })
        return
      } catch {
        invalid.push(token)
        return
      }
    }
    if (isAddress(token, { strict: false })) {
      recordEntry({ address: getAddress(token), privateKey: null })
      return
    }
    invalid.push(token)
  }

  // Pre-tokenise into lines so we can spot multi-word mnemonics before the
  // space-splitter shreds them.
  const lines = input.split(/\r?\n/)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (line.length === 0) continue

    // Single token (no internal whitespace) → straight to classifier.
    if (!/\s/.test(line)) {
      // The line might still contain commas (e.g. "0xabc,0xdef") so use
      // parseBulkAddresses to split on commas + whitespace.
      for (const token of parseBulkAddresses(line)) classifyToken(token)
      continue
    }

    // Multi-token line: try mnemonic first.
    if (isMnemonic(line)) {
      try {
        const derived = deriveAccountFromMnemonic(line)
        recordEntry({
          address: derived.address,
          privateKey: derived.privateKey,
        })
        continue
      } catch {
        // Defensive — isMnemonic already validated, but if derivation fails
        // for any reason fall through to per-token classification (which
        // will mark each word as invalid).
      }
    }

    // Otherwise, treat as a comma/space-separated list of addresses/PKs.
    for (const token of parseBulkAddresses(line)) classifyToken(token)
  }

  return {
    entries: Array.from(byAddress.values()),
    invalid,
    duplicates,
  }
}
