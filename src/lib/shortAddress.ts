/**
 * Truncate an EVM address to "0x1234…5678" form.
 *
 * @param addr - Any string (commonly a 42-char 0x... address).
 * @param head - Chars to keep at start (default 6, i.e. "0x" + 4 hex).
 * @param tail - Chars to keep at end (default 4).
 * @returns Truncated form using U+2026 HORIZONTAL ELLIPSIS, or input unchanged
 *          if too short to truncate meaningfully.
 */
export function shortAddress(addr: string, head = 6, tail = 4): string {
  if (addr.length <= head + tail + 1) return addr
  return `${addr.slice(0, head)}\u2026${addr.slice(-tail)}`
}
