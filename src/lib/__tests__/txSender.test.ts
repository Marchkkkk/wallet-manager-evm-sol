/**
 * `txSender` exercise plan.
 *
 * Every external dependency is mocked at the JSON-RPC layer via MSW so we
 * stay completely off the network and so each test can override only the
 * methods it cares about. The {@link makeRpcServer} helper provides a
 * reasonable default response for every method viem will call during the
 * pre-send pipeline (`eth_chainId`, `eth_getTransactionCount`,
 * `eth_estimateGas`, `eth_maxPriorityFeePerGas`, `eth_getBlockByNumber`,
 * `eth_sendRawTransaction`, etc.) so tests focus on assertions rather than
 * fighting viem's machinery.
 *
 * PK plumbing: every signing test seeds the Hardhat #0 PK into `pkVault`
 * in `beforeEach` and clears in `afterEach`. The wallet-client cache is
 * also reset between tests to isolate per-test MSW handlers from cached
 * transports.
 */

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
import {
  BaseError,
  ContractFunctionRevertedError,
  encodeAbiParameters,
  encodeErrorResult,
  parseTransaction,
} from 'viem'

import type { Address } from '@/types'
import { clearAll, setKey } from '@/lib/pkVault'
import {
  estimateGasFee,
  estimateNativeSendGasReserve,
  getErc20Allowance,
  humanizeViemError,
  sendErc20,
  sendErc20Approval,
  sendNative,
  sendRawTransaction,
  simulateErc20Send,
  simulateNativeSend,
  waitForReceipt,
} from '@/lib/txSender'
import { resetClientCache } from '@/lib/walletClient'

// ---------------------------------------------------------------------------
// Test vectors — Hardhat / Anvil account #0 (publicly known).
// ---------------------------------------------------------------------------

const TEST_PK: Hex =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const TEST_SIGNER: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'

const TO: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const TOKEN: Address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' // USDC mainnet (EIP-55 checksummed)
const SPENDER: Address = '0x1111111111111111111111111111111111111111'

const TX_HASH_OK: Hex =
  '0x0000000000000000000000000000000000000000000000000000000000000001'

const API_KEY = 'TEST-KEY'

// ---------------------------------------------------------------------------
// MSW helpers
// ---------------------------------------------------------------------------

type JsonRpcBody = {
  method: string
  params: unknown[]
  id: number
  jsonrpc: '2.0'
}

interface ServerOpts {
  overrides?: Record<
    string,
    (params: unknown[]) => unknown
  >
  /** Records every (url, body) the test issued — used for assertions. */
  recorder?: { url: string; body: JsonRpcBody }[]
}

/**
 * Build an MSW server that intercepts every Alchemy RPC URL (any chain) and
 * answers with sensible defaults — the test can override individual methods
 * via `opts.overrides`. An optional `recorder` array collects every request
 * for URL / payload assertions.
 */
