import * as React from 'react'
import { ChevronDown } from 'lucide-react'

import type {
  Address,
  NetworkData,
  TokenBalance,
  Wallet,
} from '@/types'
import type { ChainSlug } from '@/lib/chains'
import { chainBySlug } from '@/lib/chains'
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

/**
 * Slippage chips offered by the UI, expressed in basis points so the form
 * stores one canonical numeric unit. `null` is the "Custom" sentinel — when
 * picked we surface a numeric input so the user can enter an arbitrary value.
 */
const SLIPPAGE_CHIPS: { label: string; bps: number | null }[] = [
  { label: '0.5%', bps: 50 },
  { label: '1%', bps: 100 },
  { label: '2%', bps: 200 },
  { label: 'Custom', bps: null },
]

/** Warning threshold; anything above this surfaces an amber notice (no block). */
const HIGH_SLIPPAGE_BPS = 300

/**
 * Form draft assembled by {@link SwapForm}. The sell side is always an
 * ERC-20 token; the buy side is implicitly the native asset of the chosen
 * chain (read from `chainBySlug[chainSlug]` downstream).
 */
export interface SwapDraft {
  /** ChainSlug; must satisfy `chainBySlug[chainSlug].supportsSwap === true`. */
  chainSlug: string
  /** ERC-20 contract address — never the native sentinel. */
  sellTokenContract: Address
  sellTokenSymbol: string
  sellTokenDecimals: number
  /** Decimal-string amount (`parseUnits`-ready downstream). */
  sellAmount: string
  /** Slippage in basis points; default 100 (1%). */
  slippageBps: number
}

export interface SwapFormProps {
  /** Sender wallet — `wallet.data` is the sole source of chain/token options. */
  wallet: Wallet
  initial?: Partial<SwapDraft>
  onNext: (draft: SwapDraft) => void
}

/** Lightweight decimal validator (matches "123", "0.45", ".5"). */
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

/** Selectable ERC-20s on a chain: skip the native row AND any zero-balance row. */
function selectableErc20s(network: NetworkData): TokenBalance[] {
  return network.tokens.filter((t) => !t.isNative && t.amountRaw !== '0')
}

/**
 * Step 1 of the swap flow: pick chain, ERC-20 sell-token, amount, slippage.
 *
 * Why the buy token is hard-coded to native: the v2 spec mandates "swap to
 * native token of selected chain". A buy-token selector would only confuse
 * the user, so we render it as a read-only label.
 *
 * Why we still LIST unsupported chains (greyed out): users want to see WHY
 * a chain isn't available — silently hiding gnosis/zora/zksync-era hides
 * the limitation. The tooltip surfaces the reason.
 */
