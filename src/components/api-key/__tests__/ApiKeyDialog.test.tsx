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

import { toast } from 'sonner'

beforeEach(() => {
  localStorage.clear()
  useWalletStore.setState({ apiKey: '', zeroExApiKey: '', wallets: [] })
  useUiStore.setState({ apiKeyDialogOpen: false })
  vi.clearAllMocks()
})

describe('ApiKeyDialog — auto-open behaviour', () => {
  it('auto-opens when the Alchemy key is empty', () => {
    render(<ApiKeyDialog />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /api keys/i }),
    ).toBeInTheDocument()
  })

  it('stays closed when the Alchemy key is set, even with no 0x key', () => {
    useWalletStore.setState({ apiKey: 'alchemy-saved', zeroExApiKey: '' })
    render(<ApiKeyDialog />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does NOT auto-open when only the 0x key is missing', () => {
    // 0x is optional; missing it must not block the app.
    useWalletStore.setState({ apiKey: 'alchemy-saved', zeroExApiKey: '' })
    render(<ApiKeyDialog />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens via uiStore.apiKeyDialogOpen when the Alchemy key is already set', () => {
    useWalletStore.setState({ apiKey: 'alchemy-saved' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    render(<ApiKeyDialog />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('ApiKeyDialog — fields render', () => {
  it('renders both Alchemy and 0x fields when opened', () => {
    render(<ApiKeyDialog />)
    expect(screen.getByLabelText(/^alchemy api key/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^0x api key/i)).toBeInTheDocument()
  })

  it('marks the 0x field as optional', () => {
    render(<ApiKeyDialog />)
    // Optional badge sits next to the 0x label.
    const optionalBadges = screen.getAllByLabelText(/optional/i)
    expect(optionalBadges.length).toBeGreaterThan(0)
  })

  it('mentions the 0x dashboard in the setup checklist', () => {
    render(<ApiKeyDialog />)
    // The setup-checklist banner names dashboard.0x.org; the field's
    // helper / provider link mentions it too. getAllByText is enough.
    expect(screen.getAllByText(/dashboard\.0x\.org/i).length).toBeGreaterThan(0)
  })
})

describe('ApiKeyDialog — save / disabled / trimming', () => {
  it('Save & Close is disabled while the Alchemy input is empty', () => {
    render(<ApiKeyDialog />)
    const save = screen.getByRole('button', { name: /save & close/i })
    expect(save).toBeDisabled()
  })

  it('Save & Close is enabled when Alchemy is filled, even if 0x is empty', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    const input = screen.getByLabelText(/^alchemy api key/i)
    await user.type(input, 'alchemy-fresh')

    const save = screen.getByRole('button', { name: /save & close/i })
    expect(save).toBeEnabled()
  })

  it('persists trimmed Alchemy + 0x keys and closes the dialog', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    await user.type(
      screen.getByLabelText(/^alchemy api key/i),
      '   alchemy-trim   ',
    )
    await user.type(
      screen.getByLabelText(/^0x api key/i),
      '   zx-trim   ',
    )

    await user.click(screen.getByRole('button', { name: /save & close/i }))

    expect(useWalletStore.getState().apiKey).toBe('alchemy-trim')
    expect(useWalletStore.getState().zeroExApiKey).toBe('zx-trim')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })
})

describe('ApiKeyDialog — save toast variants', () => {
  it('shows "Alchemy key saved (swap disabled …)" when only Alchemy is set', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    await user.type(
      screen.getByLabelText(/^alchemy api key/i),
      'alchemy-only',
    )
    await user.click(screen.getByRole('button', { name: /save & close/i }))

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(/alchemy key saved.*swap disabled/i),
    )
  })

  it('shows "0x key saved — swap enabled" when 0x is added to an existing Alchemy', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({ apiKey: 'alchemy-prev', zeroExApiKey: '' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    render(<ApiKeyDialog />)

    await user.type(
      screen.getByLabelText(/^0x api key/i),
      'zx-new',
    )
    await user.click(screen.getByRole('button', { name: /save & close/i }))

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(/0x key saved.*swap enabled/i),
    )
  })

  it('shows "API keys saved" when both are saved together at the start', async () => {
    const user = userEvent.setup()
    // Start with a 0x key already saved, but mutate it (still hasZeroExBefore).
    useWalletStore.setState({ apiKey: 'alchemy-prev', zeroExApiKey: 'zx-prev' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    render(<ApiKeyDialog />)

    // Submit existing values unchanged — both keys present, neither freshly added.
    await user.click(screen.getByRole('button', { name: /save & close/i }))

    expect(toast.success).toHaveBeenCalledWith('API keys saved')
  })
})

describe('ApiKeyDialog — dismissal guards', () => {
  it('blocks Escape while the Alchemy key is empty', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('allows Escape once the Alchemy key has been saved (even with empty 0x)', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({ apiKey: 'alchemy-saved', zeroExApiKey: '' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    render(<ApiKeyDialog />)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })
})

describe('ApiKeyDialog — show/hide toggles', () => {
  it('toggles the Alchemy input between password and text independently', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    const alchemyInput = screen.getByLabelText(
      /^alchemy api key/i,
    ) as HTMLInputElement
    const zxInput = screen.getByLabelText(/^0x api key/i) as HTMLInputElement
    expect(alchemyInput.type).toBe('password')
    expect(zxInput.type).toBe('password')

    await user.click(
      screen.getByRole('button', { name: /show alchemy api key/i }),
    )
    expect(alchemyInput.type).toBe('text')
    // 0x stays hidden — toggles are independent.
    expect(zxInput.type).toBe('password')
  })

  it('toggles the 0x input independently of Alchemy', async () => {
    const user = userEvent.setup()
    render(<ApiKeyDialog />)

    const alchemyInput = screen.getByLabelText(
      /^alchemy api key/i,
    ) as HTMLInputElement
    const zxInput = screen.getByLabelText(/^0x api key/i) as HTMLInputElement

    await user.click(screen.getByRole('button', { name: /show 0x api key/i }))
    expect(zxInput.type).toBe('text')
    expect(alchemyInput.type).toBe('password')
  })
})

describe('ApiKeyDialog — clear', () => {
  it('shows a Clear affordance for Alchemy only when an Alchemy key is saved', () => {
    const { rerender } = render(<ApiKeyDialog />)
    expect(
      screen.queryByRole('button', { name: /clear alchemy api key/i }),
    ).toBeNull()

    useWalletStore.setState({ apiKey: 'saved-key' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    rerender(<ApiKeyDialog />)

    expect(
      screen.getByRole('button', { name: /clear alchemy api key/i }),
    ).toBeInTheDocument()
  })

  it('shows a Clear affordance for 0x only when a 0x key is saved', () => {
    useWalletStore.setState({ apiKey: 'alchemy', zeroExApiKey: '' })
    useUiStore.setState({ apiKeyDialogOpen: true })
    const { rerender } = render(<ApiKeyDialog />)
    expect(
      screen.queryByRole('button', { name: /clear 0x api key/i }),
    ).toBeNull()

    useWalletStore.setState({ apiKey: 'alchemy', zeroExApiKey: 'zx-saved' })
    rerender(<ApiKeyDialog />)

    expect(
      screen.getByRole('button', { name: /clear 0x api key/i }),
    ).toBeInTheDocument()
  })

  it('clears each key independently', async () => {
    const user = userEvent.setup()
    useWalletStore.setState({
      apiKey: 'alchemy-saved',
      zeroExApiKey: 'zx-saved',
    })
    useUiStore.setState({ apiKeyDialogOpen: true })
    render(<ApiKeyDialog />)

    await user.click(
      screen.getByRole('button', { name: /clear 0x api key/i }),
    )
    expect(useWalletStore.getState().zeroExApiKey).toBe('')
    // Alchemy untouched.
    expect(useWalletStore.getState().apiKey).toBe('alchemy-saved')

    await user.click(
      screen.getByRole('button', { name: /clear alchemy api key/i }),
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
