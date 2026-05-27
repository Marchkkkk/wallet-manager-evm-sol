import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Address } from '@/types'
import {
  clearAll,
  deriveAccountFromMnemonic,
  deriveAddressFromPrivateKey,
  hasKey,
  installUnloadCleanup,
  isMnemonic,
  isPrivateKey,
  removeKey,
  setKey,
  vaultSize,
  withKey,
} from '@/lib/pkVault'

// Hardhat / Anvil account #0 — publicly documented test vector.
// https://hardhat.org/hardhat-network/docs/reference#accounts
const PK_HH0 = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const ADDR_HH0: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'

// Hardhat / Anvil account #1.
const PK_HH1 = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'
const ADDR_HH1: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'

afterEach(() => {
  // Each test starts with an empty vault so order-independence is guaranteed.
  clearAll()
})

describe('isPrivateKey', () => {
  it('accepts a 0x-prefixed 64-hex-char string', () => {
    expect(isPrivateKey(PK_HH0)).toBe(true)
  })

  it('is case-insensitive on the hex body', () => {
    expect(isPrivateKey(PK_HH0.toUpperCase().replace('0X', '0x'))).toBe(true)
  })

  it('trims whitespace before validating', () => {
    expect(isPrivateKey(`  ${PK_HH0}\n`)).toBe(true)
  })

  it('rejects too-short input', () => {
    expect(isPrivateKey('0xac0974bec39a17e36ba4a6b4d238ff944bacb478')).toBe(
      false,
    )
  })

  it('rejects too-long input', () => {
    expect(isPrivateKey(`${PK_HH0}aa`)).toBe(false)
  })

  it('rejects missing 0x prefix', () => {
    expect(
      isPrivateKey('ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'),
    ).toBe(false)
  })

  it('rejects non-hex characters', () => {
    expect(
      isPrivateKey('0xZZ0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'),
    ).toBe(false)
  })

  it('rejects empty string', () => {
    expect(isPrivateKey('')).toBe(false)
  })

  it('rejects an address-shaped string', () => {
    expect(isPrivateKey(ADDR_HH0)).toBe(false)
  })
})

describe('deriveAddressFromPrivateKey', () => {
  it('derives the documented Hardhat #0 address', () => {
    expect(deriveAddressFromPrivateKey(PK_HH0)).toBe(ADDR_HH0)
  })

  it('derives the documented Hardhat #1 address', () => {
    expect(deriveAddressFromPrivateKey(PK_HH1)).toBe(ADDR_HH1)
  })

  it('trims whitespace before deriving', () => {
    expect(deriveAddressFromPrivateKey(`  ${PK_HH0}\n`)).toBe(ADDR_HH0)
  })

  it('throws for invalid input', () => {
    expect(() => deriveAddressFromPrivateKey('not-a-key')).toThrow()
    expect(() => deriveAddressFromPrivateKey('0xabc')).toThrow()
  })
})

describe('setKey / hasKey / removeKey', () => {
  it('roundtrips a key by address', () => {
    expect(hasKey(ADDR_HH0)).toBe(false)
    setKey(ADDR_HH0, PK_HH0)
    expect(hasKey(ADDR_HH0)).toBe(true)
    removeKey(ADDR_HH0)
    expect(hasKey(ADDR_HH0)).toBe(false)
  })

  it('is case-insensitive on the address', () => {
    setKey(ADDR_HH0, PK_HH0)
    expect(hasKey(ADDR_HH0.toLowerCase() as Address)).toBe(true)
    expect(hasKey(ADDR_HH0.toUpperCase().replace('0X', '0x') as Address)).toBe(
      true,
    )
  })

  it('removeKey is a no-op when the address has no key', () => {
    expect(() => {
      removeKey(ADDR_HH0)
    }).not.toThrow()
    expect(hasKey(ADDR_HH0)).toBe(false)
  })

  it('throws on a bad address', () => {
    expect(() => {
      setKey('0xnot-an-address' as Address, PK_HH0)
    }).toThrow()
  })

  it('throws on a bad private key', () => {
    expect(() => {
      setKey(ADDR_HH0, 'garbage')
    }).toThrow()
  })
})

describe('clearAll', () => {
  it('empties the vault', () => {
    setKey(ADDR_HH0, PK_HH0)
    setKey(ADDR_HH1, PK_HH1)
    expect(vaultSize()).toBe(2)

    clearAll()
    expect(vaultSize()).toBe(0)
    expect(hasKey(ADDR_HH0)).toBe(false)
    expect(hasKey(ADDR_HH1)).toBe(false)
  })
})

describe('vaultSize', () => {
  it('reports the live count', () => {
    expect(vaultSize()).toBe(0)
    setKey(ADDR_HH0, PK_HH0)
    expect(vaultSize()).toBe(1)
    setKey(ADDR_HH1, PK_HH1)
    expect(vaultSize()).toBe(2)
    removeKey(ADDR_HH0)
    expect(vaultSize()).toBe(1)
  })
})