export function SwapForm({
  wallet,
  initial,
  onNext,
}: SwapFormProps): React.ReactElement {
  // Networks that have at least one ERC-20 token. Empty / native-only chains
  // are filtered out — there's nothing to swap.
  const availableNetworks: NetworkData[] = React.useMemo(() => {
    if (wallet.data === null) return []
    return wallet.data.filter((n) => selectableErc20s(n).length > 0)
  }, [wallet.data])

  // Initial chain: caller's hint if still supported, else first
  // swap-supported network with ERC-20s, else first available.
  const initialChain = React.useMemo<string>(() => {
    if (initial?.chainSlug) {
      const exists = availableNetworks.some(
        (n) => n.chainSlug === initial.chainSlug,
      )
      if (exists) return initial.chainSlug
    }
    const firstSupported = availableNetworks.find((n) => {
      const chain = chainBySlug[n.chainSlug as ChainSlug] as
        | (typeof chainBySlug)[ChainSlug]
        | undefined
      return chain?.supportsSwap === true
    })
    return firstSupported?.chainSlug ?? availableNetworks[0]?.chainSlug ?? ''
  }, [availableNetworks, initial?.chainSlug])

  const [chainSlug, setChainSlug] = React.useState<string>(initialChain)
  const selectedNetwork = React.useMemo<NetworkData | null>(() => {
    if (!chainSlug) return null
    return availableNetworks.find((n) => n.chainSlug === chainSlug) ?? null
  }, [availableNetworks, chainSlug])

  const selectedChain =
    selectedNetwork === null
      ? null
      : chainBySlug[selectedNetwork.chainSlug as ChainSlug] ?? null

  const chainSupportsSwap = selectedChain?.supportsSwap === true

  // ERC-20s offered for the chosen chain.
  const sellableTokens: TokenBalance[] = React.useMemo(() => {
    if (selectedNetwork === null) return []
    return selectableErc20s(selectedNetwork)
  }, [selectedNetwork])

  // Initial sell token: caller's hint if still present, else first ERC-20.
  const initialSellContract = React.useMemo<string>(() => {
    if (selectedNetwork === null) return ''
    if (initial?.sellTokenContract) {
      const exists = sellableTokens.some(
        (t) =>
          t.contractAddress.toLowerCase() ===
          initial.sellTokenContract?.toLowerCase(),
      )
      if (exists) return initial.sellTokenContract.toLowerCase()
    }
    return sellableTokens[0]?.contractAddress.toLowerCase() ?? ''
  }, [selectedNetwork, sellableTokens, initial?.sellTokenContract])

  const [sellContract, setSellContract] = React.useState<string>(
    initialSellContract,
  )

  // When chain changes (post-mount), reset to that chain's first ERC-20.
  const prevChainRef = React.useRef<string>(chainSlug)
  React.useEffect(() => {
    if (prevChainRef.current === chainSlug) return
    prevChainRef.current = chainSlug
    if (selectedNetwork === null) {
      setSellContract('')
      return
    }
    setSellContract(selectableErc20s(selectedNetwork)[0]?.contractAddress.toLowerCase() ?? '')
  }, [chainSlug, selectedNetwork])

  const selectedToken: TokenBalance | null = React.useMemo(() => {
    if (selectedNetwork === null || sellContract === '') return null
    return (
      selectedNetwork.tokens.find(
        (t) => t.contractAddress.toLowerCase() === sellContract,
      ) ?? null
    )
  }, [selectedNetwork, sellContract])

  // --- Amount ---
  const [amount, setAmount] = React.useState<string>(
    initial?.sellAmount ?? '',
  )
  const amountParsed = React.useMemo(() => parseDecimal(amount), [amount])
  const tokenBalanceNumber = selectedToken ? Number(selectedToken.amount) : 0
  const amountIsTooMuch =
    amountParsed.ok &&
    Number.isFinite(tokenBalanceNumber) &&
    amountParsed.value > tokenBalanceNumber

  // --- Slippage ---
  const initialSlippage = initial?.slippageBps ?? 100
  const initialChipMatches = SLIPPAGE_CHIPS.some(
    (c) => c.bps === initialSlippage,
  )
  const [chipBps, setChipBps] = React.useState<number | null>(
    initialChipMatches ? initialSlippage : null,
  )
  const [customPct, setCustomPct] = React.useState<string>(
    initialChipMatches ? '' : (initialSlippage / 100).toString(),
  )
  const customParsed = React.useMemo(() => parseDecimal(customPct), [customPct])
  // Custom chip selected → derive bps from input; else use chip bps.
  const slippageBps: number =
    chipBps !== null
      ? chipBps
      : customParsed.ok
        ? Math.round(customParsed.value * 100)
        : 0
  const customIsValid =
    chipBps !== null ||
    (customParsed.ok && customParsed.value > 0 && customParsed.value <= 50)
  const highSlippage = slippageBps > HIGH_SLIPPAGE_BPS

  // ---------------------------------------------------------------------
  // Final validity (drives the Get Quote button)
  // ---------------------------------------------------------------------
  const allValid =
    chainSlug !== '' &&
    chainSupportsSwap &&
    selectedToken !== null &&
    amountParsed.ok &&
    amountParsed.value > 0 &&
    !amountIsTooMuch &&
    customIsValid &&
    slippageBps > 0

  const handleNext = (): void => {
    if (!allValid || selectedToken === null) return
    onNext({
      chainSlug,
      sellTokenContract: selectedToken.contractAddress as Address,
      sellTokenSymbol: selectedToken.symbol,
      sellTokenDecimals: selectedToken.decimals,
      sellAmount: amount.trim(),
      slippageBps,
    })
  }

  const handleMax = (): void => {
    if (selectedToken === null) return
    setAmount(selectedToken.amount)
  }

  const selectedChainLabel =
    selectedNetwork === null ? 'Select chain' : selectedNetwork.chainName
  const selectedTokenLabel =
    selectedToken === null
      ? 'Select token'
      : `${selectedToken.symbol} — ${formatTokenAmount(selectedToken.amount)}`

  return (
    <div className="flex flex-col gap-4">
      {/* --- Chain --- */}
      <div className="space-y-1.5">
        <Label htmlFor="swap-chain-trigger">Chain</Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id="swap-chain-trigger"
              variant="outline"
              className="w-full justify-between"
              disabled={availableNetworks.length === 0}
              aria-label="Select chain"
            >
              <span>{selectedChainLabel}</span>
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) max-h-72">
            {availableNetworks.map((n) => {
              const chain = chainBySlug[n.chainSlug as ChainSlug] as
                | (typeof chainBySlug)[ChainSlug]
                | undefined
              const supports = chain?.supportsSwap === true
              const item = (
                <DropdownMenuItem
                  key={n.chainSlug}
                  disabled={!supports}
                  onSelect={() => {
                    if (!supports) return
                    setChainSlug(n.chainSlug)
                  }}
                >
                  {n.chainName}
                </DropdownMenuItem>
              )
              if (supports) return item
              return (
                <Tooltip key={n.chainSlug}>
                  <TooltipTrigger asChild>
                    <span className="block">{item}</span>
                  </TooltipTrigger>
                  <TooltipContent side="right">
                    0x does not support {chain?.name ?? n.chainName}
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        {!chainSupportsSwap && selectedNetwork !== null && (
          <p className="text-destructive text-xs mt-1">
            0x does not support {selectedChain?.name ?? selectedNetwork.chainName}
          </p>
        )}
      </div>

      {/* --- Sell token --- */}
      <div className="space-y-1.5">
        <Label htmlFor="swap-sell-trigger">Sell</Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id="swap-sell-trigger"
              variant="outline"
              className="w-full justify-between"
              disabled={sellableTokens.length === 0}
              aria-label="Select token"
            >
              <span className="truncate">{selectedTokenLabel}</span>
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) max-h-72">
            {sellableTokens.map((t) => (
              <DropdownMenuItem
                key={t.contractAddress.toLowerCase()}
                onSelect={() => {
                  setSellContract(t.contractAddress.toLowerCase())
                }}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">{t.symbol}</span>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {formatTokenAmount(t.amount)}
                  </span>
                </div>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {sellableTokens.length === 0 && selectedNetwork !== null && (
          <p className="text-muted-foreground text-xs mt-1">
            No ERC-20 tokens with a balance on this chain
          </p>
        )}
      </div>

      {/* --- Buy token (read-only) --- */}
      <div className="space-y-1.5">
        <Label>Receive</Label>
        <div
          className={cn(
            'flex h-8 items-center justify-between rounded-lg border border-border bg-muted/40 px-2.5 text-sm',
          )}
          data-testid="swap-receive-label"
        >
          {selectedChain === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <>
              <span className="font-medium">{selectedChain.nativeSymbol}</span>
              <span className="text-xs text-muted-foreground">
                {selectedChain.nativeName}
              </span>
            </>
          )}
        </div>
      </div>

      {/* --- Amount --- */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="swap-amount">Amount</Label>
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
          id="swap-amount"
          type="text"
          inputMode="decimal"
          placeholder="0.0"
          value={amount}
          spellCheck={false}
          autoComplete="off"
          className={cn('font-mono tabular-nums')}
          aria-invalid={
            amount.trim() !== '' && (!amountParsed.ok || amountIsTooMuch)
          }
          onChange={(e) => {
            setAmount(e.target.value)
          }}
        />
        {amount.trim() !== '' && !amountParsed.ok && (
          <p className="text-destructive text-xs mt-1">Not a valid amount</p>
        )}
        {amountParsed.ok && amountParsed.value === 0 && amount.trim() !== '' && (
          <p className="text-destructive text-xs mt-1">
            Amount must be greater than zero
          </p>
        )}
        {amountIsTooMuch && (
          <p className="text-destructive text-xs mt-1">
            Amount exceeds your balance (
            {formatTokenAmount(selectedToken?.amount ?? '0')})
          </p>
        )}
      </div>

      {/* --- Slippage --- */}
      <div className="space-y-1.5">
        <Label>Slippage tolerance</Label>
        <div className="flex flex-wrap gap-2">
          {SLIPPAGE_CHIPS.map((chip) => {
            const isSelected =
              chip.bps === null ? chipBps === null : chipBps === chip.bps
            return (
              <Button
                key={chip.label}
                type="button"
                variant={isSelected ? 'default' : 'outline'}
                size="sm"
                onClick={() => {
                  setChipBps(chip.bps)
                  if (chip.bps !== null) setCustomPct('')
                }}
                aria-pressed={isSelected}
                aria-label={`Slippage ${chip.label}`}
              >
                {chip.label}
              </Button>
            )
          })}
        </div>
        {chipBps === null && (
          <Input
            id="swap-slippage-custom"
            type="number"
            inputMode="decimal"
            min={0}
            max={50}
            step={0.1}
            placeholder="Slippage %"
            value={customPct}
            aria-label="Custom slippage in percent"
            aria-invalid={!customIsValid && customPct.trim() !== ''}
            className={cn('font-mono tabular-nums')}
            onChange={(e) => {
              setCustomPct(e.target.value)
            }}
          />
        )}
        {highSlippage && (
          <p
            className="text-xs mt-1 text-amber-600 dark:text-amber-400"
            data-testid="slippage-warning"
          >
            High slippage — you may receive significantly less
          </p>
        )}
      </div>

      <div className="flex justify-end">
        <Button onClick={handleNext} disabled={!allValid}>
          Get quote
        </Button>
      </div>
    </div>
  )
}
