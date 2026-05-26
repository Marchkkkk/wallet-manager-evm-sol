import * as React from 'react'
import { ChevronDown, Info } from 'lucide-react'
import { formatUnits, parseUnits } from 'viem'
import { toast } from 'sonner'

import type { NetworkData, TokenBalance, Wallet } from '@/types'
import type { ChainSlug } from '@/lib/chains'
import { NATIVE_TOKEN_SENTINEL, chainBySlug } from '@/lib/chains'
import { isValidAddress, normalizeAddress } from '@/lib/address'
import { formatTokenAmount } from '@/lib/format'
import { estimateNativeSendGasReserve } from '@/lib/txSender'
import { useWalletStore } from '@/stores/walletStore'
import { cn } from '@/lib/utils'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/**
 * Form draft assembled by {@link SendForm} and handed to the preview step.
 *
 * `tokenKey` uses the shape `${chainSlug}:${contractAddress | NATIVE_TOKEN_SENTINEL}`
 * — the same identifier the form uses internally to disambiguate native vs
 * ERC-20 tokens on the same chain.
 */
/**
 * Pinned gas params captured at Max-click time for a native send. When
 * present, these flow through to `walletClient.sendTransaction` verbatim
 * so viem's broadcast-time fee recompute can't push the chain's pre-validation
 * formula `value + gas * maxFeePerGas > balance` above the reserve we
 * already subtracted from `amount`. Absent for ERC-20 sends and for native
 * sends where the user typed an amount manually (in which case viem
 * estimates fresh, which is fine because there's headroom).
 */
export interface SendGasOverride {
  gas: bigint
  maxFeePerGas?: bigint
  maxPriorityFeePerGas?: bigint
  gasPrice?: bigint
}

export interface SendDraft {
  chainSlug: string
  tokenKey: string
  recipient: string
  amount: string
  gasOverride?: SendGasOverride
}

export interface SendFormProps {
  /** Sender wallet — `wallet.data` is the sole source of chain/token options. */
  wallet: Wallet
  /** Optional pre-filled draft (used when the user clicks "Back" from preview). */
  initial?: Partial<SendDraft>
  onNext: (draft: SendDraft) => void
}

/** Build the `${chainSlug}:${contractAddress}` token key from a balance row. */
function tokenIdFor(network: NetworkData, token: TokenBalance): string {
  return `${network.chainSlug}:${token.contractAddress.toLowerCase()}`
}

/**
 * Decide whether a token row is selectable in the dropdown.
 *
 * The native token is ALWAYS shown (zero balance acceptable — users might be
 * testing tx flow). Non-native tokens must have a nonzero raw balance.
 */
function isTokenSelectable(token: TokenBalance): boolean {
  if (token.isNative) return true
  return token.amountRaw !== '0'
}

/**
 * Pick a sensible default token for a chain: the first native token, else
 * the first non-zero token. Used to auto-select on first render and on chain
 * change.
 */
function defaultTokenFor(network: NetworkData): TokenBalance | null {
  const native = network.tokens.find((t) => t.isNative)
  if (native) return native
  const nonzero = network.tokens.find((t) => t.amountRaw !== '0')
  return nonzero ?? network.tokens[0] ?? null
}

/**
 * Lightweight decimal validator: matches "123", "0.45", ".5", but rejects
 * trailing dots, multiple dots, scientific notation, signs, and whitespace.
 *
 * Returns the parsed `number` for range checks; the caller still uses the
 * raw string when passing to `parseUnits` downstream.
 */
function parseDecimal(raw: string): { value: number; ok: boolean } {
  const trimmed = raw.trim()
  if (trimmed === '') return { value: 0, ok: false }
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) {
    return { value: 0, ok: false }
  }
  const n = Number(trimmed)
  if (!Number.isFinite(n)) return { value: 0, ok: false }
  return { value: n, ok: true }
}

/**
 * The four-input draft form. Every field validates inline — errors are
 * rendered as small `text-destructive` text directly under the input so the
 * user never has to chase a toast. The "Next: Preview" button is the only
 * exit point and stays disabled until ALL inputs are valid.
 */