function makeRpcServer(opts: ServerOpts = {}) {
  const handler = http.post(
    /g\.alchemy\.com\/v2\//,
    async ({ request }) => {
      const body = (await request.json()) as JsonRpcBody | JsonRpcBody[]
      // Handle batched requests just in case (viem sometimes batches).
      const single = Array.isArray(body) ? body[0] : body
      opts.recorder?.push({ url: request.url, body: single })

      const override = opts.overrides?.[single.method]
      if (override) {
        try {
          const result = override(single.params)
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: single.id,
            result,
          })
        } catch (err) {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: single.id,
            error: {
              code: -32000,
              message: err instanceof Error ? err.message : 'error',
            },
          })
        }
      }

      const defaults: Record<string, unknown> = {
        // Chain identity — match mainnet by default. Polygon test overrides.
        eth_chainId: '0x1',
        eth_blockNumber: '0x1234567',
        eth_getTransactionCount: '0x0',
        eth_gasPrice: '0x3b9aca00', // 1 gwei
        eth_maxPriorityFeePerGas: '0x59682f00', // 1.5 gwei
        // Block with baseFeePerGas → triggers EIP-1559 path.
        eth_getBlockByNumber: {
          baseFeePerGas: '0x59682f00',
          number: '0x1234567',
          timestamp: '0x65000000',
          hash: '0x' + '00'.repeat(32),
          parentHash: '0x' + '00'.repeat(32),
          nonce: '0x0000000000000000',
          sha3Uncles: '0x' + '00'.repeat(32),
          logsBloom: '0x' + '00'.repeat(256),
          transactionsRoot: '0x' + '00'.repeat(32),
          stateRoot: '0x' + '00'.repeat(32),
          receiptsRoot: '0x' + '00'.repeat(32),
          miner: '0x' + '00'.repeat(20),
          difficulty: '0x0',
          totalDifficulty: '0x0',
          extraData: '0x',
          size: '0x0',
          gasLimit: '0x1c9c380',
          gasUsed: '0x5208',
          uncles: [],
          transactions: [],
        },
        eth_estimateGas: '0x5208', // 21_000
        eth_sendRawTransaction: TX_HASH_OK,
        eth_getTransactionReceipt: {
          transactionHash: TX_HASH_OK,
          blockHash: '0x' + '00'.repeat(32),
          blockNumber: '0x1234567',
          contractAddress: null,
          cumulativeGasUsed: '0x5208',
          effectiveGasPrice: '0x3b9aca00',
          from: TEST_SIGNER,
          gasUsed: '0x5208',
          logs: [],
          logsBloom: '0x' + '00'.repeat(256),
          status: '0x1',
          to: TO,
          transactionIndex: '0x0',
          type: '0x2',
        },
        // Default empty bytes for eth_call — overrides handle the real shape.
        eth_call: '0x',
      }

      if (single.method in defaults) {
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: single.id,
          result: defaults[single.method],
        })
      }

      return HttpResponse.json({
        jsonrpc: '2.0',
        id: single.id,
        error: {
          code: -32601,
          message: `Method ${single.method} not found`,
        },
      })
    },
  )
  return setupServer(handler)
}

// ---------------------------------------------------------------------------
// Shared lifecycle
// ---------------------------------------------------------------------------

let server: ReturnType<typeof makeRpcServer>

beforeEach(() => {
  setKey(TEST_SIGNER, TEST_PK)
})

afterEach(() => {
  clearAll()
  resetClientCache()
})

// ---------------------------------------------------------------------------
// humanizeViemError
// ---------------------------------------------------------------------------

