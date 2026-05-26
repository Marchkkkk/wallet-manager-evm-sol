/**
 * High-level transaction sender — the *only* module that pairs `pkVault`
 * with the viem `WalletClient` factory. Every signing path in the app must
 * funnel through here so the rules below are enforced in exactly one place:
 *
 *   1. Private keys NEVER leave `pkVault.withKey`'s callback. The PK is
 *      consumed inside the closure to build a viem `Account`, then dropped.
 *      No public function in this module returns, logs, or otherwise yields
 *      raw key material.
 *
 *   2. Simulation (`simulateNativeSend`, `simulateErc20Send`) NEVER throws.
 *      RPC failures, EVM reverts, and bad inputs are all collapsed into a
 *      `SimulationResult` so the UI can render a clear preview without try/
 *      catch noise at the call site.
 *
 *   3. `sendRawTransaction` is for opaque calldata (the 0x swap path). It
 *      goes through `walletClient.sendTransaction`, NOT `writeContract` —
 *      `writeContract` insists on an ABI and would reject the swap router's
 *      pre-encoded bytes.
 *
 * Receipt waiting:
 *   - The default timeout is `chain.blockTimeMs * 30` — long enough for L1
 *     finality but short enough to fail fast on dropped txs. Callers needing
 *     a tighter or looser budget pass `timeoutMs` explicitly.
 *
 * AbortSignal:
 *   - Not exposed in this commit. The viem read calls inherit a default
 *     internal timeout; if Phase B UI needs cancellation, add a `signal`
 *     option here, plumb it through `simulate*` and `wait*`, and update the
 *     public clients to forward it.
 */

