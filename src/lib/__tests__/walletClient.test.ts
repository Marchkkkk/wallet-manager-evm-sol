import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest'

import type { Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

import { ALL_CHAIN_SLUGS, chainBySlug } from '@/lib/chains'
import { VIEM_CHAIN_MAP } from '@/lib/viemChains'
import {
  getAlchemyRpcUrl,
  getPublicClient,
  getWalletClient,
  resetClientCache,
} from '@/lib/walletClient'

const PK_HH0: Hex =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'

const account = privateKeyToAccount(PK_HH0)

beforeEach(() => {
  resetClientCache()
})

describe('getAlchemyRpcUrl', () => {
  it('builds the standard Alchemy JSON-RPC URL per chain', () => {
    expect(getAlchemyRpcUrl('eth', 'KEY')).toBe(
      'https://eth-mainnet.g.alchemy.com/v2/KEY',
    )
    expect(getAlchemyRpcUrl('polygon', 'KEY')).toBe(
      'https://matic-mainnet.g.alchemy.com/v2/KEY',
    )
    expect(getAlchemyRpcUrl('arbitrum', 'KEY')).toBe(
      'https://arb-mainnet.g.alchemy.com/v2/KEY',
    )
  })

  it('uses the alchemyNetwork slug (NOT the internal slug) in the host', () => {
    // Internal slug is 'bsc', Alchemy slug is 'bnb-mainnet'.
    expect(getAlchemyRpcUrl('bsc', 'KEY')).toContain('bnb-mainnet')
  })
})

describe('getPublicClient', () => {
  it('returns a client with the correct chain.id for every supported chain', () => {
    for (const slug of ALL_CHAIN_SLUGS) {
      const client = getPublicClient(slug, 'key-' + slug)
      // viem stores chain on the client. Compare both against our registry
      // and the viem map to triple-check.
      expect(client.chain?.id).toBe(chainBySlug[slug].chainId)
      expect(client.chain?.id).toBe(VIEM_CHAIN_MAP[slug].id)
    }
  })

  it('caches by (slug, apiKey): same args → same instance', () => {
    const a = getPublicClient('eth', 'key-A')
    const b = getPublicClient('eth', 'key-A')
    expect(a).toBe(b)
  })

  it('caches separately per apiKey: rotating the key → fresh instance', () => {
    const a = getPublicClient('eth', 'key-A')
    const b = getPublicClient('eth', 'key-B')
    expect(a).not.toBe(b)
  })

  it('caches separately per slug', () => {
    const eth = getPublicClient('eth', 'key-A')
    const polygon = getPublicClient('polygon', 'key-A')
    expect(eth).not.toBe(polygon)
  })

  it('throws on empty / whitespace apiKey without building a client', () => {
    expect(() => getPublicClient('eth', '')).toThrow(/api key required/i)
    expect(() => getPublicClient('eth', '   ')).toThrow(/api key required/i)
  })
})

describe('getWalletClient', () => {
  it('returns a client bound to the supplied account for every supported chain', () => {
    for (const slug of ALL_CHAIN_SLUGS) {
      const client = getWalletClient(slug, 'key-' + slug, account)
      expect(client.chain?.id).toBe(chainBySlug[slug].chainId)
      // viem stores the account on the client; address should match.
      expect(client.account?.address.toLowerCase()).toBe(
        account.address.toLowerCase(),
      )
    }
  })

  it('caches by (slug, apiKey, account.address)', () => {
    const a = getWalletClient('eth', 'key-A', account)
    const b = getWalletClient('eth', 'key-A', account)
    expect(a).toBe(b)
  })

  it('cache miss when account changes', () => {
    const PK_HH1: Hex =
      '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'
    const account2 = privateKeyToAccount(PK_HH1)
    const a = getWalletClient('eth', 'key-A', account)
    const b = getWalletClient('eth', 'key-A', account2)
    expect(a).not.toBe(b)
  })

  it('throws on empty apiKey', () => {
    expect(() => getWalletClient('eth', '', account)).toThrow(
      /api key required/i,
    )
  })
})

describe('resetClientCache', () => {
  it('forces a fresh instance after reset', () => {
    const a = getPublicClient('eth', 'key-A')
    resetClientCache()
    const b = getPublicClient('eth', 'key-A')
    expect(a).not.toBe(b)
  })

  it('also clears the wallet cache', () => {
    const a = getWalletClient('eth', 'key-A', account)
    resetClientCache()
    const b = getWalletClient('eth', 'key-A', account)
    expect(a).not.toBe(b)
  })
})

describe('getPublicClient — RPC URL verification via MSW', () => {
  // Capture every JSON-RPC POST so we can assert the URL.
  const seenUrls: string[] = []
  const server = setupServer(
    http.post(
      'https://eth-mainnet.g.alchemy.com/v2/:apiKey',
      ({ request }) => {
        seenUrls.push(request.url)
        return HttpResponse.json({ jsonrpc: '2.0', id: 1, result: '0x1234' })
      },
    ),
  )

  beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    seenUrls.length = 0
    server.resetHandlers(
      http.post(
        'https://eth-mainnet.g.alchemy.com/v2/:apiKey',
        ({ request }) => {
          seenUrls.push(request.url)
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: 1,
            result: '0x1234',
          })
        },
      ),
    )
  })
  afterAll(() => {
    server.close()
  })

  it('issues eth_blockNumber against the Alchemy mainnet URL', async () => {
    const client = getPublicClient('eth', 'TEST-KEY')
    const block = await client.getBlockNumber()
    expect(block).toBe(0x1234n)
    expect(seenUrls).toHaveLength(1)
    expect(seenUrls[0]).toBe(
      'https://eth-mainnet.g.alchemy.com/v2/TEST-KEY',
    )
  })

  it('different apiKeys produce different request URLs', async () => {
    const client1 = getPublicClient('eth', 'KEY-1')
    const client2 = getPublicClient('eth', 'KEY-2')
    await client1.getBlockNumber()
    await client2.getBlockNumber()
    const apiKeysSeen = seenUrls.map((u) => u.split('/').pop())
    expect(apiKeysSeen).toContain('KEY-1')
    expect(apiKeysSeen).toContain('KEY-2')
  })
})

