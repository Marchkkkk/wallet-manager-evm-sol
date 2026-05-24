/**
 * Display-formatters for token amounts and USD values.
 *
 * NOTE: Intended for *display only*. `formatTokenAmount` parses through
 * `Number`, so precision past ~15 significant digits is lost. Consumers that
 * need full chain-precision math must keep using the raw string / BigInt.
 */

/**
 * Format a decimal amount string for display.
 *
 * Behaviour:
 *   - "0" (and any all-zero variant) → "0"
 *   - 0 < value < 10^-maxFraction → "<0.000001"-style sentinel
 *   - otherwise → Intl en-US grouping with up to `maxFraction` fractional
 *     digits, trailing zeros stripped (so "1000000.5" stays "1,000,000.5")
 *
 * @param amount - Decimal string from Moralis (e.g. "1234.56789012345").
 * @param maxFraction - Max fractional digits (default 6).
 */
export function formatTokenAmount(amount: string, maxFraction = 6): string {
  const n = Number(amount)
  if (!Number.isFinite(n)) return amount
  if (n === 0) return '0'

  const threshold = Math.pow(10, -maxFraction)
  if (n > 0 && n < threshold) {
    // Build "<0.0...01" with (maxFraction - 1) zeros between the decimal and 1.
    if (maxFraction <= 0) return '<1'
    return `<0.${'0'.repeat(maxFraction - 1)}1`
  }

  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: maxFraction,
    useGrouping: true,
  }).format(n)
}

/** Cached USD formatter — Intl constructors are surprisingly heavy. */
const USD_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})

/**
 * Format a USD number for display.
 *
 *   - `0`               → "$0.00"
 *   - `0 < value < 0.01` → "<$0.01"
 *   - `value >= 0.01`   → "$1,234.56"
 *   - NaN / ±Infinity   → "—" (U+2014 EM DASH)
 *
 * Negative values are formatted via Intl (typically "-$1.23") — there is no
 * special tiny-negative sentinel.
 */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '\u2014'
  if (value === 0) return '$0.00'
  if (value > 0 && value < 0.01) return '<$0.01'
  return USD_FORMATTER.format(value)
}