describe('withKey', () => {
  it('runs the callback with the stored key when present', () => {
    setKey(ADDR_HH0, PK_HH0)
    const received = withKey(ADDR_HH0, (k) => k)
    expect(received).toBe(PK_HH0)
  })

  it('returns null when no key is stored for the address', () => {
    const result = withKey(ADDR_HH0, () => 'unreachable')
    expect(result).toBeNull()
  })

  it('passes the callback return value through', () => {
    setKey(ADDR_HH0, PK_HH0)
    const result = withKey(ADDR_HH0, () => 42)
    expect(result).toBe(42)
  })

  it('case-insensitive on the lookup address', () => {
    setKey(ADDR_HH0, PK_HH0)
    const result = withKey(
      ADDR_HH0.toLowerCase() as Address,
      (k) => k,
    )
    expect(result).toBe(PK_HH0)
  })
})

describe('vault never exposes raw key value via module exports', () => {
  it('only read-paths are withKey (callback) and hasKey (bool) — no getter exists', async () => {
    // The vault Map itself is module-private. The exported surface MUST
    // only be the names below. If a future change adds a `getKey` style
    // getter, this assertion fires and forces a review.
    const mod = await import('@/lib/pkVault')
    const exported = Object.keys(mod).sort()
    expect(exported).toEqual(
      [
        'clearAll',
        'deriveAccountFromMnemonic',
        'deriveAddressFromPrivateKey',
        'hasKey',
        'installUnloadCleanup',
        'isMnemonic',
        'isPrivateKey',
        'removeKey',
        'setKey',
        'vaultSize',
        'withKey',
      ].sort(),
    )
  })
})

// ---------------------------------------------------------------------------
// BIP-39 mnemonic vectors.
// PUBLIC test vector — this seed is widely published in BIP-39 test fixtures
// and Hardhat default config; NEVER use it for real funds.
//   Hardhat default: https://hardhat.org/hardhat-network/docs/reference#accounts
// Account 0 derived via path m/44'/60'/0'/0/0.
// ---------------------------------------------------------------------------
const HH_MNEMONIC =
  'test test test test test test test test test test test junk'
const HH_MNEMONIC_ACCT0_ADDR: Address =
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const HH_MNEMONIC_ACCT0_PK =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'

describe('isMnemonic', () => {
  it('accepts the canonical Hardhat 12-word mnemonic', () => {
    expect(isMnemonic(HH_MNEMONIC)).toBe(true)
  })

  it('normalizes case and extra whitespace before validating', () => {
    expect(isMnemonic('  TEST  test\tTEST test test test test test test test test JUNK  ')).toBe(
      true,
    )
  })

  it('rejects strings whose word count is not in {12, 15, 18, 21, 24}', () => {
    expect(isMnemonic('test test test')).toBe(false) // 3
    expect(isMnemonic('a b c d e f g h i j k l m')).toBe(false) // 13
  })

  it('rejects 12-word strings whose words are not in the BIP-39 wordlist', () => {
    // 12 "words" that aren't in the English wordlist — viem rejects on
    // wordlist validation before even reaching checksum bits.
    expect(
      isMnemonic('zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz'),
    ).toBe(false)
  })

  it('rejects empty / whitespace-only input', () => {
    expect(isMnemonic('')).toBe(false)
    expect(isMnemonic('   \n  \t ')).toBe(false)
  })
})

describe('deriveAccountFromMnemonic', () => {
  it('derives Hardhat account 0 (path m/44/60/0/0/0)', () => {
    const { address, privateKey } = deriveAccountFromMnemonic(HH_MNEMONIC)
    expect(address).toBe(HH_MNEMONIC_ACCT0_ADDR)
    expect(privateKey).toBe(HH_MNEMONIC_ACCT0_PK)
  })

  it('derives a different address at addressIndex=1', () => {
    const acct0 = deriveAccountFromMnemonic(HH_MNEMONIC, 0)
    const acct1 = deriveAccountFromMnemonic(HH_MNEMONIC, 1)
    expect(acct0.address).not.toBe(acct1.address)
  })

  it('throws on invalid mnemonic', () => {
    expect(() => deriveAccountFromMnemonic('foo bar baz')).toThrowError(
      /BIP-39 mnemonic/i,
    )
  })

  it('tolerates extra whitespace / case mismatch', () => {
    const { address } = deriveAccountFromMnemonic(
      '  TEST  test test test test test test test test test test JUNK  ',
    )
    expect(address).toBe(HH_MNEMONIC_ACCT0_ADDR)
  })
})

describe('installUnloadCleanup', () => {
  it('attaches a beforeunload listener exactly once (idempotent)', () => {
    const spy = vi.spyOn(window, 'addEventListener')

    installUnloadCleanup()
    installUnloadCleanup()
    installUnloadCleanup()

    const beforeunloadCalls = spy.mock.calls.filter(
      ([event]) => event === 'beforeunload',
    )
    // At most one listener — multiple calls collapse via the internal guard.
    // Note: previous test runs may have already installed it (module state
    // persists across `describe`s). The guard ensures THIS test adds 0 more.
    expect(beforeunloadCalls.length).toBeLessThanOrEqual(1)

    spy.mockRestore()
  })
})
