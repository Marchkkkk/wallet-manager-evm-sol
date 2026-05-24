import type { TokenBalance, Wallet } from '@/types'

const HEADER = [
  'address',
  'network',
  'symbol',
  'name',
  'contract',
  'amount',
  'usd_value',
] as const

const CRLF = '\r\n'

/** Cells containing comma, double-quote, CR or LF must be RFC 4180-quoted. */
const NEEDS_QUOTING = /[",\r\n]/

/** Quote a single cell per RFC 4180. */
function escapeCell(value: string): string {
  if (!NEEDS_QUOTING.test(value)) return value
  return `"${value.replace(/"/g, '""')}"`
}

/** USD numeric column: up to 2 decimals, no thousands separators, no trailing zeros. */
const USD_NUMERIC = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  maximumFractionDigits: 2,
})

function formatUsdCell(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return USD_NUMERIC.format(value)
}

function tokenContractCell(token: TokenBalance): string {
  return token.isNative ? 'NATIVE' : token.contractAddress
}

/**
 * Convert wallets to an RFC 4180-compliant CSV string.
 *
 * Wallets whose `status !== 'success'` or `data === null` are silently skipped.
 * The header row is always emitted and every record (header included) ends
 * with `\r\n`.
 */
export function toCsv(wallets: Wallet[]): string {
  const lines: string[] = [HEADER.join(',')]

  for (const wallet of wallets) {
    if (wallet.status !== 'success' || wallet.data === null) continue
    for (const network of wallet.data) {
      for (const token of network.tokens) {
        const row = [
          wallet.address,
          network.chainName,
          token.symbol,
          token.name,
          tokenContractCell(token),
          token.amount,
          formatUsdCell(token.usdValue),
        ]
        lines.push(row.map(escapeCell).join(','))
      }
    }
  }

  return lines.join(CRLF) + CRLF
}

/**
 * Trigger a browser download for the given CSV text.
 *
 * A UTF-8 BOM (`\uFEFF`) is prepended so that Excel auto-detects the encoding
 * and renders non-ASCII characters correctly. The temporary object URL is
 * revoked once the click has fired.
 */
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  // Some browsers require the anchor to be in the DOM before click() works.
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}
