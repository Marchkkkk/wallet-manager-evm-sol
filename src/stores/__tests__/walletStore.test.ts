import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Address } from '@/types'
import { useWalletStore } from '@/stores/walletStore'
import { clearAll as clearVault, hasKey, vaultSize } from '@/lib/pkVault'

// Hardhat / Anvil account #0 — publicly documented test vector.
const PK_HH0 = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const ADDR_HH0: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const PK_HH1 = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'
const ADDR_HH1: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'

// EIP-55 checksummed fixtures (vitalik.eth + a couple of well-known curve addresses).
const VITALIK: Address = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const VITALIK_LC = VITALIK.toLowerCase() as Address
const ADDR_B: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'
const ADDR_C: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const STORAGE_KEY = 'evm-wallet-manager:v1'

beforeEach(() => {
  localStorage.clear()
  useWalletStore.setState({ apiKey: '', zeroExApiKey: '', wallets: [] })
  clearVault()
})

afterEach(() => {
  clearVault()
})

describe('walletStore — initial state', () => {
  it('starts with empty apiKey, empty zeroExApiKey, and no wallets', () => {
    const s = useWalletStore.getState()
    expect(s.apiKey).toBe('')
    expect(s.zeroExApiKey).toBe('')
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

  it('setApiKey trims surrounding whitespace', () => {
    useWalletStore.getState().setApiKey('   alchemy-trimmed   ')
    expect(useWalletStore.getState().apiKey).toBe('alchemy-trimmed')
  })
})

describe('walletStore — zeroExApiKey lifecycle', () => {
  it('setZeroExApiKey / clearZeroExApiKey roundtrip', () => {
    useWalletStore.getState().setZeroExApiKey('zx-key-abc')
    expect(useWalletStore.getState().zeroExApiKey).toBe('zx-key-abc')

    useWalletStore.getState().clearZeroExApiKey()
    expect(useWalletStore.getState().zeroExApiKey).toBe('')
  })

  it('setZeroExApiKey trims surrounding whitespace', () => {
    useWalletStore.getState().setZeroExApiKey('   zx-trim   ')
    expect(useWalletStore.getState().zeroExApiKey).toBe('zx-trim')
  })

  it('setting / clearing the 0x key does not touch the Alchemy key or wallets', () => {
    useWalletStore.getState().setApiKey('alchemy-untouched')
    useWalletStore.getState().addWallets(VITALIK)

    useWalletStore.getState().setZeroExApiKey('zx-key')
    expect(useWalletStore.getState().apiKey).toBe('alchemy-untouched')
    expect(useWalletStore.getState().wallets).toHaveLength(1)

    useWalletStore.getState().clearZeroExApiKey()
    expect(useWalletStore.getState().apiKey).toBe('alchemy-untouched')
    expect(useWalletStore.getState().wallets).toHaveLength(1)
  })
})

describe('walletStore — addWallets', () => {
  it('adds a single valid checksummed address as a pending wallet', () => {
    const result = useWalletStore.getState().addWallets(VITALIK)
    expect(result).toEqual({ added: 1, skipped: 0, invalid: 0, signable: 0 })

    const wallets = useWalletStore.getState().wallets
    expect(wallets).toHaveLength(1)
    expect(wallets[0]?.address).toBe(VITALIK)
    expect(wallets[0]?.status).toBe('pending')
    expect(wallets[0]?.data).toBeNull()
    expect(wallets[0]?.totalUsd).toBe(0)
    expect(wallets[0]?.retryNonce).toBe(0)
    expect(wallets[0]?.error).toBeUndefined()
    expect(wallets[0]?.canSign).toBe(false)
  })

  it('handles bulk input: 2 valid, 1 invalid, 1 lowercase-dup-of-first', () => {
    const input = `${VITALIK}, ${ADDR_B}, 0xnot-a-valid-address, ${VITALIK_LC}`
    const result = useWalletStore.getState().addWallets(input)

    expect(result).toEqual({ added: 2, skipped: 1, invalid: 1, signable: 0 })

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
    expect(result).toEqual({ added: 0, skipped: 1, invalid: 0, signable: 0 })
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
  it('writes apiKey, zeroExApiKey, and {address,label} into localStorage at v5', () => {
    useWalletStore.getState().setApiKey('persist-alchemy')
    useWalletStore.getState().setZeroExApiKey('persist-zerox')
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
        zeroExApiKey: string
        wallets: { address: string; label?: string }[]
      }
      version: number
    }
    expect(parsed.version).toBe(5)
    expect(parsed.state.apiKey).toBe('persist-alchemy')
    expect(parsed.state.zeroExApiKey).toBe('persist-zerox')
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
    expect(persistedWallet.canSign).toBeUndefined()
  })

  it('bumps the persisted version to 5', () => {
    useWalletStore.getState().addWallets(VITALIK)
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = JSON.parse(raw ?? '{}') as { version: number }
    expect(parsed.version).toBe(5)
  })

  it('persists zeroExApiKey even when no wallets exist', () => {
    useWalletStore.getState().setZeroExApiKey('zx-only')
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = JSON.parse(raw ?? '{}') as {
      state: { zeroExApiKey: string }
    }
    expect(parsed.state.zeroExApiKey).toBe('zx-only')
  })
})

describe('walletStore — migration v1 → v5', () => {
  it('wipes the old Moralis apiKey, keeps wallets, defaults zeroExApiKey to ""', async () => {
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
    expect(s.zeroExApiKey).toBe('')
    expect(s.wallets).toHaveLength(2)

    const [w0, w1] = s.wallets
    expect(w0?.address).toBe(VITALIK)
    expect(w0?.label).toBeUndefined()
    expect(w0?.status).toBe('pending')
    expect(w0?.data).toBeNull()
    expect(w0?.totalUsd).toBe(0)
    expect(w0?.retryNonce).toBe(0)
    expect(w0?.error).toBeUndefined()
    expect(w0?.canSign).toBe(false)

    expect(w1?.address).toBe(ADDR_B)
    expect(w1?.label).toBe('work')
    expect(w1?.status).toBe('pending')
    expect(w1?.canSign).toBe(false)

    // After save, no alchemyApiKey persists; new zeroExApiKey is empty.
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = JSON.parse(raw ?? '{}') as {
      state: Record<string, unknown>
      version: number
    }
    expect(parsed.version).toBe(5)
    expect(parsed.state.alchemyApiKey).toBeUndefined()
    expect(parsed.state.zeroExApiKey).toBe('')
  })
})

describe('walletStore — migration v2 → v5', () => {
  it('preserves the alchemyApiKey as the new apiKey, drops the moralis one, defaults 0x to ""', async () => {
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
    expect(s.zeroExApiKey).toBe('')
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
    expect(s.zeroExApiKey).toBe('')
    expect(s.wallets).toEqual([])
  })
})

describe('walletStore — migration v3 → v5', () => {
  it('preserves wallets and apiKey, adds canSign: false, defaults zeroExApiKey to ""', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          apiKey: 'alchemy-keep',
          wallets: [
            { address: VITALIK, label: 'main' },
            { address: ADDR_B },
          ],
        },
        version: 3,
      }),
    )

    await useWalletStore.persist.rehydrate()

    const s = useWalletStore.getState()
    expect(s.apiKey).toBe('alchemy-keep')
    expect(s.zeroExApiKey).toBe('')
    expect(s.wallets).toHaveLength(2)
    expect(s.wallets[0]?.canSign).toBe(false)
    expect(s.wallets[1]?.canSign).toBe(false)

    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = JSON.parse(raw ?? '{}') as { version: number }
    expect(parsed.version).toBe(5)
  })
})

