import {
  isValidAddress,
  normalizeAddress,
  parseBulkAddresses,
  dedupeAndValidate,
} from '@/lib/address'

// Valid 40-hex addresses used across the suite
const A_CHECKSUM = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045' // vitalik.eth (checksummed)
const A_LOWER = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const B_CHECKSUM = '0x742d35Cc6634C0532925a3b844Bc454e4438f44e'
const B_LOWER = '0x742d35cc6634c0532925a3b844bc454e4438f44e'

describe('isValidAddress', () => {
  it('accepts a properly checksummed address', () => {
    expect(isValidAddress(A_CHECKSUM)).toBe(true)
  })

  it('accepts an all-lowercase address', () => {
    expect(isValidAddress(A_LOWER)).toBe(true)
  })

  it('tolerates broken mixed-case (strict:false)', () => {
    // Mixed-case but NOT a valid EIP-55 checksum — strict:false should accept.
    const broken = '0xaBcDef1234567890abCdef1234567890abCdEf12'
    expect(isValidAddress(broken)).toBe(true)
  })

  it('rejects too-short input', () => {
    expect(isValidAddress('0xabc')).toBe(false)
  })

  it('rejects non-hex characters', () => {
    expect(isValidAddress('0xZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ')).toBe(false)
  })

  it('rejects missing 0x prefix', () => {
    expect(isValidAddress('d8da6bf26964af9d7eed9e03e53415d37aa96045')).toBe(false)
  })

  it('rejects empty string', () => {
    expect(isValidAddress('')).toBe(false)
  })
})

describe('normalizeAddress', () => {
  it('returns EIP-55 checksummed address from lowercase input', () => {
    expect(normalizeAddress(A_LOWER)).toBe(A_CHECKSUM)
  })

  it('trims surrounding whitespace before validating', () => {
    expect(normalizeAddress(`  ${A_LOWER}  `)).toBe(A_CHECKSUM)
    expect(normalizeAddress(`\t${A_LOWER}\n`)).toBe(A_CHECKSUM)
  })

  it('returns null for invalid input', () => {
    expect(normalizeAddress('not-an-address')).toBeNull()
    expect(normalizeAddress('0xabc')).toBeNull()
  })

  it('returns null for whitespace-only input', () => {
    expect(normalizeAddress('   ')).toBeNull()
    expect(normalizeAddress('')).toBeNull()
  })

  it('does not throw on garbage input', () => {
    expect(() => normalizeAddress('💩')).not.toThrow()
    expect(normalizeAddress('💩')).toBeNull()
  })
})

describe('parseBulkAddresses', () => {
  it('splits comma-separated values and drops empties', () => {
    expect(parseBulkAddresses('a,b,c')).toEqual(['a', 'b', 'c'])
  })

  it('splits newline-separated values', () => {
    expect(parseBulkAddresses('a\nb\nc')).toEqual(['a', 'b', 'c'])
  })

  it('splits tab-separated values', () => {
    expect(parseBulkAddresses('a\tb\tc')).toEqual(['a', 'b', 'c'])
  })

  it('handles mixed separators', () => {
    expect(parseBulkAddresses('a, b\nc\td , e')).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('collapses multiple consecutive separators', () => {
    expect(parseBulkAddresses('a,,,b\n\n\nc')).toEqual(['a', 'b', 'c'])
  })

  it('drops leading/trailing whitespace and empty tokens', () => {
    expect(parseBulkAddresses('  \n a , b \n ')).toEqual(['a', 'b'])
  })

  it('returns [] for empty / whitespace-only input', () => {
    expect(parseBulkAddresses('')).toEqual([])
    expect(parseBulkAddresses('   \n\t  ')).toEqual([])
  })

  it('does NOT validate — raw tokens come through', () => {
    expect(parseBulkAddresses('not-an-address, 0xabc')).toEqual([
      'not-an-address',
      '0xabc',
    ])
  })
})

describe('dedupeAndValidate', () => {
  it('returns checksummed valid addresses', () => {
    const result = dedupeAndValidate([A_LOWER, B_LOWER])
    expect(result.valid).toEqual([A_CHECKSUM, B_CHECKSUM])
    expect(result.invalid).toEqual([])
    expect(result.duplicates).toBe(0)
  })

  it('separates invalid tokens into invalid array', () => {
    const result = dedupeAndValidate([A_LOWER, 'not-an-address', '0xabc'])
    expect(result.valid).toEqual([A_CHECKSUM])
    expect(result.invalid).toEqual(['not-an-address', '0xabc'])
    expect(result.duplicates).toBe(0)
  })

  it('dedupes case-insensitively and counts duplicates', () => {
    // Same address in three case variants — viem requires lowercase `0x` prefix,
    // so we vary only the hex body to exercise case-insensitive dedup logic.
    const upperHex = '0x' + A_LOWER.slice(2).toUpperCase()
    const result = dedupeAndValidate([A_LOWER, A_CHECKSUM, upperHex])
    expect(result.valid).toEqual([A_CHECKSUM])
    expect(result.invalid).toEqual([])
    // Three inputs of "same" address → 2 duplicates removed.
    expect(result.duplicates).toBe(2)
  })

  it('preserves first-seen ordering of unique addresses', () => {
    const result = dedupeAndValidate([B_LOWER, A_LOWER, B_CHECKSUM])
    expect(result.valid).toEqual([B_CHECKSUM, A_CHECKSUM])
    expect(result.duplicates).toBe(1)
  })

  it('handles mixed valid + invalid + duplicate input', () => {
    const result = dedupeAndValidate([
      A_LOWER,
      'garbage',
      A_CHECKSUM, // dup of A
      B_LOWER,
      '0xabc', // invalid
    ])
    expect(result.valid).toEqual([A_CHECKSUM, B_CHECKSUM])
    expect(result.invalid).toEqual(['garbage', '0xabc'])
    expect(result.duplicates).toBe(1)
  })

  it('handles empty input', () => {
    expect(dedupeAndValidate([])).toEqual({
      valid: [],
      invalid: [],
      duplicates: 0,
    })
  })
})
