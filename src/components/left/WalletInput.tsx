import * as React from 'react'
import { Send } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useWalletStore } from '@/stores/walletStore'

/**
 * Free-form wallet-input pad.
 *
 * Accepts comma/whitespace/newline-separated EVM addresses, validates +
 * dedupes via `walletStore.addWallets`, then surfaces a per-bucket toast
 * summary (added / duplicates / invalid). Submits on click or Cmd/Ctrl+Enter.
 */
export function WalletInput(): React.ReactElement {
  const addWallets = useWalletStore((s) => s.addWallets)
  const [value, setValue] = React.useState<string>('')

  const trimmed = value.trim()
  const canSubmit = trimmed.length > 0

  const handleSubmit = React.useCallback((): void => {
    if (trimmed.length === 0) return
    const { added, skipped, invalid } = addWallets(value)

    if (added > 0) {
      toast.success(
        added === 1 ? 'Added 1 wallet' : `Added ${String(added)} wallets`,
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
    if (added === 0 && skipped === 0 && invalid === 0) {
      // Empty/whitespace-only after parsing — quietly bail without a toast.
      return
    }

    // Only clear when we actually accepted something. If everything was
    // invalid, leave the text so the user can fix typos in place.
    if (added > 0 || skipped > 0) {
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
        placeholder="Paste addresses (one per line, or separated by commas/spaces)..."
        value={value}
        onChange={(e) => {
          setValue(e.target.value)
        }}
        onKeyDown={handleKeyDown}
        className={cn('min-h-[120px] font-mono text-xs leading-relaxed')}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        data-1p-ignore="true"
        data-lpignore="true"
      />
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
