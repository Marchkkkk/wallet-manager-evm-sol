import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'

import { WalletInput } from '@/components/left/WalletInput'
import { useWalletStore } from '@/stores/walletStore'

// Sonner mounts portals + uses next-themes context. Stub the only surface
// our component actually touches.
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}))

const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const ADDR_B = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'

beforeEach(() => {
  localStorage.clear()
  useWalletStore.setState({ apiKey: '', alchemyApiKey: '', wallets: [] })
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('WalletInput — rendering', () => {
  it('renders the textarea and Check button', () => {
    render(<WalletInput />)
    expect(screen.getByLabelText(/wallet addresses/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /check/i }),
    ).toBeInTheDocument()
  })

  it('Check button is disabled when textarea is empty', () => {
    render(<WalletInput />)
    expect(screen.getByRole('button', { name: /check/i })).toBeDisabled()
  })

  it('Check button is disabled when textarea contains only whitespace', async () => {
    const user = userEvent.setup()
    render(<WalletInput />)
    await user.type(screen.getByLabelText(/wallet addresses/i), '   \n\t  ')
    expect(screen.getByRole('button', { name: /check/i })).toBeDisabled()
  })

  it('Check button enables once a non-whitespace character is typed', async () => {
    const user = userEvent.setup()
    render(<WalletInput />)
    await user.type(screen.getByLabelText(/wallet addresses/i), 'x')
    expect(screen.getByRole('button', { name: /check/i })).toBeEnabled()
  })
})

describe('WalletInput — submission', () => {
  it('clicking Check forwards the input to addWallets and clears the textarea', async () => {
    const user = userEvent.setup()
    const addSpy = vi.spyOn(useWalletStore.getState(), 'addWallets')
    render(<WalletInput />)

    const ta = screen.getByLabelText(/wallet addresses/i) as HTMLTextAreaElement
    await user.type(ta, VITALIK)
    await user.click(screen.getByRole('button', { name: /check/i }))

    expect(addSpy).toHaveBeenCalledWith(VITALIK)
    expect(ta.value).toBe('')
    expect(useWalletStore.getState().wallets).toHaveLength(1)
  })

  it('shows an "Added N wallets" toast on success', async () => {
    const user = userEvent.setup()
    render(<WalletInput />)

    await user.type(
      screen.getByLabelText(/wallet addresses/i),
      `${VITALIK} ${ADDR_B}`,
    )
    await user.click(screen.getByRole('button', { name: /check/i }))

    expect(toast.success).toHaveBeenCalledWith('Added 2 wallets')
  })

  it('uses singular copy for "Added 1 wallet"', async () => {
    const user = userEvent.setup()
    render(<WalletInput />)

    await user.type(screen.getByLabelText(/wallet addresses/i), VITALIK)
    await user.click(screen.getByRole('button', { name: /check/i }))

    expect(toast.success).toHaveBeenCalledWith('Added 1 wallet')
  })

  it('warns about invalid addresses', async () => {
    const user = userEvent.setup()
    render(<WalletInput />)

    await user.type(
      screen.getByLabelText(/wallet addresses/i),
      'not-an-address',
    )
    await user.click(screen.getByRole('button', { name: /check/i }))

    expect(toast.warning).toHaveBeenCalledWith('1 invalid address skipped')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('infos about duplicates (cross-store)', async () => {
    const user = userEvent.setup()
    useWalletStore.getState().addWallets(VITALIK)
    render(<WalletInput />)

    await user.type(screen.getByLabelText(/wallet addresses/i), VITALIK)
    await user.click(screen.getByRole('button', { name: /check/i }))

    expect(toast.info).toHaveBeenCalledWith('1 duplicate skipped')
  })

  it('does NOT clear the textarea when every address was invalid', async () => {
    const user = userEvent.setup()
    render(<WalletInput />)

    const ta = screen.getByLabelText(/wallet addresses/i) as HTMLTextAreaElement
    await user.type(ta, 'garbage')
    await user.click(screen.getByRole('button', { name: /check/i }))

    expect(ta.value).toBe('garbage')
  })
})

describe('WalletInput — keyboard shortcut', () => {
  it('Ctrl+Enter submits', async () => {
    const user = userEvent.setup()
    const addSpy = vi.spyOn(useWalletStore.getState(), 'addWallets')
    render(<WalletInput />)

    const ta = screen.getByLabelText(/wallet addresses/i) as HTMLTextAreaElement
    await user.click(ta)
    await user.type(ta, VITALIK)
    await user.keyboard('{Control>}{Enter}{/Control}')

    expect(addSpy).toHaveBeenCalledWith(VITALIK)
    expect(ta.value).toBe('')
  })

  it('Cmd+Enter (meta) submits', async () => {
    const user = userEvent.setup()
    const addSpy = vi.spyOn(useWalletStore.getState(), 'addWallets')
    render(<WalletInput />)

    const ta = screen.getByLabelText(/wallet addresses/i) as HTMLTextAreaElement
    await user.click(ta)
    await user.type(ta, VITALIK)
    await user.keyboard('{Meta>}{Enter}{/Meta}')

    expect(addSpy).toHaveBeenCalledWith(VITALIK)
  })

  it('plain Enter does not submit', async () => {
    const user = userEvent.setup()
    const addSpy = vi.spyOn(useWalletStore.getState(), 'addWallets')
    render(<WalletInput />)

    const ta = screen.getByLabelText(/wallet addresses/i)
    await user.click(ta)
    await user.type(ta, VITALIK)
    await user.keyboard('{Enter}')

    expect(addSpy).not.toHaveBeenCalled()
  })
})