export function SendForm({
  wallet,
  initial,
  onNext,
}: SendFormProps): React.ReactElement {
  // Chains with at least one token in the response. Empty chains are useless
  // here (nothing to send) so we filter them out of the dropdown entirely.
  const availableNetworks: NetworkData[] = React.useMemo(() => {
    if (wallet.data === null) return []
    return wallet.data.filter((n) => n.tokens.length > 0)
  }, [wallet.data])

  /**
   * Initialise the chain slug.
   *
   * Priority: caller's `initial.chainSlug` if it still exists in the wallet
   * data, otherwise the first available chain.
   */
  const initialChain = React.useMemo<string>(() => {
    if (initial?.chainSlug) {
      const exists = availableNetworks.some(
        (n) => n.chainSlug === initial.chainSlug,
      )
      if (exists) return initial.chainSlug
    }
    return availableNetworks[0]?.chainSlug ?? ''
  }, [availableNetworks, initial?.chainSlug])

  const [chainSlug, setChainSlug] = React.useState<string>(initialChain)
  const selectedNetwork = React.useMemo<NetworkData | null>(() => {
    if (!chainSlug) return null
    return availableNetworks.find((n) => n.chainSlug === chainSlug) ?? null
  }, [availableNetworks, chainSlug])

  // Tokens visible in the token dropdown: native always, others only if > 0.
  const selectableTokens: TokenBalance[] = React.useMemo(() => {
    if (selectedNetwork === null) return []
    return selectedNetwork.tokens.filter(isTokenSelectable)
  }, [selectedNetwork])

  /**
   * Initialise the token key.
   *
   * Priority: caller's `initial.tokenKey` if it matches a selectable token on
   * the chosen chain, otherwise {@link defaultTokenFor}.
   */
  const initialTokenKey = React.useMemo<string>(() => {
    if (selectedNetwork === null) return ''
    if (initial?.tokenKey) {
      const exists = selectableTokens.some(
        (t) => tokenIdFor(selectedNetwork, t) === initial.tokenKey,
      )
      if (exists) return initial.tokenKey
    }
    const def = defaultTokenFor(selectedNetwork)
    return def ? tokenIdFor(selectedNetwork, def) : ''
  }, [selectedNetwork, selectableTokens, initial?.tokenKey])

  const [tokenKey, setTokenKey] = React.useState<string>(initialTokenKey)

  // When chain changes (post-mount), force-reset the token to that chain's
  // default. Tracked via a ref to avoid clobbering the initial-load state.
  const prevChainRef = React.useRef<string>(chainSlug)
  React.useEffect(() => {
    if (prevChainRef.current === chainSlug) return
    prevChainRef.current = chainSlug
    if (selectedNetwork === null) {
      setTokenKey('')
      return
    }
    const def = defaultTokenFor(selectedNetwork)
    setTokenKey(def ? tokenIdFor(selectedNetwork, def) : '')
  }, [chainSlug, selectedNetwork])

  const selectedToken: TokenBalance | null = React.useMemo(() => {
    if (selectedNetwork === null) return null
    return (
      selectedNetwork.tokens.find(
        (t) => tokenIdFor(selectedNetwork, t) === tokenKey,
      ) ?? null
    )
  }, [selectedNetwork, tokenKey])

  // --- Recipient ---
  const [recipient, setRecipient] = React.useState<string>(
    initial?.recipient ?? '',
  )
  const [recipientTouched, setRecipientTouched] = React.useState<boolean>(false)

  const recipientNormalized = React.useMemo(
    () => normalizeAddress(recipient),
    [recipient],
  )
  const recipientIsValid = recipient.trim() === '' || isValidAddress(recipient.trim())
  const recipientIsSelf =
    recipientNormalized !== null &&
    recipientNormalized.toLowerCase() === wallet.address.toLowerCase()

  // --- Amount ---
  const [amount, setAmount] = React.useState<string>(initial?.amount ?? '')
  const amountParsed = React.useMemo(() => parseDecimal(amount), [amount])
  const tokenBalanceNumber = selectedToken ? Number(selectedToken.amount) : 0
  const amountIsTooMuch =
    amountParsed.ok &&
    Number.isFinite(tokenBalanceNumber) &&
    amountParsed.value > tokenBalanceNumber

  // --- Smart-Max state ---
  //
  // `maxLoading` debounces the Max click while we hit the RPC for a live
  // gas-price quote. `gasReserveNote` is a user-visible string explaining
  // how much native we held back so the user understands why "Max" didn't
  // fill the whole balance. Both are deliberately LOCAL — no store/uiStore
  // plumbing — and clear themselves out as soon as the user changes
  // chain/token or edits the amount manually.
  const [maxLoading, setMaxLoading] = React.useState<boolean>(false)
  const [gasReserveNote, setGasReserveNote] = React.useState<string | null>(
    null,
  )

  // Pinned gas params from the most recent native-Max click. We pass these
  // verbatim into the eventual `sendNative` call so viem doesn't recompute
  // (and potentially exceed) the fee budget the user already paid for via
  // the subtracted reserve. Cleared identically to `gasReserveNote`.
  const [gasOverride, setGasOverride] =
    React.useState<SendGasOverride | null>(null)

  // Clear the note + override whenever the user pivots the chain/token
  // away from the one the reservation was computed against.
  React.useEffect(() => {
    setGasReserveNote(null)
    setGasOverride(null)
  }, [chainSlug, tokenKey])

  const alchemyApiKey = useWalletStore((s) => s.apiKey)

  // ---------------------------------------------------------------------
  // Final validity (drives the Next button)
  // ---------------------------------------------------------------------
  const allValid =
    chainSlug !== '' &&
    selectedToken !== null &&
    recipientNormalized !== null &&
    !recipientIsSelf &&
    amountParsed.ok &&
    amountParsed.value > 0 &&
    !amountIsTooMuch

  const handleNext = (): void => {
    if (!allValid || recipientNormalized === null || selectedToken === null) {
      return
    }
    onNext({
      chainSlug,
      tokenKey,
      recipient: recipientNormalized,
      amount: amount.trim(),
      ...(gasOverride !== null && { gasOverride }),
    })
  }

  /**
   * Set the amount to the full available balance.
   *
   * For ERC-20 tokens this is a straight `setAmount(balance)` — gas is paid
   * in the chain's native, NOT the token, so there's nothing to reserve.
   *
   * For NATIVE tokens we MUST hold back enough wei for the transfer's gas
   * itself, otherwise the resulting transaction reverts with insufficient
   * funds. We call {@link estimateNativeSendGasReserve} for a live quote,
   * subtract it from the balance (in raw wei to avoid float drift), and
   * publish a visible `gasReserveNote` so the user understands why the
   * filled amount is short of their full balance.
   *
   * Failure modes:
   *   - balance ≤ reserve → can't even pay gas: amount='0', error toast,
   *     note cleared (the toast IS the message in that case)
   *   - RPC error → 1% fallback buffer + warning toast + note
   */
  const handleMax = async (): Promise<void> => {
    if (selectedToken === null) return

    // ERC-20: trivial path, preserve existing behaviour. Gas is paid in
    // native (not the ERC-20), so there's nothing to reserve from the
    // amount, and no override to pin.
    if (!selectedToken.isNative) {
      setAmount(selectedToken.amount)
      setGasReserveNote(null)
      setGasOverride(null)
      return
    }

    // Native: live gas-reserve quote.
    const chainMeta = chainBySlug[chainSlug as ChainSlug]
    if (!chainMeta) {
      setAmount(selectedToken.amount)
      setGasReserveNote(null)
      setGasOverride(null)
      return
    }
    const nativeDecimals = chainMeta.nativeDecimals
    const nativeSymbol = chainMeta.nativeSymbol

    // Parse the displayed balance to raw wei ONCE up-front; we use this
    // for both the success path and the fallback path so the math is
    // consistent.
    let balanceWei: bigint
    try {
      balanceWei = parseUnits(selectedToken.amount, nativeDecimals)
    } catch {
      // Pathological balance string — fall back to the simple behaviour.
      setAmount(selectedToken.amount)
      setGasReserveNote(null)
      setGasOverride(null)
      return
    }

    setMaxLoading(true)
    try {
      const reserve = await estimateNativeSendGasReserve({
        slug: chainSlug as ChainSlug,
        alchemyApiKey,
        signerAddress: wallet.address,
      })

      if (balanceWei <= reserve.totalWei) {
        // Even a 21k-gas tx would overdraw — refuse to fill.
        setAmount('0')
        setGasReserveNote(null)
        setGasOverride(null)
        toast.error('Balance too low to cover gas')
        return
      }

      const maxAmountWei = balanceWei - reserve.totalWei
      const reserveHuman = formatUnits(reserve.totalWei, nativeDecimals)
      setAmount(formatUnits(maxAmountWei, nativeDecimals))
      setGasReserveNote(
        `Reserved ${formatTokenAmount(reserveHuman)} ${nativeSymbol} for gas`,
      )
      // Pin the exact gas params we just subtracted — TransactionStatus
      // forwards them to sendNative so viem can't drift up.
      setGasOverride({
        gas: reserve.gas,
        ...(reserve.maxFeePerGas !== undefined && {
          maxFeePerGas: reserve.maxFeePerGas,
        }),
        ...(reserve.maxPriorityFeePerGas !== undefined && {
          maxPriorityFeePerGas: reserve.maxPriorityFeePerGas,
        }),
        ...(reserve.gasPrice !== undefined && { gasPrice: reserve.gasPrice }),
      })
    } catch {
      // RPC blew up — degrade to a fixed 1% buffer. No override pinning
      // here: we don't have authoritative gas numbers in this branch, so
      // we fall back to letting viem estimate fresh at broadcast time.
      const fallbackWei = (balanceWei * 99n) / 100n
      setAmount(formatUnits(fallbackWei, nativeDecimals))
      setGasReserveNote('Reserved 1% buffer for gas')
      setGasOverride(null)
      toast.warning("Couldn't fetch gas price; reserved 1% buffer")
    } finally {
      setMaxLoading(false)
    }
  }

  const selectedChainName =
    selectedNetwork === null ? 'Select chain' : selectedNetwork.chainName
  const selectedTokenLabel =
    selectedToken === null
      ? 'Select token'
      : `${selectedToken.symbol} — ${formatTokenAmount(selectedToken.amount)}`

  return (
    <div className="flex flex-col gap-4">
      {/* --- Chain --- */}
      <div className="space-y-1.5">
        <Label htmlFor="send-chain-trigger">Chain</Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id="send-chain-trigger"
              variant="outline"
              className="w-full justify-between"
              disabled={availableNetworks.length === 0}
              aria-label="Select chain"
            >
              <span>{selectedChainName}</span>
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) max-h-72">
            {availableNetworks.map((n) => {
              const hasUsable = n.tokens.some(isTokenSelectable)
              return (
                <DropdownMenuItem
                  key={n.chainSlug}
                  disabled={!hasUsable}
                  onSelect={() => {
                    setChainSlug(n.chainSlug)
                  }}
                >
                  {n.chainName}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* --- Token --- */}
      <div className="space-y-1.5">
        <Label htmlFor="send-token-trigger">Token</Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id="send-token-trigger"
              variant="outline"
              className="w-full justify-between"
              disabled={selectableTokens.length === 0}
              aria-label="Select token"
            >
              <span className="truncate">{selectedTokenLabel}</span>
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) max-h-72">
            {selectableTokens.map((t) => {
              const id =
                selectedNetwork === null
                  ? `${chainSlug}:${t.contractAddress.toLowerCase()}`
                  : tokenIdFor(selectedNetwork, t)
              return (
                <DropdownMenuItem
                  key={id}
                  onSelect={() => {
                    setTokenKey(id)
                  }}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="truncate">{t.symbol}</span>
                    <span className="tabular-nums text-xs text-muted-foreground">
                      {formatTokenAmount(t.amount)}
                    </span>
                  </div>
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* --- Recipient --- */}
      <div className="space-y-1.5">
        <Label htmlFor="send-recipient">Recipient</Label>
        <Input
          id="send-recipient"
          type="text"
          inputMode="text"
          placeholder="0x…"
          value={recipient}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          className={cn('font-mono')}
          aria-invalid={recipientTouched && (!recipientIsValid || recipientIsSelf)}
          onChange={(e) => {
            setRecipient(e.target.value)
          }}
          onBlur={() => {
            setRecipientTouched(true)
          }}
        />
        {recipientTouched && recipient.trim() !== '' && !recipientIsValid && (
          <p className="text-destructive text-xs mt-1">
            Not a valid EVM address
          </p>
        )}
        {recipientTouched && recipientIsSelf && (
          <p className="text-destructive text-xs mt-1">
            Cannot send to your own wallet
          </p>
        )}
      </div>

      {/* --- Amount --- */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="send-amount">Amount</Label>
          {selectedToken !== null && (
            <button
              type="button"
              onClick={() => {
                void handleMax()
              }}
              disabled={maxLoading}
              className={cn(
                'text-xs text-muted-foreground rounded px-1.5 py-0.5',
                'hover:bg-muted hover:text-foreground transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                'disabled:opacity-50 disabled:cursor-not-allowed',
              )}
              aria-label="Set amount to max balance"
            >
              {maxLoading ? 'Max…' : 'Max'}
            </button>
          )}
        </div>
        <Input
          id="send-amount"
          type="text"
          inputMode="decimal"
          placeholder="0.0"
          value={amount}
          spellCheck={false}
          autoComplete="off"
          className={cn('font-mono tabular-nums')}
          aria-invalid={amount.trim() !== '' && (!amountParsed.ok || amountIsTooMuch)}
          onChange={(e) => {
            setAmount(e.target.value)
            // Manual edit invalidates the previous Max calculation —
            // both the visible note AND the pinned gas params.
            setGasReserveNote(null)
            setGasOverride(null)
          }}
        />
        {gasReserveNote !== null && (
          <p
            className="text-xs text-amber-200 mt-1 flex items-center gap-1"
            role="note"
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{gasReserveNote}</span>
          </p>
        )}
        {amount.trim() !== '' && !amountParsed.ok && (
          <p className="text-destructive text-xs mt-1">
            Not a valid amount
          </p>
        )}
        {amountParsed.ok && amountParsed.value === 0 && amount.trim() !== '' && (
          <p className="text-destructive text-xs mt-1">
            Amount must be greater than zero
          </p>
        )}
        {amountIsTooMuch && (
          <p className="text-destructive text-xs mt-1">
            Amount exceeds your balance ({formatTokenAmount(selectedToken?.amount ?? '0')})
          </p>
        )}
      </div>

      <div className="flex justify-end">
        <Button onClick={handleNext} disabled={!allValid}>
          Next: Preview
        </Button>
      </div>
    </div>
  )
}

export const NATIVE_TOKEN_KEY_SUFFIX = NATIVE_TOKEN_SENTINEL