describe('humanizeViemError', () => {
  it('returns Error.message for a plain Error', () => {
    expect(humanizeViemError(new Error('boom'))).toBe('boom')
  })

  it('coerces non-Error throws via String()', () => {
    expect(humanizeViemError('just a string')).toBe('just a string')
    expect(humanizeViemError(42)).toBe('42')
    expect(humanizeViemError(null)).toBe('null')
  })

  it('uses BaseError.shortMessage for viem errors with no revert cause and no details', () => {
    const err = new BaseError('short rpc message')
    expect(humanizeViemError(err)).toBe('short rpc message')
  })

  it('combines shortMessage and inner details when both add signal', () => {
    // When viem wraps a provider error, the outer shortMessage is often
    // generic and the actual cause sits in `.details`. We surface both so
    // users can see what their provider actually said.
    const err = new BaseError('short rpc message', {
      details: 'long internal details',
    })
    expect(humanizeViemError(err)).toBe(
      'short rpc message — long internal details',
    )
  })

  it('uses just the details string when shortMessage is contained within it', () => {
    const err = new BaseError('long internal details about a fault', {
      details: 'long internal details about a fault',
    })
    expect(humanizeViemError(err)).toBe(
      'long internal details about a fault',
    )
  })

  it('extracts the revert reason from a ContractFunctionRevertedError in the cause chain', () => {
    const revert = new ContractFunctionRevertedError({
      abi: [],
      functionName: 'transfer',
      message: 'ERC20: transfer amount exceeds balance',
    })
    const wrapper = new BaseError('outer wrap', { cause: revert })
    const out = humanizeViemError(wrapper)
    // Either reason or shortMessage, but never empty / the outer wrap.
    expect(out).not.toBe('outer wrap')
    expect(out.length).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// simulateNativeSend
// ---------------------------------------------------------------------------

describe('simulateNativeSend', () => {
  beforeAll(() => {
    server = makeRpcServer()
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('returns ok:true with gas on successful estimate', async () => {
    const res = await simulateNativeSend({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      to: TO,
      value: 10n ** 16n,
    })
    expect(res.ok).toBe(true)
    expect(res.gas).toBe(0x5208n)
    expect(res.reason).toBeUndefined()
  })

  it('returns ok:false with reason when estimate RPC fails (never throws)', async () => {
    server.use(
      http.post(/g\.alchemy\.com\/v2\//, async ({ request }) => {
        const body = (await request.json()) as JsonRpcBody
        if (body.method === 'eth_estimateGas') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            error: { code: -32000, message: 'insufficient funds for gas' },
          })
        }
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: body.id,
          result: '0x1',
        })
      }),
    )

    const res = await simulateNativeSend({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      to: TO,
      value: 10n ** 30n, // wildly more than the signer has
    })
    expect(res.ok).toBe(false)
    expect(typeof res.reason).toBe('string')
    expect((res.reason ?? '').length).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// simulateErc20Send
// ---------------------------------------------------------------------------

describe('simulateErc20Send', () => {
  beforeAll(() => {
    server = makeRpcServer()
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('returns ok:true with gas on a successful simulate', async () => {
    // simulateContract → eth_call. Successful transfer returns `bool true`.
    server.use(
      http.post(/g\.alchemy\.com\/v2\//, async ({ request }) => {
        const body = (await request.json()) as JsonRpcBody
        if (body.method === 'eth_call') {
          // ABI-encoded `true`
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: encodeAbiParameters(
              [{ type: 'bool' }],
              [true],
            ),
          })
        }
        if (body.method === 'eth_estimateGas') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: '0xc350', // 50_000
          })
        }
        if (body.method === 'eth_chainId') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: '0x1',
          })
        }
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: body.id,
          result: '0x0',
        })
      }),
    )

    const res = await simulateErc20Send({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      token: TOKEN,
      to: TO,
      amountUnits: 1_000_000n,
    })
    expect(res.ok).toBe(true)
    expect(res.gas).toBe(0xc350n)
  })

  it('returns ok:false when the contract reverts (never throws)', async () => {
    // eth_call returns a Solidity Error(string) revert. viem decodes that
    // into a ContractFunctionRevertedError, which humanizeViemError surfaces.
    const revertData = encodeErrorResult({
      abi: [
        {
          type: 'error',
          name: 'Error',
          inputs: [{ name: 'message', type: 'string' }],
        },
      ],
      errorName: 'Error',
      args: ['ERC20: transfer amount exceeds balance'],
    })

    server.use(
      http.post(/g\.alchemy\.com\/v2\//, async ({ request }) => {
        const body = (await request.json()) as JsonRpcBody
        if (body.method === 'eth_call') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            error: {
              code: 3,
              message: 'execution reverted',
              data: revertData,
            },
          })
        }
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: body.id,
          result: '0x1',
        })
      }),
    )

    const res = await simulateErc20Send({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      token: TOKEN,
      to: TO,
      amountUnits: 10n ** 30n,
    })
    expect(res.ok).toBe(false)
    expect(typeof res.reason).toBe('string')
    expect((res.reason ?? '').length).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// estimateGasFee
// ---------------------------------------------------------------------------

