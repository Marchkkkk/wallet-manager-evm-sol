import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/components/theme-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import { ApiKeyDialog } from '@/components/api-key/ApiKeyDialog'
import { AppHeader } from '@/components/layout/AppHeader'
import { ThreeColumnLayout } from '@/components/layout/ThreeColumnLayout'
import { LeftPanel } from '@/components/left/LeftPanel'
import { CenterPanel } from '@/components/center/CenterPanel'
import { RightPanel } from '@/components/right/RightPanel'
import { BatchSendDialog } from '@/components/batch/BatchSendDialog'
import { useWalletBalances } from '@/hooks/useWalletBalances'
import { installUnloadCleanup } from '@/lib/pkVault'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Per-wallet queries override these; defaults here are conservative.
      staleTime: Infinity,
      gcTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnMount: false,
      refetchOnReconnect: false,
    },
  },
})

/**
 * Inner shell — runs INSIDE all providers so it can use hooks.
 * The wallet-balance bridge is mounted exactly once here.
 */
function AppShell(): React.ReactElement {
  // Mounts the useQueries → walletStore bridge. MUST be called exactly once.
  useWalletBalances()

  // Wipe the in-memory pkVault on tab close. Idempotent: safe across re-mounts.
  React.useEffect(() => {
    installUnloadCleanup()
  }, [])

  // Batch Send dialog state lives here (App level) — the dialog spans many
  // wallets so it doesn't belong on any single WalletCard. AppHeader holds
  // the trigger button; this owns the open/close state.
  const [batchOpen, setBatchOpen] = React.useState<boolean>(false)

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <AppHeader
        onOpenBatchSend={() => {
          setBatchOpen(true)
        }}
      />
      <div className="flex-1 min-h-0">
        <ThreeColumnLayout
          left={<LeftPanel />}
          center={<CenterPanel />}
          right={<RightPanel />}
        />
      </div>
      <ApiKeyDialog />
      <BatchSendDialog open={batchOpen} onOpenChange={setBatchOpen} />
      <Toaster position="bottom-right" richColors closeButton />
    </div>
  )
}

function App(): React.ReactElement {
  return (
    <ThemeProvider defaultTheme="dark" storageKey="evm-wm-theme">
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={200}>
          <AppShell />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}

export default App
