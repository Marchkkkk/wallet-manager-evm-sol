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
  useWalletStore.setState({ apiKey: '', wallets: [] })
  useUiStore.setState({ apiKeyDialogOpen: false })
})

describe('ApiKeyDialog — auto-open behaviour', () => {
  it('auto-opens when the Alchemy key is empty', () => {
    render(<ApiKeyDialog />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /alchemy api key/i }),
    ).toBeInTheDocument()
  })

  it('stays closed when the Alchemy key is already set', () => {
    useWalletStore.setState({ apiKey: 'alchemy-saved' })
    render(<ApiKeyDialog />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens via uiStore.apiKeyDialogOpen when the key is already set', () => {
    useWalletStore.setState({ apiKey: 'alchemy-saved' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    render(<ApiKeyDialog />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('ApiKeyDialog — save / disabled / trimming', () => {
  it('Save & Close is disabled while the input is empty', () => {
    render(<ApiKeyDialog />)
    const save = screen.getByRole('button', { name: /save & close/i })
    expect(save).toBeDisabled()
  })

  it('Save & Close becomes enabled once the field is filled', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    const input = screen.getByLabelText(/^api key/i)
    await user.type(input, 'alchemy-fresh')

    const save = screen.getByRole('button', { name: /save & close/i })
    expect(save).toBeEnabled()
  })

  it('persists a trimmed key and closes the dialog', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    const input = screen.getByLabelText(/^api key/i)
    await user.type(input, '   alchemy-trim   ')

    await user.click(screen.getByRole('button', { name: /save & close/i }))

    expect(useWalletStore.getState().apiKey).toBe('alchemy-trim')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })
})

describe('ApiKeyDialog — dismissal guards', () => {
  it('blocks Escape while the key is empty', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('allows Escape once the key has been saved', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({ apiKey: 'alchemy-saved' })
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
  it('toggles the input between password and text', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    const input = screen.getByLabelText(/^api key/i) as HTMLInputElement
    expect(input.type).toBe('password')

    const toggle = screen.getByRole('button', { name: /show key/i })
    await user.click(toggle)

    expect(input.type).toBe('text')
  })
})

describe('ApiKeyDialog — clear', () => {
  it('shows a Clear affordance only when a key is saved', () => {
    const { rerender } = render(<ApiKeyDialog />)
    expect(
      screen.queryByRole('button', { name: /clear api key/i }),
    ).toBeNull()

    useWalletStore.setState({ apiKey: 'saved-key' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    rerender(<ApiKeyDialog />)

    expect(
      screen.getByRole('button', { name: /clear api key/i }),
    ).toBeInTheDocument()
  })

  it('clears the saved key when the Clear button is clicked', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({ apiKey: 'saved-key' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    render(<ApiKeyDialog />)

    await user.click(
      screen.getByRole('button', { name: /clear api key/i }),
    )
    expect(useWalletStore.getState().apiKey).toBe('')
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