describe('walletStore — migration v4 → v5', () => {
  it('preserves apiKey and wallets, defaults zeroExApiKey to ""', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          apiKey: 'alchemy-keep-v4',
          wallets: [{ address: VITALIK, label: 'main' }],
        },
        version: 4,
      }),
    )

    await useWalletStore.persist.rehydrate()

    const s = useWalletStore.getState()
    expect(s.apiKey).toBe('alchemy-keep-v4')
    expect(s.zeroExApiKey).toBe('')
    expect(s.wallets).toHaveLength(1)
    expect(s.wallets[0]?.address).toBe(VITALIK)
    expect(s.wallets[0]?.label).toBe('main')
    expect(s.wallets[0]?.canSign).toBe(false)

    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = JSON.parse(raw ?? '{}') as {
      state: { zeroExApiKey: string }
      version: number
    }
    expect(parsed.version).toBe(5)
    expect(parsed.state.zeroExApiKey).toBe('')
  })

  it('does NOT clobber a v5-style payload that already has a zeroExApiKey', async () => {
    // Simulates a v4 payload that was somehow written with the new field
    // (or, more realistically, a v5 payload landing through the migrate fn
    // — version === STORAGE_VERSION skips migrate entirely in zustand, but
    // we still exercise the function to be safe.)
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          apiKey: 'alchemy',
          zeroExApiKey: 'zx-already-set',
          wallets: [],
        },
        version: 4,
      }),
    )

    await useWalletStore.persist.rehydrate()

    const s = useWalletStore.getState()
    expect(s.zeroExApiKey).toBe('zx-already-set')
  })
})

