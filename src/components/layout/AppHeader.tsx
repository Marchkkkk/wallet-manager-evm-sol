import { Download, Layers, Wallet as WalletIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SettingsTrigger } from '@/components/api-key/ApiKeyDialog'
import { useWalletStore } from '@/stores/walletStore'
import { downloadCsv, toCsv } from '@/lib/exportCsv'

interface AppHeaderProps {
  /** Opens the BatchSendDialog mounted at App level. Hidden when undefined. */
  onOpenBatchSend?: () => void
}

export function AppHeader({ onOpenBatchSend }: AppHeaderProps = {}): React.ReactElement {
  const wallets = useWalletStore((s) => s.wallets)
  const successCount = wallets.filter((w) => w.status === 'success' && w.data !== null).length
  // Batch Send only makes sense when at least one wallet is signable.
  const signableCount = wallets.filter((w) => w.canSign).length

  const handleExport = (): void => {
    if (successCount === 0) {
      toast.info('No completed wallets to export yet')
      return
    }
    const csv = toCsv(wallets)
    const filename = `evm-wallets-${new Date().toISOString().slice(0, 10)}.csv`
    try {
      downloadCsv(filename, csv)
      toast.success(`Exported ${successCount} ${successCount === 1 ? 'wallet' : 'wallets'} to CSV`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed'
      toast.error(msg)
    }
  }

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-background/80 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <WalletIcon className="h-4 w-4" aria-hidden />
        </div>
        <h1 className="text-base font-semibold tracking-tight">EVM Wallet Manager</h1>
        <span className="ml-2 hidden text-xs text-muted-foreground sm:inline">
          Multi-chain portfolio checker
        </span>
      </div>
      <div className="flex items-center gap-1">
        {onOpenBatchSend !== undefined && signableCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onOpenBatchSend}
            aria-label="Open batch send"
            className="gap-1.5"
            data-testid="batch-send-trigger"
          >
            <Layers className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Batch Send</span>
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          onClick={handleExport}
          disabled={successCount === 0}
          aria-label="Export CSV"
          className="gap-1.5"
        >
          <Download className="h-4 w-4" aria-hidden />
          <span className="hidden sm:inline">Export CSV</span>
        </Button>
        <Separator orientation="vertical" className="mx-1 h-5" />
        <SettingsTrigger />
      </div>
    </header>
  )
}
