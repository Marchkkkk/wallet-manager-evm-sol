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
 * Estimate the wei to RESERVE when filling the "Max" amount for a native
 * token send. Standard ETH transfers use 21 000 gas — we multiply by the
 * current per-gas price (EIP-1559 max fee where available, else legacy
 * `gasPrice`) and apply a 20% safety buffer so a fee spike between estimate
 * and broadcast still leaves room.
 *
 * The caller subtracts the returned `totalWei` from the user's native
 * balance before parsing the resulting human-units string back into the
 * amount field. `mode` is surfaced for diagnostics / future UI display.
 *
 * Implementation delegates to {@link estimateGasFee} so EIP-1559 vs legacy
 * detection (and any future per-chain quirks) stay in one place.
 */
export async function estimateNativeSendGasReserve(args: {
  slug: ChainSlug
  alchemyApiKey: string
}): Promise<{ totalWei: bigint; mode: 'eip1559' | 'legacy' }> {
  // 21 000 = canonical gas budget for a plain native transfer (EIP-2200).
  const NATIVE_TRANSFER_GAS = 21_000n
  const estimate = await estimateGasFee({
    slug: args.slug,
    alchemyApiKey: args.alchemyApiKey,
    gas: NATIVE_TRANSFER_GAS,
  })
  // 20% safety buffer on top of the live estimate.
  const totalWei = (estimate.totalWei * 120n) / 100n
  return { totalWei, mode: estimate.mode }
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
}): Promise<Hex> {
  return withSigningClient(args, async (walletClient, account) => {
    return walletClient.sendTransaction({
      account,
      to: args.to,
      value: args.value,
      chain: walletClient.chain,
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