describe('walletStore — private key integration', () => {
  it('adding a PK creates a wallet with canSign:true and stores the key in the vault', () => {
    const result = useWalletStore.getState().addWallets(PK_HH0)
    expect(result).toEqual({ added: 1, skipped: 0, invalid: 0, signable: 1 })

    const wallets = useWalletStore.getState().wallets
    expect(wallets).toHaveLength(1)
    expect(wallets[0]?.address).toBe(ADDR_HH0)
    expect(wallets[0]?.canSign).toBe(true)
    expect(hasKey(ADDR_HH0)).toBe(true)
  })

  it('adding an address yields canSign:false and no vault entry', () => {
    useWalletStore.getState().addWallets(VITALIK)
    const w = useWalletStore.getState().wallets[0]
    expect(w?.canSign).toBe(false)
    expect(hasKey(VITALIK)).toBe(false)
  })

  it('mixing addresses and PKs in one paste yields the correct canSign flags', () => {
    const input = `${VITALIK}\n${PK_HH0}\n${ADDR_B}`
    const result = useWalletStore.getState().addWallets(input)
    expect(result).toEqual({ added: 3, skipped: 0, invalid: 0, signable: 1 })

    const wallets = useWalletStore.getState().wallets
    expect(wallets).toHaveLength(3)
    const byAddress = new Map(wallets.map((w) => [w.address, w]))
    expect(byAddress.get(VITALIK)?.canSign).toBe(false)
    expect(byAddress.get(ADDR_HH0)?.canSign).toBe(true)
    expect(byAddress.get(ADDR_B)?.canSign).toBe(false)
  })

  it('upgrades an existing view-only wallet when a matching PK is added', () => {
    useWalletStore.getState().addWallets(ADDR_HH0)
    expect(useWalletStore.getState().wallets[0]?.canSign).toBe(false)
    expect(hasKey(ADDR_HH0)).toBe(false)

    const result = useWalletStore.getState().addWallets(PK_HH0)
    // It's a cross-store duplicate, but the upgrade happens regardless and
    // is counted as a signable wallet for the toast.
    expect(result).toEqual({ added: 0, skipped: 1, invalid: 0, signable: 1 })

    const wallets = useWalletStore.getState().wallets
    expect(wallets).toHaveLength(1)
    expect(wallets[0]?.address).toBe(ADDR_HH0)
    expect(wallets[0]?.canSign).toBe(true)
    expect(hasKey(ADDR_HH0)).toBe(true)
  })

  it('removeWallet drops the key from the vault', () => {
    useWalletStore.getState().addWallets(PK_HH0)
    expect(hasKey(ADDR_HH0)).toBe(true)

    useWalletStore.getState().removeWallet(ADDR_HH0)
    expect(hasKey(ADDR_HH0)).toBe(false)
    expect(useWalletStore.getState().wallets).toEqual([])
  })

  it('clearAllWallets wipes the vault', () => {
    useWalletStore.getState().addWallets(`${PK_HH0}\n${PK_HH1}`)
    expect(vaultSize()).toBe(2)

    useWalletStore.getState().clearAllWallets()
    expect(vaultSize()).toBe(0)
    expect(hasKey(ADDR_HH0)).toBe(false)
    expect(hasKey(ADDR_HH1)).toBe(false)
  })

  it('rehydrate forces canSign:false even if it was true before', async () => {
    // Plant a v5 persisted payload directly — going via addWallets would
    // immediately trigger persistence again and we want to model a real
    // page-reload from a payload written by a previous session.
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          apiKey: '',
          zeroExApiKey: '',
          wallets: [{ address: ADDR_HH0 }],
        },
        version: 5,
      }),
    )
    // No PK is in the vault — that's the whole point: the in-memory vault
    // didn't survive the simulated reload.
    expect(hasKey(ADDR_HH0)).toBe(false)

    await useWalletStore.persist.rehydrate()

    const wallets = useWalletStore.getState().wallets
    expect(wallets).toHaveLength(1)
    expect(wallets[0]?.address).toBe(ADDR_HH0)
    expect(wallets[0]?.canSign).toBe(false)
  })

  it('does not persist PKs to localStorage', () => {
    useWalletStore.getState().addWallets(PK_HH0)
    const raw = localStorage.getItem(STORAGE_KEY) ?? ''
    expect(raw).not.toContain(PK_HH0)
    // And also no `privateKey` / `canSign` field on the persisted wallet.
    expect(raw).not.toContain('privateKey')
    expect(raw).not.toContain('canSign')
  })
})
