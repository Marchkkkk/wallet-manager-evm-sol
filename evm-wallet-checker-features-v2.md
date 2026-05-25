# EVM Wallet Checker — Features v2

-----

## UI Bug Fix — Left Panel

- Left panel is fully scrollable
- “Check” button is sticky at the bottom of the left panel, always visible regardless of how many wallets are in the list

-----

## Input — Address or Private Key

- Single input field accepts both a wallet address and a private key
- Auto-detection:
  - `0x` + 40 characters → address (view-only: balances)
  - `0x` + 64 characters → private key (view + send + swap)
- After entering a private key — derived address is immediately displayed for confirmation
- Field type is `password` (characters hidden)
- Private key is stored in memory only (not in localStorage, not in files, never sent outside the app)
- Memory is cleared when the session is closed

-----

## Send to Wallet

- Select sender wallet (only wallets added with a private key)
- Enter recipient address
- Select token and amount
- Proceed to preview before sending

-----

## Transaction Emulation (like MetaMask)

- Preview before sending:
  - Sender and recipient address
  - Token and amount
  - Gas fee in native token and USD
  - Estimated confirmation time
- Simulate transaction before sending — shows whether it will succeed or fail
- Confirm or cancel after reviewing the preview

-----

## Swap to Native Token

- Select network
- Select token to swap from
- Receive native token of that network
- Preview before swapping:
  - Exchange rate
  - Gas fee in USD
  - Expected output amount