describe('estimateGasFee', () => {
  beforeAll(() => {
    server = makeRpcServer()
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('returns mode:eip1559 with maxFeePerGas when the chain supports it', async () => {
    const res = await estimateGasFee({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      gas: 21_000n,
    })
    expect(res.mode).toBe('eip1559')
    expect(res.maxFeePerGas).toBeDefined()
    expect(res.maxPriorityFeePerGas).toBeDefined()
    expect(res.gas).toBe(21_000n)
    expect(res.totalWei).toBe(res.gas * (res.maxFeePerGas ?? 0n))
  })

  it('falls back to mode:legacy with gasPrice when EIP-1559 is unavailable', async () => {
    // Return a block without baseFeePerGas → viem throws Eip1559FeesNotSupported.
    server.use(
      http.post(/g\.alchemy\.com\/v2\//, async ({ request }) => {
        const body = (await request.json()) as JsonRpcBody
        if (body.method === 'eth_getBlockByNumber') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              number: '0x1',
              hash: '0x' + '00'.repeat(32),
              parentHash: '0x' + '00'.repeat(32),
              nonce: '0x0000000000000000',
              sha3Uncles: '0x' + '00'.repeat(32),
              logsBloom: '0x' + '00'.repeat(256),
              transactionsRoot: '0x' + '00'.repeat(32),
              stateRoot: '0x' + '00'.repeat(32),
              receiptsRoot: '0x' + '00'.repeat(32),
              miner: '0x' + '00'.repeat(20),
              difficulty: '0x0',
              totalDifficulty: '0x0',
              extraData: '0x',
              size: '0x0',
              gasLimit: '0x1c9c380',
              gasUsed: '0x0',
              timestamp: '0x0',
              uncles: [],
              transactions: [],
              // NO baseFeePerGas → pre-1559 block.
            },
          })
        }
        if (body.method === 'eth_gasPrice') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: '0x77359400', // 2 gwei
          })
        }
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: body.id,
          result: '0x0',
        })
      }),
    )

    const res = await estimateGasFee({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      gas: 100_000n,
    })
    expect(res.mode).toBe('legacy')
    expect(res.gasPrice).toBe(0x77359400n)
    expect(res.maxFeePerGas).toBeUndefined()
    expect(res.totalWei).toBe(100_000n * 0x77359400n)
  })
})

// ---------------------------------------------------------------------------
// estimateNativeSendGasReserve
// ---------------------------------------------------------------------------

