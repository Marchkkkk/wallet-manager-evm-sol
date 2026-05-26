import * as React from 'react'
import { ChevronDown, Layers } from 'lucide-react'
import { toast } from 'sonner'

import type { Address } from '@/types'
import { isValidAddress, normalizeAddress } from '@/lib/address'
import { formatTokenAmount, formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'

import { useBatchableTokens, type BatchableToken } from '@/hooks/useBatchableTokens'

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
 * Draft assembled by {@link BatchSendForm} and handed to the preview step.
 *
 * Why the token identity is just the BatchableToken key:
 *   The hook already resolves (chainSlug, contractAddress) into a stable
 *   compound id. Downstream consumers look up the full {@link BatchableToken}
 *   from the hook's output, so passing the bare key avoids stale embedded
 *   data if the underlying balances refresh mid-flow.
 */
export interface BatchDraft {
  /** EIP-55 checksummed destination address. */
  destination: Address
  /** BatchableToken.key — `${chainSlug}:${contractAddress.toLowerCase()}` */
  tokenKey: string
}

export interface BatchSendFormProps {
  initial?: Partial<BatchDraft>
  onNext: (draft: BatchDraft) => void
}

/**
 * Lightweight address validator that mirrors the SendForm pattern. We accept
 * any case (lowercase, uppercase, mixed) because viem's strict checksum mode
 * rejects all-lowercase pastes, which is the most common clipboard format.
 */
function isAddressLenient(s: string): boolean {
  return isValidAddress(s.trim())
}

/**
 * Step 1 of the batch flow: pick destination, chain, token.
 *
 * Three fields, each with inline validation. The "Next: Preview" button
 * activates only when ALL of:
 *   - destination is a syntactically-valid address
 *   - a chain is selected (auto-pre-filled when ≥1 batchable token exists)
 *   - a token is selected on that chain (auto-pre-filled to the top of the
 *     filtered list)
 *
 * The form does NOT block self-destination — sweeping N→1 where one of the
 * N is also the destination is a legitimate "consolidate to my hardware
 * wallet but it was added as both signer and receiver" pattern. We surface
 * a one-off info toast instead so the user is aware.
 */
export function BatchSendForm({
  initial,
  onNext,
}: BatchSendFormProps): React.ReactElement {
  const allBatchable: BatchableToken[] = useBatchableTokens()

  // Build the unique chain list once per snapshot. Sort by chainName for
  // a predictable UI ordering — frequency-based sort would jump around as
  // balances refresh.
  const chains = React.useMemo<
    Array<{ slug: string; name: string }>
  >(() => {
    const map = new Map<string, string>()
    for (const t of allBatchable) {
      map.set(t.chainSlug, t.chainName)
    }
    return Array.from(map.entries())
      .map(([slug, name]) => ({ slug, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [allBatchable])

  // Initial chain — caller's hint if still present, else the chain of the
  // highest-USD batchable token. The hook sorts tokens by USD descending, so
  // `allBatchable[0]` is the most-valuable group across all wallets — almost
  // always what the user wants to sweep first.
  const initialChainSlug = React.useMemo<string>(() => {
    if (initial?.tokenKey) {
      const found = allBatchable.find((t) => t.key === initial.tokenKey)
      if (found) return found.chainSlug
    }
    return allBatchable[0]?.chainSlug ?? chains[0]?.slug ?? ''
  }, [allBatchable, chains, initial?.tokenKey])

  const [chainSlug, setChainSlug] = React.useState<string>(initialChainSlug)

  // Tokens visible in the token dropdown: only those on the chosen chain.
  const tokensOnChain = React.useMemo<BatchableToken[]>(() => {
    if (chainSlug === '') return []
    return allBatchable.filter((t) => t.chainSlug === chainSlug)
  }, [allBatchable, chainSlug])

  // Initial token — caller's hint if it's still on the chosen chain, else
  // the first option (which is the highest-USD token thanks to the hook's
  // sort).
  const initialTokenKey = React.useMemo<string>(() => {
    if (initial?.tokenKey) {
      const exists = tokensOnChain.some((t) => t.key === initial.tokenKey)
      if (exists) return initial.tokenKey
    }
    return tokensOnChain[0]?.key ?? ''
  }, [tokensOnChain, initial?.tokenKey])

  const [tokenKey, setTokenKey] = React.useState<string>(initialTokenKey)

  // Mirror SendForm's pattern: when the chain pivots (post-mount), reset
  // the token to that chain's default rather than leaving a stale value.
  const prevChainRef = React.useRef<string>(chainSlug)
  React.useEffect(() => {
    if (prevChainRef.current === chainSlug) return
    prevChainRef.current = chainSlug
    const nextDefault = allBatchable.find((t) => t.chainSlug === chainSlug)
    setTokenKey(nextDefault?.key ?? '')
  }, [chainSlug, allBatchable])

  const selectedChainName =
    chainSlug === ''
      ? 'Select chain'
      : (chains.find((c) => c.slug === chainSlug)?.name ?? 'Select chain')

  const selectedToken = React.useMemo<BatchableToken | null>(() => {
    if (tokenKey === '') return null
    return tokensOnChain.find((t) => t.key === tokenKey) ?? null
  }, [tokensOnChain, tokenKey])

  // --- Destination ---
  const [destination, setDestination] = React.useState<string>(
    initial?.destination ?? '',
  )
  const [destinationTouched, setDestinationTouched] =
    React.useState<boolean>(false)
  const destinationNormalized = React.useMemo(
    () => normalizeAddress(destination),
    [destination],
  )
  const destinationIsValid =
    destination.trim() === '' || isAddressLenient(destination)

  const selfDestinationToastFiredRef = React.useRef<string | null>(null)
  const matchesAnyHolder = React.useMemo<boolean>(() => {
    if (destinationNormalized === null || selectedToken === null) return false
    const lower = destinationNormalized.toLowerCase()
    return selectedToken.holders.some(
      (h) => h.walletAddress.toLowerCase() === lower,
    )
  }, [destinationNormalized, selectedToken])

  // Surface a self-destination notice exactly once per unique combination
  // (token × destination) so the user isn't spammed with toasts. The ref
  // doubles as a guard against double-firing under StrictMode mount.
  React.useEffect(() => {
    if (!matchesAnyHolder || destinationNormalized === null) {
      return
    }
    const key = `${selectedToken?.key ?? ''}::${destinationNormalized}`
    if (selfDestinationToastFiredRef.current === key) return
    selfDestinationToastFiredRef.current = key
    toast.info(
      'Destination matches one of the sender wallets — it will receive its own balance plus the others.',
    )
  }, [matchesAnyHolder, destinationNormalized, selectedToken])

  // ---------------------------------------------------------------------
  // Final validity (drives the Next button)
  // ---------------------------------------------------------------------
  const allValid =
    chainSlug !== '' &&
    selectedToken !== null &&
    destinationNormalized !== null

  const handleNext = (): void => {
    if (!allValid || destinationNormalized === null) return
    onNext({ destination: destinationNormalized, tokenKey })
  }

  const handleDestinationBlur = (): void => {
    setDestinationTouched(true)
    // Auto-checksum on blur for visual confirmation that the address
    // parsed correctly. Mirrors normalizeAddress' canonical form.
    if (destinationNormalized !== null && destination !== destinationNormalized) {
      setDestination(destinationNormalized)
    }
  }

  if (allBatchable.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed bg-muted/30 p-6 text-center">
        <Layers className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm font-medium">No batchable tokens</p>
        <p className="text-xs text-muted-foreground max-w-xs">
          Add wallets via private keys, wait for their balances to load, and
          come back. Only signable wallets with non-zero, non-spam tokens
          contribute.
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {/* --- Destination --- */}
      <div className="space-y-1.5">
        <Label htmlFor="batch-destination">Destination address</Label>
        <Input
          id="batch-destination"
          type="text"
          inputMode="text"
          placeholder="0x…"
          value={destination}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          className={cn('font-mono')}
          aria-invalid={destinationTouched && !destinationIsValid}
          onChange={(e) => {
            setDestination(e.target.value)
          }}
          onBlur={handleDestinationBlur}
        />
        {destinationTouched &&
          destination.trim() !== '' &&
          !destinationIsValid && (
            <p className="text-destructive text-xs mt-1">
              Not a valid EVM address
            </p>
          )}
      </div>

      {/* --- Chain --- */}
      <div className="space-y-1.5">
        <Label htmlFor="batch-chain-trigger">Chain</Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id="batch-chain-trigger"
              variant="outline"
              className="w-full justify-between"
              disabled={chains.length === 0}
              aria-label="Select chain"
            >
              <span>{selectedChainName}</span>
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) max-h-72">
            {chains.map((c) => (
              <DropdownMenuItem
                key={c.slug}
                onSelect={() => {
                  setChainSlug(c.slug)
                }}
              >
                {c.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* --- Token --- */}
      <div className="space-y-1.5">
        <Label htmlFor="batch-token-trigger">Token</Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id="batch-token-trigger"
              variant="outline"
              className="w-full justify-between min-h-9 h-auto py-1.5"
              disabled={tokensOnChain.length === 0}
              aria-label="Select token"
            >
              <TokenButtonLabel token={selectedToken} />
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) max-h-72">
            {tokensOnChain.map((t) => (
              <DropdownMenuItem
                key={t.key}
                onSelect={() => {
                  setTokenKey(t.key)
                }}
              >
                <TokenRow token={t} />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex justify-end">
        <Button onClick={handleNext} disabled={!allValid}>
          Next: Preview
        </Button>
      </div>
    </div>
  )
}

/**
 * Right-hand label for the closed token dropdown trigger. Kept thin — the
 * full breakdown lives in the open menu, not the trigger button.
 */
function TokenButtonLabel({
  token,
}: {
  token: BatchableToken | null
}): React.ReactElement {
  if (token === null) {
    return <span>Select token</span>
  }
  return (
    <span className="truncate flex items-center gap-2 min-w-0">
      <TokenLogo logo={token.logo} symbol={token.symbol} />
      <span className="font-medium">{token.symbol}</span>
      <span className="text-xs text-muted-foreground truncate">
        {token.holders.length}{' '}
        {token.holders.length === 1 ? 'wallet' : 'wallets'}
      </span>
    </span>
  )
}

/**
 * One row inside the open token dropdown. Shows logo + symbol + name on the
 * left, holder count and totals on the right.
 *
 * Holder count is the headline number for batch send (it's what the user
 * is choosing about) so it goes in the dropdown row, not the trigger button.
 */
function TokenRow({ token }: { token: BatchableToken }): React.ReactElement {
  return (
    <div className="flex w-full items-center justify-between gap-3 py-1">
      <div className="flex items-center gap-2 min-w-0">
        <TokenLogo logo={token.logo} symbol={token.symbol} />
        <div className="flex flex-col min-w-0">
          <span className="font-medium truncate">{token.symbol}</span>
          <span className="text-xs text-muted-foreground truncate">
            {token.name}
          </span>
        </div>
      </div>
      <div className="flex flex-col items-end text-xs">
        <span data-testid={`batch-token-wallets-${token.key}`}>
          {token.holders.length}{' '}
          {token.holders.length === 1 ? 'wallet' : 'wallets'}
        </span>
        <span className="tabular-nums text-muted-foreground">
          {formatTokenAmount(token.totalAmount)} {token.symbol}
        </span>
        <span className="tabular-nums text-muted-foreground">
          {formatUsd(token.totalUsd)}
        </span>
      </div>
    </div>
  )
}

/**
 * Tiny token-logo component with a graceful fallback to a monogram. We can't
 * trust every CDN URL to actually resolve (Alchemy occasionally returns 404),
 * so we swap to a deterministic letter circle on error rather than letting
 * the broken-image icon flash.
 */
function TokenLogo({
  logo,
  symbol,
}: {
  logo: string | null
  symbol: string
}): React.ReactElement {
  const [errored, setErrored] = React.useState<boolean>(false)
  if (logo === null || errored) {
    return (
      <div className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium uppercase">
        {symbol.slice(0, 2)}
      </div>
    )
  }
  return (
    <img
      src={logo}
      alt=""
      className="h-6 w-6 rounded-full bg-muted"
      onError={() => {
        setErrored(true)
      }}
    />
  )
}
