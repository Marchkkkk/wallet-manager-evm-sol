import { afterEach, vi } from 'vitest'
import type { Wallet, NetworkData, TokenBalance } from '@/types'
import { toCsv, downloadCsv } from '@/lib/exportCsv'

const HEADER = 'address,network,symbol,name,contract,amount,usd_value\r\n'

const ADDR_A = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045' as const

function makeToken(overrides: Partial<TokenBalance> = {}): TokenBalance {
  return {
    symbol: 'USDC',
    name: 'USD Coin',
    amount: '1234.5',
    amountRaw: '1234500000',
    decimals: 6,
    usdValue: 1234.5,
    usdPrice: 1,
    logo: null,
    contractAddress: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    isNative: false,
    possibleSpam: false,
    verifiedContract: true,
    ...overrides,
  }
}

function makeWallet(overrides: Partial<Wallet> = {}): Wallet {
  const tokens: TokenBalance[] = [
    makeToken({
      symbol: 'ETH',
      name: 'Ether',
      isNative: true,
      contractAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      amount: '0.5',
      usdValue: 1500,
    }),
    makeToken(),
  ]
  const net: NetworkData = {
    chainSlug: 'eth',
    chainName: 'Ethereum',
    chainHex: '0x1',
    tokens,
    totalUsd: 2734.5,
  }
  return {
    address: ADDR_A,
    status: 'success',
    data: [net],
    totalUsd: 2734.5,
    retryNonce: 0,
    canSign: false,
    ...overrides,
  }
}

describe('toCsv', () => {
  it('emits only the header (with trailing CRLF) for empty input', () => {
    expect(toCsv([])).toBe(HEADER)
  })

  it('emits one row per token, marking native tokens with "NATIVE" in the contract column', () => {
    const csv = toCsv([makeWallet()])
    const lines = csv.split('\r\n')
    // header + 2 rows + trailing empty (from final \r\n)
    expect(lines).toHaveLength(4)
    expect(lines[0]).toBe('address,network,symbol,name,contract,amount,usd_value')
    expect(lines[1]).toBe(
      `${ADDR_A},Ethereum,ETH,Ether,NATIVE,0.5,1500`,
    )
    expect(lines[2]).toBe(
      `${ADDR_A},Ethereum,USDC,USD Coin,0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48,1234.5,1234.5`,
    )
    expect(lines[3]).toBe('') // trailing newline
  })

  it('quotes fields containing a comma', () => {
    const w = makeWallet({
      data: [
        {
          chainSlug: 'eth',
          chainName: 'Ethereum',
          chainHex: '0x1',
          totalUsd: 1,
          tokens: [
            makeToken({ name: 'Comma, Inc.', symbol: 'C', usdValue: 1 }),
          ],
        },
      ],
    })
    const csv = toCsv([w])
    expect(csv).toContain('"Comma, Inc."')
  })

  it('doubles embedded double-quotes and wraps the cell in quotes', () => {
    const w = makeWallet({
      data: [
        {
          chainSlug: 'eth',
          chainName: 'Ethereum',
          chainHex: '0x1',
          totalUsd: 1,
          tokens: [makeToken({ name: 'He said "hi"', usdValue: 0 })],
        },
      ],
    })
    const csv = toCsv([w])
    expect(csv).toContain('"He said ""hi"""')
  })

  it('quotes cells containing a newline', () => {
    const w = makeWallet({
      data: [
        {
          chainSlug: 'eth',
          chainName: 'Ethereum',
          chainHex: '0x1',
          totalUsd: 0,
          tokens: [makeToken({ name: 'Line1\r\nLine2', usdValue: 0 })],
        },
      ],
    })
    const csv = toCsv([w])
    expect(csv).toContain('"Line1\r\nLine2"')
  })

  it('skips wallets whose status is not "success"', () => {
    const pending = makeWallet({ status: 'pending', data: null })
    const error = makeWallet({ status: 'error', data: null, error: 'boom' })
    const loading = makeWallet({ status: 'loading', data: null })
    expect(toCsv([pending, error, loading])).toBe(HEADER)
  })

  it('skips wallets where data is null even if status is "success"', () => {
    const odd = makeWallet({ status: 'success', data: null })
    expect(toCsv([odd])).toBe(HEADER)
  })

  it('formats usd_value with up to 2 decimal places, no trailing zeros', () => {
    const w = makeWallet({
      data: [
        {
          chainSlug: 'eth',
          chainName: 'Ethereum',
          chainHex: '0x1',
          totalUsd: 0,
          tokens: [
            makeToken({ symbol: 'A', name: 'A', usdValue: 1234.5, isNative: true }),
            makeToken({ symbol: 'B', name: 'B', usdValue: 1234.567 }),
            makeToken({ symbol: 'C', name: 'C', usdValue: 0 }),
          ],
        },
      ],
    })
    const lines = toCsv([w]).split('\r\n')
    // lines[0]=header, [1]=A (1234.5), [2]=B (1234.57), [3]=C (0)
    expect(lines[1].endsWith(',1234.5')).toBe(true)
    expect(lines[2].endsWith(',1234.57')).toBe(true)
    expect(lines[3].endsWith(',0')).toBe(true)
  })
})

describe('downloadCsv', () => {
  type MockedAnchor = HTMLAnchorElement & { click: ReturnType<typeof vi.fn> }

  const mockCreateObjectURL = vi.fn<(blob: Blob) => string>(
    () => 'blob:mock-url',
  )
  const mockRevokeObjectURL = vi.fn<(url: string) => void>()
  let originalCreate: typeof URL.createObjectURL | undefined
  let originalRevoke: typeof URL.revokeObjectURL | undefined

  beforeEach(() => {
    originalCreate = URL.createObjectURL
    originalRevoke = URL.revokeObjectURL
    URL.createObjectURL = mockCreateObjectURL
    URL.revokeObjectURL = mockRevokeObjectURL
    mockCreateObjectURL.mockClear()
    mockRevokeObjectURL.mockClear()
  })

  afterEach(() => {
    if (originalCreate) URL.createObjectURL = originalCreate
    if (originalRevoke) URL.revokeObjectURL = originalRevoke
  })

  it('creates a Blob from the CSV (with UTF-8 BOM prefix) and triggers a download', () => {
    const clickSpy = vi.fn()
    const origCreateElement = document.createElement.bind(document)
    const createElementSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation((tag: string) => {
        const el = origCreateElement(tag)
        if (tag === 'a') {
          ;(el as MockedAnchor).click = clickSpy
        }
        return el
      })

    downloadCsv('wallets.csv', 'hello,world')

    expect(mockCreateObjectURL).toHaveBeenCalledTimes(1)
    const firstCall = mockCreateObjectURL.mock.calls[0]
    if (!firstCall) throw new Error('createObjectURL was not called')
    const blobArg: Blob = firstCall[0]
    expect(blobArg).toBeInstanceOf(Blob)
    // Inspect raw bytes — .text() strips the BOM via the UTF-8 decoder.
    return blobArg.arrayBuffer().then((buf) => {
      const bytes = new Uint8Array(buf)
      // UTF-8 BOM = EF BB BF, then "hello,world"
      expect(bytes[0]).toBe(0xef)
      expect(bytes[1]).toBe(0xbb)
      expect(bytes[2]).toBe(0xbf)
      expect(new TextDecoder('utf-8').decode(bytes.slice(3))).toBe('hello,world')
      expect(clickSpy).toHaveBeenCalledTimes(1)
      expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:mock-url')
      createElementSpy.mockRestore()
    })
  })
})
