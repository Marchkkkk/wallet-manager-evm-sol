import { beforeEach } from 'vitest'
import { useUiStore } from '@/stores/uiStore'

// Capture the pristine initial state so we can reset between tests.
const INITIAL = useUiStore.getState()

beforeEach(() => {
  useUiStore.setState({
    sortBy: INITIAL.sortBy,
    hideZeroBalances: INITIAL.hideZeroBalances,
    selectedTokenKey: INITIAL.selectedTokenKey,
    disabledChains: new Set<string>(),
    tokenSearch: INITIAL.tokenSearch,
    apiKeyDialogOpen: INITIAL.apiKeyDialogOpen,
  })
})

describe('uiStore defaults', () => {
  it('has the documented default values', () => {
    const s = useUiStore.getState()
    expect(s.sortBy).toBe('usd-desc')
    expect(s.hideZeroBalances).toBe(true)
    expect(s.selectedTokenKey).toBeNull()
    expect(s.disabledChains).toBeInstanceOf(Set)
    expect(s.disabledChains.size).toBe(0)
    expect(s.tokenSearch).toBe('')
    expect(s.apiKeyDialogOpen).toBe(false)
  })
})

describe('uiStore simple setters', () => {
  it('setSortBy updates sortBy', () => {
    useUiStore.getState().setSortBy('token')
    expect(useUiStore.getState().sortBy).toBe('token')
  })

  it('setHideZeroBalances updates the flag', () => {
    useUiStore.getState().setHideZeroBalances(false)
    expect(useUiStore.getState().hideZeroBalances).toBe(false)
  })

  it('selectToken sets the key (and accepts null to clear)', () => {
    useUiStore.getState().selectToken('eth:0xabc')
    expect(useUiStore.getState().selectedTokenKey).toBe('eth:0xabc')
    useUiStore.getState().selectToken(null)
    expect(useUiStore.getState().selectedTokenKey).toBeNull()
  })

  it('setTokenSearch updates the query string', () => {
    useUiStore.getState().setTokenSearch('usdc')
    expect(useUiStore.getState().tokenSearch).toBe('usdc')
  })

  it('setApiKeyDialogOpen toggles the dialog visibility flag', () => {
    expect(useUiStore.getState().apiKeyDialogOpen).toBe(false)
    useUiStore.getState().setApiKeyDialogOpen(true)
    expect(useUiStore.getState().apiKeyDialogOpen).toBe(true)
    useUiStore.getState().setApiKeyDialogOpen(false)
    expect(useUiStore.getState().apiKeyDialogOpen).toBe(false)
  })
})

describe('uiStore chain selection', () => {
  it('toggleChain adds a missing slug', () => {
    const before = useUiStore.getState().disabledChains
    useUiStore.getState().toggleChain('eth')
    const after = useUiStore.getState().disabledChains
    expect(after.has('eth')).toBe(true)
    expect(after).not.toBe(before) // immutability: new Set produced
  })

  it('toggleChain removes a present slug', () => {
    useUiStore.getState().toggleChain('eth')
    useUiStore.getState().toggleChain('eth')
    expect(useUiStore.getState().disabledChains.has('eth')).toBe(false)
  })

  it('toggleChain always returns a fresh Set reference', () => {
    const a = useUiStore.getState().disabledChains
    useUiStore.getState().toggleChain('eth')
    const b = useUiStore.getState().disabledChains
    useUiStore.getState().toggleChain('polygon')
    const c = useUiStore.getState().disabledChains
    expect(a).not.toBe(b)
    expect(b).not.toBe(c)
  })

  it('selectAllChains empties the disabled set (everything enabled)', () => {
    useUiStore.getState().toggleChain('eth')
    useUiStore.getState().toggleChain('polygon')
    expect(useUiStore.getState().disabledChains.size).toBe(2)
    useUiStore.getState().selectAllChains()
    expect(useUiStore.getState().disabledChains.size).toBe(0)
  })

  it('deselectAllChains fills the disabled set with every slug', () => {
    useUiStore.getState().deselectAllChains(['eth', 'polygon', 'bsc'])
    const disabled = useUiStore.getState().disabledChains
    expect(disabled.size).toBe(3)
    expect(disabled.has('eth')).toBe(true)
    expect(disabled.has('polygon')).toBe(true)
    expect(disabled.has('bsc')).toBe(true)
  })

  it('deselectAllChains then selectAllChains restores the empty set', () => {
    useUiStore.getState().deselectAllChains(['eth', 'polygon'])
    useUiStore.getState().selectAllChains()
    expect(useUiStore.getState().disabledChains.size).toBe(0)
  })
})
