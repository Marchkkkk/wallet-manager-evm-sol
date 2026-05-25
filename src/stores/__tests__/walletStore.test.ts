import { beforeEach, describe, expect, it } from 'vitest'
import type { Address } from '@/types'
import { useWalletStore } from '@/stores/walletStore'

// EIP-55 checksummed fixtures (vitalik.eth + a couple of well-known curve addresses).
const VITALIK: Address = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const VITALIK_LC = VITALIK.toLowerCase() as Address
const ADDR_B: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'
const ADDR_C: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const STORAGE_KEY = 'evm-wallet-manager:v1'

beforeEach(() => {
  localStorage.clear()
  useWalletStore.setState({ apiKey: '', wallets: [] })
})

describe('walletStore — initial state', () => {
  it('starts with empty apiKey and no wallets', () => {
    const s = useWalletStore.getState()
    expect(s.apiKey).toBe('')
    expect(s.wallets).toEqual([])
  })
})

describe('walletStore — apiKey lifecycle', () => {
  it('setApiKey / clearApiKey roundtrip', () => {
    useWalletStore.getState().setApiKey('alchemy-key-xyz')
    expect(useWalletStore.getState().apiKey).toBe('alchemy-key-xyz')

    useWalletStore.getState().clearApiKey()
    expect(useWalletStore.getState().apiKey).toBe('')
  })
})

describe('walletStore — addWallets', () => {
  it('adds a single valid checksummed address as a pending wallet', () => {
    const result = useWalletStore.getState().addWallets(VITALIK)
    expect(result).toEqual({ added: 1, skipped: 0, invalid: 0 })

    const wallets = useWalletStore.getState().wallets
    expect(wallets).toHaveLength(1)
    expect(wallets[0]?.address).toBe(VITALIK)
    expect(wallets[0]?.status).toBe('pending')
    expect(wallets[0]?.data).toBeNull()
    expect(wallets[0]?.totalUsd).toBe(0)
    expect(wallets[0]?.retryNonce).toBe(0)
    expect(wallets[0]?.error).toBeUndefined()
  })

  it('handles bulk input: 2 valid, 1 invalid, 1 lowercase-dup-of-first', () => {
    const input = `${VITALIK}, ${ADDR_B}, 0xnot-a-valid-address, ${VITALIK_LC}`
    const result = useWalletStore.getState().addWallets(input)

    expect(result).toEqual({ added: 2, skipped: 1, invalid: 1 })

    const wallets = useWalletStore.getState().wallets
    expect(wallets).toHaveLength(2)
    // first-seen checksummed form wins (input-level dedupe)
    expect(wallets[0]?.address).toBe(VITALIK)
    expect(wallets[1]?.address).toBe(ADDR_B)
  })

  it('dedupes against existing wallets (case-insensitive across calls)', () => {
    useWalletStore.getState().addWallets(VITALIK)
    expect(useWalletStore.getState().wallets).toHaveLength(1)

    const result = useWalletStore.getState().addWallets(VITALIK_LC)
    expect(result).toEqual({ added: 0, skipped: 1, invalid: 0 })
    expect(useWalletStore.getState().wallets).toHaveLength(1)
    expect(useWalletStore.getState().wallets[0]?.address).toBe(VITALIK)
  })
})

describe('walletStore — removeWallet', () => {
  it('removes by case-insensitive address match', () => {
    useWalletStore.getState().addWallets(`${VITALIK}, ${ADDR_B}`)
    expect(useWalletStore.getState().wallets).toHaveLength(2)

    useWalletStore.getState().removeWallet(VITALIK_LC)
    const remaining = useWalletStore.getState().wallets
    expect(remaining).toHaveLength(1)
    expect(remaining[0]?.address).toBe(ADDR_B)
  })
})

describe('walletStore — clearAllWallets', () => {
  it('empties the wallets array but keeps apiKey intact', () => {
    useWalletStore.getState().setApiKey('keep-me')
    useWalletStore.getState().addWallets(`${VITALIK}, ${ADDR_B}, ${ADDR_C}`)
    expect(useWalletStore.getState().wallets).toHaveLength(3)

    useWalletStore.getState().clearAllWallets()
    expect(useWalletStore.getState().wallets).toEqual([])
    expect(useWalletStore.getState().apiKey).toBe('keep-me')
  })
})

describe('walletStore — retryWallet', () => {
  it('resets transient fields and bumps retryNonce', () => {
    useWalletStore.getState().addWallets(VITALIK)
    useWalletStore.getState().updateWallet(VITALIK, {
      status: 'error',
      error: 'rate-limited',
      totalUsd: 0,
      retryNonce: 0,
    })
    const before = useWalletStore.getState().wallets[0]
    expect(before?.status).toBe('error')
    expect(before?.error).toBe('rate-limited')

    useWalletStore.getState().retryWallet(VITALIK_LC)
    const after = useWalletStore.getState().wallets[0]
    expect(after?.status).toBe('pending')
    expect(after?.error).toBeUndefined()
    expect(after?.data).toBeNull()
    expect(after?.totalUsd).toBe(0)
    expect(after?.retryNonce).toBe(1)
  })
})

