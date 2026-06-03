import * as React from 'react'
import { Lock, Send } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useWalletStore } from '@/stores/walletStore'

/**
 * Free-form wallet-input pad.
 *
 * Accepts comma/whitespace/newline-separated EVM addresses AND/OR private
 * keys (auto-detected by length). PKs are derived to addresses, stored in
 * the in-memory `pkVault`, and the resulting wallet is flagged
 * `canSign: true`. Validation + dedupe happens in `walletStore.addWallets`;
 * we surface a per-bucket toast summary including signable count.
 *
 * Submits on click or Cmd/Ctrl+Enter.
 */
export function WalletInput(): React.ReactElement {
  const addWallets = useWalletStore((s) => s.addWallets)
  const [value, setValue] = React.useState<string>('')

  const trimmed = value.trim()
  const canSubmit = trimmed.length > 0

  const handleSubmit = React.useCallback((): void => {
    if (trimmed.length === 0) return
    const { added, skipped, invalid, signable } = addWallets(value)

    if (added > 0) {
      // Build a breakdown that calls out signable wallets when any exist.
      let message: string
      if (added === 1) {
        message = signable === 1 ? 'Added 1 wallet (signable)' : 'Added 1 wallet'
      } else if (signable > 0) {
        const viewOnly = added - signable
        message = `Added ${String(added)} wallets (${String(viewOnly)} view-only, ${String(signable)} signable)`
      } else {
        message = `Added ${String(added)} wallets`
      }
      toast.success(message)
    } else if (signable > 0) {
      // Pure upgrade — no new wallets, but at least one became signable.
      toast.success(
        signable === 1
          ? '1 wallet upgraded to signable'
          : `${String(signable)} wallets upgraded to signable`,
      )
    }

    if (skipped > 0) {
      toast.info(
        skipped === 1
          ? '1 duplicate skipped'
          : `${String(skipped)} duplicates skipped`,
      )
    }
    if (invalid > 0) {
      toast.warning(
        invalid === 1
          ? '1 invalid address skipped'
          : `${String(invalid)} invalid addresses skipped`,
      )
    }
    if (added === 0 && skipped === 0 && invalid === 0 && signable === 0) {
      // Empty/whitespace-only after parsing — quietly bail without a toast.
      return
    }

    // Only clear when we actually accepted something. If everything was
    // invalid, leave the text so the user can fix typos in place.
    if (added > 0 || skipped > 0 || signable > 0) {
      setValue('')
    }
  }, [addWallets, trimmed.length, value])

  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    // Cmd+Enter (mac) / Ctrl+Enter (everywhere else) submits.
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      handleSubmit()
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        aria-label="Wallet addresses"
        placeholder={`Paste any combination, one per line:\n• Address  (0x… 40 hex)\n• Private key  (0x… 64 hex)\n• Seed phrase  (12 / 15 / 18 / 21 / 24 BIP-39 words)`}
        value={value}
        onChange={(e) => {
          setValue(e.target.value)
        }}
        onKeyDown={handleKeyDown}
        // Height is bounded so a large paste (hundreds of addresses)
        // cannot push the Check button below the viewport:
        //   - `field-sizing-fixed` overrides the base Textarea's
        //     `field-sizing-content`, which otherwise auto-grows the
        //     element to fit ALL content (no upper bound). With `fixed`
        //     the height is governed by CSS only.
        //   - `max-h-[200px]` caps growth at ~9 visible rows of mono text.
        //   - `resize-none` prevents the user from dragging the grab handle
        //     and re-introducing the overflow.
        //   - `overflow-y-auto` makes long pastes scroll inside the box.
        className={cn(
          'field-sizing-fixed min-h-[120px] max-h-[200px] resize-none overflow-y-auto font-mono text-xs leading-relaxed',
        )}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        data-1p-ignore="true"
        data-lpignore="true"
      />
      <p
        className="flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground"
        role="note"
      >
        <Lock
          aria-hidden="true"
          className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground"
        />
        <span>
          Private keys and seed phrases stay in memory only — never written to
          disk and never sent over the network except to sign transactions.
          They are wiped when you close this tab. Seed phrases derive
          account 0 (the standard MetaMask first address).
        </span>
      </p>
      <Button
        type="button"
        onClick={handleSubmit}
        disabled={!canSubmit}
        className="self-end"
      >
        <Send aria-hidden="true" />
        Check
      </Button>
    </div>
  )
}
