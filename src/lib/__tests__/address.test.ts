import {
  isValidAddress,
  normalizeAddress,
  parseBulkAddresses,
  dedupeAndValidate,
  parseBulkInput,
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

// ---------------------------------------------------------------------------
// parseBulkInput — Phase A address-OR-PK auto-detection
// ---------------------------------------------------------------------------

// Hardhat / Anvil account #0 and #1 — publicly documented test vectors.
const PK_HH0 = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const ADDR_HH0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const PK_HH1 = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'
const ADDR_HH1 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'

describe('parseBulkInput', () => {
  it('classifies addresses and private keys in a mixed batch', () => {
    const input = `${A_LOWER}\n${B_LOWER}\n${PK_HH0}\ngarbage`
    const result = parseBulkInput(input)

    expect(result.entries).toHaveLength(3)
    expect(result.invalid).toEqual(['garbage'])
    expect(result.duplicates).toBe(0)

    const addresses = result.entries.map((e) => e.address)
    expect(addresses).toEqual([A_CHECKSUM, B_CHECKSUM, ADDR_HH0])

    expect(result.entries[0]?.privateKey).toBeNull()
    expect(result.entries[1]?.privateKey).toBeNull()
    expect(result.entries[2]?.privateKey).toBe(PK_HH0)
  })

  it('checksums plain addresses', () => {
    const result = parseBulkInput(A_LOWER)
    expect(result.entries[0]?.address).toBe(A_CHECKSUM)
    expect(result.entries[0]?.privateKey).toBeNull()
  })

  it('derives an address from a private key', () => {
    const result = parseBulkInput(PK_HH0)
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]?.address).toBe(ADDR_HH0)
    expect(result.entries[0]?.privateKey).toBe(PK_HH0)
  })

  it('dedup: PK wins over an address that derives to the same wallet', () => {
    // Address-first then PK → the PK entry must replace the address-only one.
    const input = `${ADDR_HH0}\n${PK_HH0}`
    const result = parseBulkInput(input)

    expect(result.entries).toHaveLength(1)
    expect(result.duplicates).toBe(1)
    expect(result.entries[0]?.address).toBe(ADDR_HH0)
    expect(result.entries[0]?.privateKey).toBe(PK_HH0)
  })

  it('dedup: PK first, then matching address → keeps the PK entry', () => {
    const input = `${PK_HH0}\n${ADDR_HH0}`
    const result = parseBulkInput(input)

    expect(result.entries).toHaveLength(1)
    expect(result.duplicates).toBe(1)
    expect(result.entries[0]?.privateKey).toBe(PK_HH0)
  })

  it('dedup: two identical PKs collapse to one entry', () => {
    const input = `${PK_HH0}\n${PK_HH0}`
    const result = parseBulkInput(input)

    expect(result.entries).toHaveLength(1)
    expect(result.duplicates).toBe(1)
    expect(result.entries[0]?.privateKey).toBe(PK_HH0)
  })

  it('dedup is case-insensitive on the resulting address', () => {
    const input = `${A_LOWER}\n${A_CHECKSUM}\n0x${A_LOWER.slice(2).toUpperCase()}`
    const result = parseBulkInput(input)

    expect(result.entries).toHaveLength(1)
    expect(result.duplicates).toBe(2)
    expect(result.entries[0]?.address).toBe(A_CHECKSUM)
  })

  it('garbage-only input yields no entries and only invalids', () => {
    const result = parseBulkInput('not-an-address, 0xabc, 💩')
    expect(result.entries).toEqual([])
    expect(result.invalid).toEqual(['not-an-address', '0xabc', '💩'])
    expect(result.duplicates).toBe(0)
  })

  it('handles mixed PK + address + invalid + duplicate', () => {
    const input = `${A_LOWER}, ${PK_HH0}, garbage, ${ADDR_HH0}, ${PK_HH1}`
    const result = parseBulkInput(input)

    // Two PKs (HH0, HH1) + one plain address (A). The ADDR_HH0 is a dupe
    // of the PK_HH0 entry → PK wins.
    expect(result.entries).toHaveLength(3)
    expect(result.invalid).toEqual(['garbage'])
    expect(result.duplicates).toBe(1)

    const byAddr = new Map(
      result.entries.map((e) => [e.address.toLowerCase(), e]),
    )
    expect(byAddr.get(A_CHECKSUM.toLowerCase())?.privateKey).toBeNull()
    expect(byAddr.get(ADDR_HH0.toLowerCase())?.privateKey).toBe(PK_HH0)
    expect(byAddr.get(ADDR_HH1.toLowerCase())?.privateKey).toBe(PK_HH1)
  })

  it('handles empty input', () => {
    expect(parseBulkInput('')).toEqual({
      entries: [],
      invalid: [],
      duplicates: 0,
    })
    expect(parseBulkInput('   \n\t  ')).toEqual({
      entries: [],
      invalid: [],
      duplicates: 0,
    })
  })

  it('preserves first-seen order across PK and address entries', () => {
    const result = parseBulkInput(`${PK_HH0}\n${A_LOWER}\n${PK_HH1}`)
    expect(result.entries.map((e) => e.address)).toEqual([
      ADDR_HH0,
      A_CHECKSUM,
      ADDR_HH1,
    ])
  })

  // ---- BIP-39 mnemonic handling ----

  // Canonical Hardhat / Anvil mnemonic — derives `ADDR_HH0` at addressIndex=0.
  const HH_MNEMONIC =
    'test test test test test test test test test test test junk'

  it('parses a single-line mnemonic and derives account 0 as a signable entry', () => {
    const result = parseBulkInput(HH_MNEMONIC)
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]?.address).toBe(ADDR_HH0)
    expect(result.entries[0]?.privateKey).toBe(PK_HH0)
    expect(result.invalid).toHaveLength(0)
  })

  it('parses a mnemonic on its own line in a multi-line input alongside addresses', () => {
    const input = `${A_LOWER}\n${HH_MNEMONIC}\n${B_CHECKSUM}`
    const result = parseBulkInput(input)
    const addrs = result.entries.map((e) => e.address)
    expect(addrs).toContain(A_CHECKSUM)
    expect(addrs).toContain(B_CHECKSUM)
    expect(addrs).toContain(ADDR_HH0)
    // The mnemonic-derived entry carries a private key; the addresses do not.
    const derived = result.entries.find((e) => e.address === ADDR_HH0)
    expect(derived?.privateKey).toBe(PK_HH0)
    expect(result.invalid).toHaveLength(0)
  })

  it('mnemonic-derived entry wins dedup over a bare address for the same wallet', () => {
    // The mnemonic derives ADDR_HH0; we also paste ADDR_HH0 separately as
    // view-only. The merged entry must be signable.
    const input = `${ADDR_HH0}\n${HH_MNEMONIC}`
    const result = parseBulkInput(input)
    expect(result.entries).toHaveLength(1)
    expect(result.duplicates).toBe(1)
    expect(result.entries[0]?.privateKey).toBe(PK_HH0)
  })

  it('rejects a 12-word line whose words are not in the BIP-39 wordlist', () => {
    const input = 'zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz'
    const result = parseBulkInput(input)
    // Falls through to per-token classification — each "zzz" is invalid.
    expect(result.entries).toHaveLength(0)
    expect(result.invalid.length).toBeGreaterThan(0)
  })

  it('tolerates extra whitespace inside a pasted mnemonic line', () => {
    const messy =
      '  test test\ttest  test test test test test test test test JUNK '
    const result = parseBulkInput(messy)
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]?.address).toBe(ADDR_HH0)
  })
})
