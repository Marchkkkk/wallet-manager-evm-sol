# EVM Multi-Wallet Checker — OpenCode Prompt

Build a multi-EVM wallet checker application with the following stack:

- React + TypeScript + Vite
- Zustand for state management
- React Query (@tanstack/react-query) for data fetching
- Moralis SDK for blockchain data
- Tailwind CSS + shadcn/ui for UI components
- viem for address validation

-----

## App Layout (3 columns)

### Left Panel — Wallet Input

- Textarea to paste multiple wallet addresses at once (comma, space, or newline separated)
- “Check” button to start scanning
- List of added wallets with status indicators:
  - Yellow highlight = not yet checked
  - Green = checked
- Do NOT re-check already checked wallets when new ones are added

### Center Panel — Wallet Cards

- Each wallet = one card
- Card header: shortened address + copy button + total USD value for that wallet
- Inside card: grouped by network (only networks with non-zero balances, enabled by default)
- Inside each network: list of tokens with amount + USD value
- Sorting options: by USD value (asc/desc), by network name, by token name
- Filter: toggle to show/hide zero balances (default: hidden)
- When a token is selected in the right panel → filter center panel to show only wallets that have that token

### Right Panel — Summary

- Total USD value across ALL wallets (big number at top)
- Aggregated token list across all wallets and networks:
  - Token name + icon
  - Which networks it appears on
  - Total amount + total USD value
- Clicking a token filters the center panel
- Tokens sorted by USD value descending
- Clear filter button when a token is selected
- Token search input to filter the summary list

-----

## Data & Logic

### Moralis Integration

- User inputs their Moralis API key once in the UI (stored in Zustand, persisted to localStorage)
- Fetch ALL available EVM networks that Moralis supports
- For each wallet, fetch:
  - Native token balances (by network)
  - ERC-20 token balances with USD prices (by network)
- Use parallel requests (Promise.all) per wallet, per network
- Only fetch data for unchecked wallets

### State shape (Zustand)

```ts
interface Wallet {
  address: string
  status: 'pending' | 'loading' | 'done' | 'error'
  data: NetworkData[] | null
  totalUsd: number
}

interface NetworkData {
  chainId: string
  chainName: string
  nativeBalance: TokenBalance
  tokens: TokenBalance[]
  totalUsd: number
}

interface TokenBalance {
  symbol: string
  name: string
  amount: string
  usdValue: number
  logo?: string
  contractAddress?: string
}
```

### React Query

- One query per wallet (enabled only when status === ‘pending’)
- On success: mark wallet as ‘done’, store data
- On error: mark wallet as ‘error’, show retry button

-----

## Supported Moralis EVM chains

Use all chains available via the Moralis `EvmChain` enum, including:
Ethereum, BSC, Polygon, Arbitrum, Optimism, Base, Avalanche, Fantom, Cronos, Palm, Ronin, Gnosis, Chiliz, Moonbeam, Moonriver, and any others available in the SDK.

-----

## UI/UX Details

- Dark theme
- Wallet address displayed shortened (0x1234…5678) with full address on hover (tooltip)
- Loading skeleton per wallet card while fetching
- Error state per wallet with retry button
- Smooth transitions when filter is applied
- Network filter chips at top of center panel with “Select All / Deselect All” toggle
- Export button (CSV) — exports all wallet data: address, network, token, amount, USD value