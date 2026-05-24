import { shortAddress } from '@/lib/shortAddress'

describe('shortAddress', () => {
  it('truncates a 42-char address to head + ellipsis + tail with defaults (6/4)', () => {
    const addr = '0x1234567890abcdef1234567890abcdef12345678'
    const out = shortAddress(addr)
    // Default head=6, tail=4 → '0x1234' + '…' + '5678'
    expect(out).toBe('0x1234\u20265678')
    expect(out).toHaveLength(6 + 1 + 4)
  })

  it('uses U+2026 HORIZONTAL ELLIPSIS (single code point, not three dots)', () => {
    const addr = '0x1234567890abcdef1234567890abcdef12345678'
    const out = shortAddress(addr)
    expect(out).toContain('\u2026')
    expect(out).not.toContain('...')
  })

  it('preserves lowercase input (no checksumming)', () => {
    const addr = '0xabcdef1234567890abcdef1234567890abcdef12'
    const out = shortAddress(addr)
    expect(out).toBe('0xabcd\u2026ef12')
    // Ensure no uppercase appeared
    expect(out).toBe(out.toLowerCase())
  })

  it('returns the input unchanged when shorter than head + tail + 1', () => {
    expect(shortAddress('0xabc')).toBe('0xabc')
    // head(6) + tail(4) + 1 = 11. Length 11 should also be unchanged (<=).
    expect(shortAddress('0x12345abcd')).toBe('0x12345abcd')
  })

  it('honors custom head and tail parameters', () => {
    const addr = '0x1234567890abcdef1234567890abcdef12345678'
    expect(shortAddress(addr, 4, 4)).toBe('0x12\u20265678')
    expect(shortAddress(addr, 10, 6)).toBe('0x12345678\u2026345678')
  })

  it('returns unchanged when custom head + tail + 1 >= length', () => {
    const addr = '0xabcdef'
    // length 8, head=4, tail=4 → 4+4+1=9 >= 8 → unchanged
    expect(shortAddress(addr, 4, 4)).toBe('0xabcdef')
  })
})