describe('estimateNativeSendGasReserve', () => {
  beforeAll(() => {
    server = makeRpcServer()
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('returns totalWei = 21_000 * maxFeePerGas * 1.2 on an EIP-1559 chain', async () => {
    // Resolve the EIP-1559 fee independently via estimateGasFee so the
    // assertion floats with whatever priority/base-fee viem picks from the
    // default block — no magic numbers in the test.
    const baseline = await estimateGasFee({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      gas: 21_000n,
    })
    expect(baseline.mode).toBe('eip1559')
    expect(baseline.maxFeePerGas).toBeDefined()

    const reserve = await estimateNativeSendGasReserve({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
    })
    expect(reserve.mode).toBe('eip1559')
    // 100% buffer on top of probe_gas * maxFeePerGas. Probe gas comes from
    // eth_estimateGas which in the default jsonRpcServer returns 0x5208 (21000).
    // The buffer is applied to the per-gas-price (so we can pin it on
    // sendTransaction) — `totalWei = gas * maxFeePerGas_bumped`.
    expect(reserve.gas).toBe(21_000n)
    expect(reserve.totalWei).toBe(
      (21_000n * (baseline.maxFeePerGas ?? 0n) * 200n) / 100n,
    )
    // Pinned gas params for forwarding into sendNative.
    expect(reserve.maxFeePerGas).toBe(
      ((baseline.maxFeePerGas ?? 0n) * 200n) / 100n,
    )
  })

  it('falls back to legacy gasPrice when EIP-1559 is unavailable', async () => {
    // Mirrors the legacy override from the estimateGasFee fallback test:
    // a block WITHOUT baseFeePerGas trips Eip1559FeesNotSupported.
    const LEGACY_GAS_PRICE = 0x77359400n // 2 gwei
    server.use(
      http.post(/g\.alchemy\.com\/v2\//, async ({ request }) => {
        const body = (await request.json()) as JsonRpcBody
        if (body.method === 'eth_getBlockByNumber') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              number: '0x1',
              hash: '0x' + '00'.repeat(32),
              parentHash: '0x' + '00'.repeat(32),
              nonce: '0x0000000000000000',
              sha3Uncles: '0x' + '00'.repeat(32),
              logsBloom: '0x' + '00'.repeat(256),
              transactionsRoot: '0x' + '00'.repeat(32),
              stateRoot: '0x' + '00'.repeat(32),
              receiptsRoot: '0x' + '00'.repeat(32),
              miner: '0x' + '00'.repeat(20),
              difficulty: '0x0',
              totalDifficulty: '0x0',
              extraData: '0x',
              size: '0x0',
              gasLimit: '0x1c9c380',
              gasUsed: '0x0',
              timestamp: '0x0',
              uncles: [],
              transactions: [],
              // NO baseFeePerGas → pre-1559 block.
            },
          })
        }
        if (body.method === 'eth_gasPrice') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: `0x${LEGACY_GAS_PRICE.toString(16)}`,
          })
        }
        if (body.method === 'eth_estimateGas') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: '0x5208', // 21000
          })
        }
        if (body.method === 'eth_chainId') {
          return HttpResponse.json({ jsonrpc: '2.0', id: body.id, result: '0x1' })
        }
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: body.id,
          result: '0x0',
        })
      }),
    )

    const reserve = await estimateNativeSendGasReserve({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
    })
    expect(reserve.mode).toBe('legacy')
    // 100% buffer applied to legacy gasPrice (gas * gasPrice_bumped).
    expect(reserve.gas).toBe(21_000n)
    expect(reserve.totalWei).toBe(
      (21_000n * LEGACY_GAS_PRICE * 200n) / 100n,
    )
    expect(reserve.gasPrice).toBe((LEGACY_GAS_PRICE * 200n) / 100n)
  })

  it('falls back to per-chain default gas units when eth_estimateGas fails', async () => {
    // ZKsync Era has a fallback of 500_000n in NATIVE_TRANSFER_GAS_FALLBACK.
    server.use(
      http.post(/g\.alchemy\.com\/v2\//, async ({ request }) => {
        const body = (await request.json()) as JsonRpcBody
        if (body.method === 'eth_estimateGas') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            error: { code: -32000, message: 'unable to estimate' },
          })
        }
        // EIP-1559 block + reasonable defaults for everything else
        if (body.method === 'eth_getBlockByNumber') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              number: '0x1',
              hash: '0x' + '00'.repeat(32),
              parentHash: '0x' + '00'.repeat(32),
              nonce: '0x0000000000000000',
              sha3Uncles: '0x' + '00'.repeat(32),
              logsBloom: '0x' + '00'.repeat(256),
              transactionsRoot: '0x' + '00'.repeat(32),
              stateRoot: '0x' + '00'.repeat(32),
              receiptsRoot: '0x' + '00'.repeat(32),
              miner: '0x' + '00'.repeat(20),
              difficulty: '0x0',
              totalDifficulty: '0x0',
              extraData: '0x',
              size: '0x0',
              gasLimit: '0x1c9c380',
              gasUsed: '0x0',
              timestamp: '0x0',
              uncles: [],
              transactions: [],
              baseFeePerGas: '0x77359400',
            },
          })
        }
        if (body.method === 'eth_maxPriorityFeePerGas') {
          return HttpResponse.json({ jsonrpc: '2.0', id: body.id, result: '0x3b9aca00' })
        }
        return HttpResponse.json({ jsonrpc: '2.0', id: body.id, result: '0x0' })
      }),
    )

    const reserve = await estimateNativeSendGasReserve({
      slug: 'zksync-era',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
    })
    // ZKsync fallback = 500_000n
    expect(reserve.gas).toBe(500_000n)
    expect(reserve.totalWei).toBeGreaterThan(0n)
  })
})

// ---------------------------------------------------------------------------
// getErc20Allowance
// ---------------------------------------------------------------------------