describe('walletStore — updateWallet', () => {
  it('shallow-merges a patch into the matching wallet (case-insensitive)', () => {
    useWalletStore.getState().addWallets(VITALIK)
    useWalletStore.getState().updateWallet(VITALIK_LC, {
      status: 'success',
      totalUsd: 1234.56,
      label: 'main',
    })

    const w = useWalletStore.getState().wallets[0]
    expect(w?.address).toBe(VITALIK)
    expect(w?.status).toBe('success')
    expect(w?.totalUsd).toBe(1234.56)
    expect(w?.label).toBe('main')
    expect(w?.retryNonce).toBe(0)
  })
})

describe('walletStore — persistence', () => {
  it('writes apiKey and {address,label} into localStorage at version 3', () => {
    useWalletStore.getState().setApiKey('persist-alchemy')
    useWalletStore.getState().addWallets(VITALIK)
    useWalletStore.getState().updateWallet(VITALIK, {
      status: 'success',
      totalUsd: 999,
      retryNonce: 7,
      data: [],
    })

    const raw = localStorage.getItem(STORAGE_KEY)
    expect(raw).not.toBeNull()
    const parsed = JSON.parse(raw ?? '{}') as {
      state: {
        apiKey: string
        wallets: { address: string; label?: string }[]
      }
      version: number
    }
    expect(parsed.version).toBe(3)
    expect(parsed.state.apiKey).toBe('persist-alchemy')
    expect(parsed.state.wallets).toHaveLength(1)
    expect(parsed.state.wallets[0]?.address).toBe(VITALIK)
    // No alchemyApiKey field anymore.
    expect(
      (parsed.state as Record<string, unknown>).alchemyApiKey,
    ).toBeUndefined()
    // Transient fields are not persisted.
    const persistedWallet = parsed.state.wallets[0] as Record<string, unknown>
    expect(persistedWallet.status).toBeUndefined()
    expect(persistedWallet.totalUsd).toBeUndefined()
    expect(persistedWallet.data).toBeUndefined()
    expect(persistedWallet.retryNonce).toBeUndefined()
    expect(persistedWallet.error).toBeUndefined()
  })
})

describe('walletStore — migration v1 → v3', () => {
  it('wipes the old Moralis apiKey, keeps wallets, no alchemyApiKey field', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          // v1 shape: `apiKey` held a Moralis key.
          apiKey: 'old-moralis-key',
          wallets: [{ address: VITALIK }, { address: ADDR_B, label: 'work' }],
        },
        version: 1,
      }),
    )

    await useWalletStore.persist.rehydrate()

    const s = useWalletStore.getState()
    expect(s.apiKey).toBe('') // Moralis key gone
    expect(s.wallets).toHaveLength(2)

    const [w0, w1] = s.wallets
    expect(w0?.address).toBe(VITALIK)
    expect(w0?.label).toBeUndefined()
    expect(w0?.status).toBe('pending')
    expect(w0?.data).toBeNull()
    expect(w0?.totalUsd).toBe(0)
    expect(w0?.retryNonce).toBe(0)
    expect(w0?.error).toBeUndefined()

    expect(w1?.address).toBe(ADDR_B)
    expect(w1?.label).toBe('work')
    expect(w1?.status).toBe('pending')

    // After save, no alchemyApiKey persists.
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = JSON.parse(raw ?? '{}') as {
      state: Record<string, unknown>
      version: number
    }
    expect(parsed.version).toBe(3)
    expect(parsed.state.alchemyApiKey).toBeUndefined()
  })
})

describe('walletStore — migration v2 → v3', () => {
  it('preserves the alchemyApiKey as the new apiKey, drops the moralis one', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          apiKey: 'moralis-discard',
          alchemyApiKey: 'alchemy-keep',
          wallets: [{ address: VITALIK, label: 'main' }],
        },
        version: 2,
      }),
    )

    await useWalletStore.persist.rehydrate()

    const s = useWalletStore.getState()
    expect(s.apiKey).toBe('alchemy-keep')
    expect(s.wallets).toHaveLength(1)
    expect(s.wallets[0]?.address).toBe(VITALIK)
    expect(s.wallets[0]?.label).toBe('main')
    expect(s.wallets[0]?.status).toBe('pending')
  })

  it('v2 without an alchemyApiKey rehydrates with apiKey === ""', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: { apiKey: 'moralis-discard', wallets: [] },
        version: 2,
      }),
    )

    await useWalletStore.persist.rehydrate()
    const s = useWalletStore.getState()
    expect(s.apiKey).toBe('')
    expect(s.wallets).toEqual([])
  })
})
