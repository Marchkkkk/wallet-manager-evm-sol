import { formatTokenAmount, formatUsd } from '@/lib/format'

describe('formatTokenAmount', () => {
  it('caps fractional digits and applies thousands separators', () => {
    expect(formatTokenAmount('1234.56789012345', 4)).toBe('1,234.5679')
  })

  it('returns "0" for zero', () => {
    expect(formatTokenAmount('0', 6)).toBe('0')
    expect(formatTokenAmount('0.0', 6)).toBe('0')
    expect(formatTokenAmount('0.000000', 6)).toBe('0')
  })

  it('returns "<0.000001" when 0 < amount < 10^-maxFraction (default 6)', () => {
    expect(formatTokenAmount('0.0000001', 6)).toBe('<0.000001')
    expect(formatTokenAmount('0.0000001')).toBe('<0.000001')
  })

  it('honors maxFraction parameter for the <threshold sentinel', () => {
    // maxFraction=4 → threshold 10^-4 = 0.0001; 0.00001 < 0.0001 → "<0.0001"
    expect(formatTokenAmount('0.00001', 4)).toBe('<0.0001')
    expect(formatTokenAmount('0.0001', 2)).toBe('<0.01')
  })

  it('strips trailing zeros while still using thousands separators', () => {
    expect(formatTokenAmount('1000000.5')).toBe('1,000,000.5')
    expect(formatTokenAmount('1234.500000', 6)).toBe('1,234.5')
  })

  it('formats integers without a trailing decimal', () => {
    expect(formatTokenAmount('1000000')).toBe('1,000,000')
  })

  it('uses default maxFraction of 6', () => {
    expect(formatTokenAmount('1.1234567890')).toBe('1.123457')
  })

  it('does not crash on negative input', () => {
    // Negatives should not be turned into "<..." form; let Intl handle.
    expect(() => formatTokenAmount('-1.5')).not.toThrow()
    const out = formatTokenAmount('-1.5')
    expect(out).toContain('1.5')
  })
})

describe('formatUsd', () => {
  it('formats a positive value with thousands separators and 2 decimals', () => {
    expect(formatUsd(1234.5)).toBe('$1,234.50')
  })

  it('formats zero as "$0.00"', () => {
    expect(formatUsd(0)).toBe('$0.00')
  })

  it('formats tiny positives as "<$0.01"', () => {
    expect(formatUsd(0.005)).toBe('<$0.01')
    expect(formatUsd(0.0001)).toBe('<$0.01')
  })

  it('does not use the <$0.01 sentinel at the boundary', () => {
    expect(formatUsd(0.01)).toBe('$0.01')
  })

  it('returns em-dash for NaN', () => {
    expect(formatUsd(Number.NaN)).toBe('\u2014')
  })

  it('returns em-dash for Infinity', () => {
    expect(formatUsd(Number.POSITIVE_INFINITY)).toBe('\u2014')
    expect(formatUsd(Number.NEGATIVE_INFINITY)).toBe('\u2014')
  })

  it('rounds to 2 decimal places', () => {
    expect(formatUsd(1234.567)).toBe('$1,234.57')
  })
})
