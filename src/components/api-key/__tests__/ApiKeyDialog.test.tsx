import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { ApiKeyDialog, SettingsTrigger } from '@/components/api-key/ApiKeyDialog'
import { useWalletStore } from '@/stores/walletStore'
import { useUiStore } from '@/stores/uiStore'

// Mock sonner so toasts don't try to mount a portal in jsdom.
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

beforeEach(() => {
  localStorage.clear()
  useWalletStore.setState({ apiKey: '', alchemyApiKey: '', wallets: [] })
  useUiStore.setState({ apiKeyDialogOpen: false })
})

describe('ApiKeyDialog — auto-open behaviour', () => {
  it('auto-opens when the Moralis key is empty', () => {
    render(<ApiKeyDialog />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('API Keys')).toBeInTheDocument()
  })

  it('stays closed when the Moralis key is already set', () => {
    useWalletStore.setState({ apiKey: 'moralis-saved' })
    render(<ApiKeyDialog />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens via uiStore.apiKeyDialogOpen when Moralis is already set', () => {
    useWalletStore.setState({ apiKey: 'moralis-saved' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    render(<ApiKeyDialog />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('ApiKeyDialog — save / disabled / trimming', () => {
  it('Save & Close is disabled while the Moralis input is empty', () => {
    render(<ApiKeyDialog />)
    const save = screen.getByRole('button', { name: /save & close/i })
    expect(save).toBeDisabled()
  })

  it('Save & Close becomes enabled once the Moralis field is filled', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    const moralisInput = screen.getByLabelText(/moralis api key/i)
    await user.type(moralisInput, 'moralis-fresh')

    const save = screen.getByRole('button', { name: /save & close/i })
    expect(save).toBeEnabled()
  })

  it('persists a trimmed Moralis key and closes the dialog', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    const moralisInput = screen.getByLabelText(/moralis api key/i)
    await user.type(moralisInput, '   moralis-trim   ')

    await user.click(screen.getByRole('button', { name: /save & close/i }))

    expect(useWalletStore.getState().apiKey).toBe('moralis-trim')
    expect(useWalletStore.getState().alchemyApiKey).toBe('')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('does NOT call setAlchemyApiKey when the Alchemy field is left blank', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    await user.type(
      screen.getByLabelText(/moralis api key/i),
      'moralis-only',
    )
    await user.click(screen.getByRole('button', { name: /save & close/i }))

    expect(useWalletStore.getState().apiKey).toBe('moralis-only')
    expect(useWalletStore.getState().alchemyApiKey).toBe('')
  })

  it('persists both keys when the Alchemy field is filled', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    await user.type(
      screen.getByLabelText(/moralis api key/i),
      'moralis-here',
    )
    await user.type(
      screen.getByLabelText(/alchemy api key/i),
      'alchemy-here',
    )
    await user.click(screen.getByRole('button', { name: /save & close/i }))

    const s = useWalletStore.getState()
    expect(s.apiKey).toBe('moralis-here')
    expect(s.alchemyApiKey).toBe('alchemy-here')
  })
})

describe('ApiKeyDialog — dismissal guards', () => {
  it('blocks Escape while the Moralis key is empty', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    // dialog must still be on screen
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('allows Escape once the Moralis key has been saved', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({ apiKey: 'moralis-saved' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    render(<ApiKeyDialog />)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })
})

describe('ApiKeyDialog — show/hide toggle', () => {
  it('toggles the Moralis input between password and text', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    const input = screen.getByLabelText(/moralis api key/i) as HTMLInputElement
    expect(input.type).toBe('password')

    // The first show/hide toggle button is for Moralis.
    const toggles = screen.getAllByRole('button', { name: /show key/i })
    await user.click(toggles[0])

    expect(input.type).toBe('text')
  })
})

describe('SettingsTrigger', () => {
  it('flips uiStore.apiKeyDialogOpen to true when clicked', async () => {
    const user = userEvent.setup()
    render(<SettingsTrigger />)
    expect(useUiStore.getState().apiKeyDialogOpen).toBe(false)
    await user.click(
      screen.getByRole('button', { name: /open api key settings/i }),
    )
    expect(useUiStore.getState().apiKeyDialogOpen).toBe(true)
  })
})