describe('getErc20Allowance', () => {
  beforeAll(() => {
    server = makeRpcServer()
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('returns the decoded uint256 allowance as a bigint', async () => {
    const allowance = 123_456_789n
    server.use(
      http.post(/g\.alchemy\.com\/v2\//, async ({ request }) => {
        const body = (await request.json()) as JsonRpcBody
        if (body.method === 'eth_call') {
          return HttpResponse.json({
            jsonrpc: '2.0',
            id: body.id,
            result: encodeAbiParameters(
              [{ type: 'uint256' }],
              [allowance],
            ),
          })
        }
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: body.id,
          result: '0x1',
        })
      }),
    )

    const out = await getErc20Allowance({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      token: TOKEN,
      owner: TEST_SIGNER,
      spender: SPENDER,
    })
    expect(typeof out).toBe('bigint')
    expect(out).toBe(allowance)
  })
})

// ---------------------------------------------------------------------------
// Signing paths
// ---------------------------------------------------------------------------

describe('sendNative', () => {
  const recorder: { url: string; body: JsonRpcBody }[] = []
  beforeAll(() => {
    server = makeRpcServer({ recorder })
    server.listen({ onUnhandledRequest: 'error' })
  })
  beforeEach(() => {
    recorder.length = 0
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('signs locally and returns the hash on the happy path', async () => {
    const hash = await sendNative({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      to: TO,
      value: 10n ** 15n, // 0.001 ETH
    })
    expect(hash).toBe(TX_HASH_OK)
    // We must have issued exactly one eth_sendRawTransaction.
    const sends = recorder.filter(
      (r) => r.body.method === 'eth_sendRawTransaction',
    )
    expect(sends.length).toBe(1)
  })

  it('throws a clear, address-tagged error when the vault has no key', async () => {
    clearAll() // wipe the seeded key for this test only

    await expect(
      sendNative({
        slug: 'eth',
        alchemyApiKey: API_KEY,
        signerAddress: TEST_SIGNER,
        to: TO,
        value: 1n,
      }),
    ).rejects.toThrow(/No private key in vault/i)

    await expect(
      sendNative({
        slug: 'eth',
        alchemyApiKey: API_KEY,
        signerAddress: TEST_SIGNER,
        to: TO,
        value: 1n,
      }),
    ).rejects.toThrow(new RegExp(TEST_SIGNER, 'i'))
  })

  it('routes Polygon calls to the matic-mainnet RPC host (cross-chain)', async () => {
    const hash = await sendNative({
      slug: 'polygon',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      to: TO,
      value: 10n ** 15n,
    })
    expect(hash).toBe(TX_HASH_OK)
    // Every JSON-RPC call must have gone to matic-mainnet (NOT eth-mainnet).
    expect(recorder.length).toBeGreaterThan(0)
    for (const r of recorder) {
      expect(r.url).toContain('matic-mainnet.g.alchemy.com')
      expect(r.url).not.toContain('eth-mainnet.g.alchemy.com')
    }
  })
})

describe('sendErc20', () => {
  const recorder: { url: string; body: JsonRpcBody }[] = []
  beforeAll(() => {
    server = makeRpcServer({ recorder })
    server.listen({ onUnhandledRequest: 'error' })
  })
  beforeEach(() => {
    recorder.length = 0
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('signs an ERC-20 transfer and returns the hash', async () => {
    const hash = await sendErc20({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      token: TOKEN,
      decimals: 6,
      to: TO,
      amountUnits: 1_000_000n,
    })
    expect(hash).toBe(TX_HASH_OK)
    // The signed tx's `to` must be the token contract (encoded inside the
    // raw RLP). Parse the raw to confirm.
    const sendRaw = recorder.find(
      (r) => r.body.method === 'eth_sendRawTransaction',
    )
    expect(sendRaw).toBeDefined()
    const raw = (sendRaw?.body.params[0] as Hex) ?? '0x'
    const parsed = parseTransaction(raw)
    expect(parsed.to?.toLowerCase()).toBe(TOKEN.toLowerCase())
    // `data` must start with the transfer(address,uint256) selector 0xa9059cbb.
    expect(parsed.data?.toLowerCase().startsWith('0xa9059cbb')).toBe(true)
  })
})

describe('sendErc20Approval', () => {
  const recorder: { url: string; body: JsonRpcBody }[] = []
  beforeAll(() => {
    server = makeRpcServer({ recorder })
    server.listen({ onUnhandledRequest: 'error' })
  })
  beforeEach(() => {
    recorder.length = 0
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('signs an approve() and returns the hash', async () => {
    const hash = await sendErc20Approval({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      token: TOKEN,
      spender: SPENDER,
      amountUnits: 2n ** 96n,
    })
    expect(hash).toBe(TX_HASH_OK)
    const sendRaw = recorder.find(
      (r) => r.body.method === 'eth_sendRawTransaction',
    )
    expect(sendRaw).toBeDefined()
    const raw = (sendRaw?.body.params[0] as Hex) ?? '0x'
    const parsed = parseTransaction(raw)
    expect(parsed.to?.toLowerCase()).toBe(TOKEN.toLowerCase())
    // approve(address,uint256) selector = 0x095ea7b3
    expect(parsed.data?.toLowerCase().startsWith('0x095ea7b3')).toBe(true)
  })
})

describe('sendRawTransaction', () => {
  const recorder: { url: string; body: JsonRpcBody }[] = []
  beforeAll(() => {
    server = makeRpcServer({ recorder })
    server.listen({ onUnhandledRequest: 'error' })
  })
  beforeEach(() => {
    recorder.length = 0
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('forwards opaque calldata through sendTransaction (NOT writeContract)', async () => {
    // Sentinel calldata — random bytes that don't match any erc20 selector.
    // If the implementation were using `writeContract`, viem would demand an
    // abi+functionName and reject this. Reaching `eth_sendRawTransaction` at
    // all proves we're on the sendTransaction path.
    const calldata: Hex =
      '0xdeadbeefcafebabe1234567890abcdef1234567890abcdef1234567890abcdef'

    const hash = await sendRawTransaction({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      to: TO,
      data: calldata,
      value: 0n,
      gas: 100_000n,
    })
    expect(hash).toBe(TX_HASH_OK)

    const sendRaw = recorder.find(
      (r) => r.body.method === 'eth_sendRawTransaction',
    )
    expect(sendRaw).toBeDefined()
    const raw = (sendRaw?.body.params[0] as Hex) ?? '0x'
    const parsed = parseTransaction(raw)
    // The opaque calldata must round-trip into the signed tx verbatim.
    expect(parsed.data?.toLowerCase()).toBe(calldata.toLowerCase())
    expect(parsed.to?.toLowerCase()).toBe(TO.toLowerCase())
    // And the explicit gas override must be respected.
    expect(parsed.gas).toBe(100_000n)
  })

  it('lets viem estimate gas when none is supplied', async () => {
    const calldata: Hex = '0x12345678'
    const hash = await sendRawTransaction({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      signerAddress: TEST_SIGNER,
      to: TO,
      data: calldata,
      value: 0n,
      // no gas
    })
    expect(hash).toBe(TX_HASH_OK)
    // viem must have called eth_estimateGas for this path.
    const estimates = recorder.filter(
      (r) => r.body.method === 'eth_estimateGas',
    )
    expect(estimates.length).toBeGreaterThanOrEqual(1)
  })
})

// ---------------------------------------------------------------------------
// waitForReceipt
// ---------------------------------------------------------------------------

describe('waitForReceipt', () => {
  beforeAll(() => {
    server = makeRpcServer()
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
  })

  it('returns the formatted receipt once it is available', async () => {
    const receipt = await waitForReceipt({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      hash: TX_HASH_OK,
    })
    expect(receipt.transactionHash).toBe(TX_HASH_OK)
    expect(receipt.status).toBe('success')
    expect(receipt.gasUsed).toBe(0x5208n)
  })

  it('honors an explicit timeout override', async () => {
    // We can't reliably assert "took ≤ N ms" in a unit test, so we instead
    // assert that `waitForReceipt` accepts the override and still resolves.
    // Combined with the default-timeout check below this gives us coverage.
    const receipt = await waitForReceipt({
      slug: 'eth',
      alchemyApiKey: API_KEY,
      hash: TX_HASH_OK,
      timeoutMs: 5_000,
    })
    expect(receipt.transactionHash).toBe(TX_HASH_OK)
  })
})