import type {
  Account,
  Address,
  Hex,
  PublicClient,
  TransactionReceipt,
  WalletClient,
} from 'viem'
import {
  BaseError,
  ContractFunctionRevertedError,
  erc20Abi,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

import type { ChainSlug } from '@/lib/chains'
import { chainBySlug } from '@/lib/chains'
import * as pkVault from '@/lib/pkVault'
import { getPublicClient, getWalletClient } from '@/lib/walletClient'

// ---------------------------------------------------------------------------
// Public result types
// ---------------------------------------------------------------------------

/**
 * Outcome of a dry-run gas estimation.
 *
 * `ok: true` carries a `gas` budget the caller can pair with
 * {@link estimateGasFee} to display a total cost.
 *
 * `ok: false` carries a short, user-facing `reason` derived from the
 * underlying viem error via {@link humanizeViemError}.
 */
export interface SimulationResult {
  ok: boolean
  gas?: bigint
  reason?: string
}

/**
 * Resolved gas pricing for a `gas` budget. `mode` discriminates which set of
 * price fields is populated — viem's `estimateFeesPerGas` returns EIP-1559
 * values on supporting chains, and `getGasPrice` returns a legacy single
 * price on chains that don't.
 */
export interface GasEstimate {
  gas: bigint
  totalWei: bigint
  maxFeePerGas?: bigint
  maxPriorityFeePerGas?: bigint
  gasPrice?: bigint
  mode: 'eip1559' | 'legacy'
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Convert any viem-thrown error into a one-line, user-readable string.
 *
 * Strategy (in order):
 *   1. Walk the cause chain for a {@link ContractFunctionRevertedError} —
 *      that yields the Solidity revert reason verbatim (best signal).
 *   2. Fall back to viem's `shortMessage` on any {@link BaseError}.
 *   3. Plain `Error` → its `message`.
 *   4. Anything else → `String(err)`.
 *
 * Exported for testability; the `simulate*` functions use this to populate
 * `SimulationResult.reason`.
 */
export function humanizeViemError(err: unknown): string {
  if (err instanceof BaseError) {
    const revertErr = err.walk(
      (e) => e instanceof ContractFunctionRevertedError,
    )
    if (revertErr instanceof ContractFunctionRevertedError) {
      return (
        revertErr.reason ??
        revertErr.shortMessage ??
        'Transaction would revert'
      )
    }

    // Dig for the most-informative inner provider message. viem wraps
    // HTTP/RPC errors several layers deep:
    //   TransactionExecutionError
    //     → HttpRequestError | RpcRequestError
    //         → details: "<actual Alchemy / RPC message>"
    // The outer `shortMessage` is often generic ("An error occurred while
    // executing the transaction"), so we prefer the innermost `details`
    // string when present.
    const detailsHolder = err.walk((e) => {
      if (!(e instanceof BaseError)) return false
      const d = (e as { details?: unknown }).details
      return typeof d === 'string' && d.length > 0
    })
    if (detailsHolder instanceof BaseError) {
      const d = (detailsHolder as { details?: unknown }).details
      if (typeof d === 'string' && d.length > 0) {
        // Combine the outer short label with the provider message when both
        // add signal (e.g. "Insufficient funds: 0xdeadbeef out of gas").
        if (
          err.shortMessage &&
          err.shortMessage !== d &&
          !err.shortMessage.includes(d)
        ) {
          return `${err.shortMessage} — ${d}`
        }
        return d
      }
    }
    return err.shortMessage
  }
  if (err instanceof Error) return err.message
  return String(err)
}

/**
 * Pull a key from the vault, derive the viem `Account`, and run `fn` with
 * a freshly-bound `WalletClient`. Throws a deterministic, address-tagged
 * error if the vault has no key (so the UI can surface a recovery prompt).
 *
 * The PK never escapes the closure: `fn` receives only the `walletClient`
 * (which holds the Account, not the raw bytes).
 */
async function withSigningClient<T>(
  args: {
    slug: ChainSlug
    alchemyApiKey: string
    signerAddress: Address
  },
  fn: (walletClient: WalletClient, account: Account) => Promise<T>,
): Promise<T> {
  const result = pkVault.withKey(args.signerAddress, async (pk) => {
    const account = privateKeyToAccount(pk)
    const walletClient = getWalletClient(args.slug, args.alchemyApiKey, account)
    return fn(walletClient, account)
  })
  if (result === null) {
    throw new Error(`No private key in vault for ${args.signerAddress}`)
  }
  return result
}

// ---------------------------------------------------------------------------
// Read-only paths — no PK, no signing
// ---------------------------------------------------------------------------

/**
 * Dry-run a native (ETH/POL/BNB/…) transfer. Never throws: a failed RPC,
 * insufficient balance, or anything else surfaces as `{ ok: false, reason }`.
 */
export async function simulateNativeSend(args: {
  slug: ChainSlug
  alchemyApiKey: string
  signerAddress: Address
  to: Address
  value: bigint
}): Promise<SimulationResult> {
  const publicClient: PublicClient = getPublicClient(
    args.slug,
    args.alchemyApiKey,
  )
  try {
    const gas = await publicClient.estimateGas({
      account: args.signerAddress,
      to: args.to,
      value: args.value,
    })
    return { ok: true, gas }
  } catch (err) {
    return { ok: false, reason: humanizeViemError(err) }
  }
}

/**
 * Dry-run an ERC-20 `transfer(to, amount)`. Performs both `simulateContract`
 * (to surface a revert reason in `reason`) and `estimateContractGas` (to get
 * a reliable gas number — `simulateContract` doesn't always populate it).
 *
 * Never throws.
 */
export async function simulateErc20Send(args: {
  slug: ChainSlug
  alchemyApiKey: string
  signerAddress: Address
  token: Address
  to: Address
  amountUnits: bigint
}): Promise<SimulationResult> {
  const publicClient: PublicClient = getPublicClient(
    args.slug,
    args.alchemyApiKey,
  )
  try {
    // `simulateContract` is the revert-surface call; we ignore its return
    // value but rely on it throwing a typed error if the call would revert.
    await publicClient.simulateContract({
      account: args.signerAddress,
      address: args.token,
      abi: erc20Abi,
      functionName: 'transfer',
      args: [args.to, args.amountUnits],
    })
    const gas = await publicClient.estimateContractGas({
      account: args.signerAddress,
      address: args.token,
      abi: erc20Abi,
      functionName: 'transfer',
      args: [args.to, args.amountUnits],
    })
    return { ok: true, gas }
  } catch (err) {
    return { ok: false, reason: humanizeViemError(err) }
  }
}

/**
 * Resolve gas pricing for a known `gas` budget.
 *
 * Tries EIP-1559 first (modern path); if the chain or RPC doesn't surface
 * a `maxFeePerGas`, falls back to legacy `gasPrice`. `totalWei` is the
 * caller-visible "how much will this cost" number.
 */
export async function estimateGasFee(args: {
  slug: ChainSlug
  alchemyApiKey: string
  gas: bigint
}): Promise<GasEstimate> {
  const publicClient: PublicClient = getPublicClient(
    args.slug,
    args.alchemyApiKey,
  )
  try {
    const fees = await publicClient.estimateFeesPerGas()
    if (!fees.maxFeePerGas) throw new Error('no eip1559')
    return {
      gas: args.gas,
      maxFeePerGas: fees.maxFeePerGas,
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      totalWei: args.gas * fees.maxFeePerGas,
      mode: 'eip1559',
    }
  } catch {
    const gasPrice = await publicClient.getGasPrice()
    return {
      gas: args.gas,
      gasPrice,
      totalWei: args.gas * gasPrice,
      mode: 'legacy',
    }
  }
}

/**
/**
 * Per-chain fallback gas units for a native send, used when `estimateGas`
 * fails. L1-style chains use the canonical 21 000; L2s and ZK-rollups
 * routinely consume 5-50× more due to pubdata / verifier overhead, so we
 * pad those generously. ZKsync Era in particular has been observed at
 * 200k-500k gas for a plain ETH transfer.
 */
const NATIVE_TRANSFER_GAS_FALLBACK: Record<string, bigint> = {
  eth: 21_000n,
  polygon: 21_000n,
  bsc: 21_000n,
  avalanche: 21_000n,
  gnosis: 21_000n,
  optimism: 30_000n,
  base: 30_000n,
  arbitrum: 80_000n,
  linea: 50_000n,
  zora: 30_000n,
  'zksync-era': 500_000n,
}

/**
 * Estimate the wei to RESERVE when filling the "Max" amount for a native
 * token send.
 *
 * Strategy:
 *   1. Probe the chain's actual gas units with `estimateGas({ from, to: from, value: 1 })`
 *      — a no-op self-send. This is chain-aware (e.g. ZKsync's L2 fee model
 *      is captured automatically) instead of relying on a hardcoded 21 000.
 *   2. Multiply by the live per-gas price (EIP-1559 max fee where available,
 *      else legacy `gasPrice`).
 *   3. Apply a 50% safety buffer so a fee spike or block-base-fee swing
 *      between estimate and broadcast still leaves room.
 *
 * If the probe fails (no RPC, bad signer), fall back to the per-chain
 * conservative units in {@link NATIVE_TRANSFER_GAS_FALLBACK}.
 *
 * The caller subtracts the returned `totalWei` from the user's native
 * balance before parsing the resulting human-units string back into the
 * amount field. `mode` is surfaced for diagnostics / future UI display.
 */
export interface NativeGasReserve {
  /** Total wei reserved (gas × per-gas-price × buffer). */
  totalWei: bigint
  /** Gas units used in the calculation. */
  gas: bigint
  mode: 'eip1559' | 'legacy'
  /**
   * Per-gas fee bumped by the buffer. Pass this same value to
   * `sendNative` / `sendErc20` so viem doesn't recompute (and potentially
   * exceed) the budget at broadcast time. Set for `mode: 'eip1559'`.
   */
  maxFeePerGas?: bigint
  /** Priority fee corresponding to `maxFeePerGas`. Set for `mode: 'eip1559'`. */
  maxPriorityFeePerGas?: bigint
  /** Legacy `gasPrice` (already bumped by the buffer). Set for `mode: 'legacy'`. */
  gasPrice?: bigint
}

export async function estimateNativeSendGasReserve(args: {
  slug: ChainSlug
  alchemyApiKey: string
  /**
   * Signer address. Used as both `from` AND `to` in the gas-probe call so
   * the estimate reflects the chain's real per-tx overhead. Required —
   * without it we'd have to fall back to the hardcoded units immediately.
   */
  signerAddress: Address
}): Promise<NativeGasReserve> {
  const publicClient: PublicClient = getPublicClient(
    args.slug,
    args.alchemyApiKey,
  )

  let gas: bigint
  try {
    // Self-send probe with value=1 wei. value=0 sometimes short-circuits to
    // a tiny estimate that doesn't reflect the chain's actual per-tx overhead.
    gas = await publicClient.estimateGas({
      account: args.signerAddress,
      to: args.signerAddress,
      value: 1n,
    })
  } catch {
    gas = NATIVE_TRANSFER_GAS_FALLBACK[args.slug] ?? 100_000n
  }

  const estimate = await estimateGasFee({
    slug: args.slug,
    alchemyApiKey: args.alchemyApiKey,
    gas,
  })

  // 100% safety buffer. We bump the per-gas-price (not just the total)
  // and FREEZE this exact maxFeePerGas into the eventual broadcast — so
  // viem's own block-time recompute can't push the chain's pre-validation
  // formula `value + gas * maxFeePerGas > balance` above the reserve we
  // already subtracted. Previously 1.5x caused intermittent "insufficient
  // MaxFeePerGas for sender balance" rejections on Gnosis / ZKsync where
  // baseFee swings between blocks.
  const BUFFER_NUM = 200n
  const BUFFER_DEN = 100n

  if (estimate.mode === 'eip1559' && estimate.maxFeePerGas !== undefined) {
    const maxFeePerGas =
      (estimate.maxFeePerGas * BUFFER_NUM) / BUFFER_DEN
    const maxPriorityFeePerGas =
      estimate.maxPriorityFeePerGas !== undefined
        ? (estimate.maxPriorityFeePerGas * BUFFER_NUM) / BUFFER_DEN
        : undefined
    return {
      totalWei: gas * maxFeePerGas,
      gas,
      mode: 'eip1559',
      maxFeePerGas,
      ...(maxPriorityFeePerGas !== undefined && { maxPriorityFeePerGas }),
    }
  }

  // legacy
  const gasPrice = ((estimate.gasPrice ?? 0n) * BUFFER_NUM) / BUFFER_DEN
  return {
    totalWei: gas * gasPrice,
    gas,
    mode: 'legacy',
    gasPrice,
  }
}

/**
 * Read `allowance(owner, spender)` on an ERC-20. Used by the swap path to
 * decide whether an approval tx is needed before the swap itself.
 */
export async function getErc20Allowance(args: {
  slug: ChainSlug
  alchemyApiKey: string
  token: Address
  owner: Address
  spender: Address
}): Promise<bigint> {
  const publicClient: PublicClient = getPublicClient(
    args.slug,
    args.alchemyApiKey,
  )
  return publicClient.readContract({
    address: args.token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [args.owner, args.spender],
  })
}

/**
 * Block until the receipt is mined (or `timeoutMs` elapses). Default budget
 * is `chain.blockTimeMs * 30` — enough headroom for typical L1 confirmations
 * without hanging the UI forever on a dropped tx.
 */
export async function waitForReceipt(args: {
  slug: ChainSlug
  alchemyApiKey: string
  hash: Hex
  timeoutMs?: number
}): Promise<TransactionReceipt> {
  const publicClient: PublicClient = getPublicClient(
    args.slug,
    args.alchemyApiKey,
  )
  const chain = chainBySlug[args.slug]
  const timeout = args.timeoutMs ?? chain.blockTimeMs * 30
  return publicClient.waitForTransactionReceipt({
    hash: args.hash,
    timeout,
  })
}

// ---------------------------------------------------------------------------
// Signing paths — every one funnels through `withSigningClient`
// ---------------------------------------------------------------------------

/**
 * Sign + broadcast a native-currency transfer. Returns the tx hash.
 * @throws if `signerAddress` has no key in {@link pkVault}.
 */
export async function sendNative(args: {
  slug: ChainSlug
  alchemyApiKey: string
  signerAddress: Address
  to: Address
  value: bigint
  /**
   * Optional explicit gas/fee parameters. When set, viem skips its own
   * fee-recomputation and uses these verbatim — important when the caller
   * has already subtracted these exact gas costs from the value (Max path).
   * Mixing modes is fine: pass `gasPrice` for legacy chains, or
   * `maxFeePerGas` + optional `maxPriorityFeePerGas` for EIP-1559.
   */
  gas?: bigint
  maxFeePerGas?: bigint
  maxPriorityFeePerGas?: bigint
  gasPrice?: bigint
}): Promise<Hex> {
  return withSigningClient(args, async (walletClient, account) => {
    // viem rejects mixing legacy + EIP-1559 fee fields, so we branch
    // on which one the caller supplied. If neither is supplied, viem
    // estimates on its own (old behavior).
    if (args.maxFeePerGas !== undefined) {
      return walletClient.sendTransaction({
        account,
        to: args.to,
        value: args.value,
        chain: walletClient.chain,
        ...(args.gas !== undefined && { gas: args.gas }),
        maxFeePerGas: args.maxFeePerGas,
        ...(args.maxPriorityFeePerGas !== undefined && {
          maxPriorityFeePerGas: args.maxPriorityFeePerGas,
        }),
      })
    }
    if (args.gasPrice !== undefined) {
      return walletClient.sendTransaction({
        account,
        to: args.to,
        value: args.value,
        chain: walletClient.chain,
        ...(args.gas !== undefined && { gas: args.gas }),
        gasPrice: args.gasPrice,
      })
    }
    return walletClient.sendTransaction({
      account,
      to: args.to,
      value: args.value,
      chain: walletClient.chain,
      ...(args.gas !== undefined && { gas: args.gas }),
    })
  })
}

/**
 * Sign + broadcast an ERC-20 `transfer`. Returns the tx hash.
 * `decimals` is accepted for symmetry with the UI layer (which displays
 * the human amount) but isn't consumed here — `amountUnits` is already in
 * smallest units.
 *
 * @throws if `signerAddress` has no key in {@link pkVault}.
 */
export async function sendErc20(args: {
  slug: ChainSlug
  alchemyApiKey: string
  signerAddress: Address
  token: Address
  decimals: number
  to: Address
  amountUnits: bigint
}): Promise<Hex> {
  void args.decimals
  return withSigningClient(args, async (walletClient, account) => {
    return walletClient.writeContract({
      account,
      address: args.token,
      abi: erc20Abi,
      functionName: 'transfer',
      args: [args.to, args.amountUnits],
      chain: walletClient.chain,
    })
  })
}

/**
 * Sign + broadcast an ERC-20 `approve(spender, amount)`. Returns the tx
 * hash. Caller passes `amountUnits` already in smallest units — set to
 * `2n ** 256n - 1n` for an unlimited approval.
 *
 * @throws if `signerAddress` has no key in {@link pkVault}.
 */
export async function sendErc20Approval(args: {
  slug: ChainSlug
  alchemyApiKey: string
  signerAddress: Address
  token: Address
  spender: Address
  amountUnits: bigint
}): Promise<Hex> {
  return withSigningClient(args, async (walletClient, account) => {
    return walletClient.writeContract({
      account,
      address: args.token,
      abi: erc20Abi,
      functionName: 'approve',
      args: [args.spender, args.amountUnits],
      chain: walletClient.chain,
    })
  })
}

/**
 * Broadcast a pre-encoded transaction (the 0x swap path).
 *
 * Uses `sendTransaction` — NOT `writeContract` — because the calldata is
 * opaque router bytecode, not an ABI-encoded contract call. `writeContract`
 * insists on (abi, functionName, args) and would reject this.
 *
 * `gas` may be omitted; viem will run its own estimation in that case.
 *
 * @throws if `signerAddress` has no key in {@link pkVault}.
 */
export async function sendRawTransaction(args: {
  slug: ChainSlug
  alchemyApiKey: string
  signerAddress: Address
  to: Address
  data: Hex
  value: bigint
  gas?: bigint
}): Promise<Hex> {
  return withSigningClient(args, async (walletClient, account) => {
    return walletClient.sendTransaction({
      account,
      to: args.to,
      data: args.data,
      value: args.value,
      gas: args.gas,
      chain: walletClient.chain,
    })
  })
}
