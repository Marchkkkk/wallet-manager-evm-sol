import * as React from 'react'
import { ChevronDown } from 'lucide-react'

import type { NetworkData, TokenBalance, Wallet } from '@/types'
import { NATIVE_TOKEN_SENTINEL } from '@/lib/chains'
import { isValidAddress, normalizeAddress } from '@/lib/address'
import { formatTokenAmount } from '@/lib/format'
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
export interface SendDraft {
  chainSlug: string
  tokenKey: string
  recipient: string
  amount: string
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
    })
  }

  const handleMax = (): void => {
    if (selectedToken === null) return
    setAmount(selectedToken.amount)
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
              onClick={handleMax}
              className={cn(
                'text-xs text-muted-foreground rounded px-1.5 py-0.5',
                'hover:bg-muted hover:text-foreground transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )}
              aria-label="Set amount to max balance"
            >
              Max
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
          }}
        />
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
