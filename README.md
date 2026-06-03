# Wallet Manager — EVM + Solana

A self-hosted, browser-based multi-wallet manager for **11 EVM mainnets + Solana**. Paste any number of addresses or private keys, see aggregated balances and USD totals across every chain, and — for wallets imported with a private key or BIP-39 mnemonic — send native tokens, send ERC-20s, swap via 0x v2, or fan out a single send across many wallets in one click.

No backend. No telemetry. No account. You bring your own [Alchemy](https://www.alchemy.com/) and (optional) [0x](https://0x.org/) API keys. Private keys never leave your browser tab.

> **Read [`SECURITY.md`](./SECURITY.md) before importing a real private key.**

---

## Highlights

- **11 EVM chains + Solana**, one balance fan-out per wallet via the Alchemy Portfolio API (one paid CU per wallet regardless of chain count).
- **Three-column layout**: wallet list (left), per-wallet cards grouped by chain (center), cross-wallet token aggregation with click-to-filter (right).
- **View-only or signing** — paste a `0x…` address for read-only, or a `0x…` 64-char private key / BIP-39 mnemonic to unlock send + swap.
- **Sends** with proper gas estimation, smart "Max" that reserves gas for native transfers, simulation before broadcast, and per-chain explorer links.
- **Swaps** via 0x v2 allowance-holder model — quote refresh countdown, approval gating, real exchange rate, gas-fee USD breakdown.
- **Batch send**: pick one source token + destination, distribute amounts across many signable wallets with per-wallet opt-out, gas pre-flight, and parallel broadcast (configurable concurrency).
- **CSV export** of the aggregated portfolio.
- **In-memory key vault** — private keys live in a JS closure, never `localStorage`, never disk, never the wire. Wiped on tab close.

---

## Screenshots

<!-- TODO: drop screenshots into docs/screenshots/ and reference them here.

![Three-column overview](docs/screenshots/overview.png)
![Send dialog with simulation](docs/screenshots/send.png)
![Batch send preview](docs/screenshots/batch.png)
![Swap dialog with 0x quote](docs/screenshots/swap.png)
-->

---

## Supported chains

| Family | Chain | Native | Swap (0x v2) |
| --- | --- | --- | --- |
| EVM | Ethereum | ETH | ✅ |
| EVM | Polygon | POL | ✅ |
| EVM | BNB Smart Chain | BNB | ✅ |
| EVM | Avalanche | AVAX | ✅ |
| EVM | Arbitrum One | ETH | ✅ |
| EVM | Optimism | ETH | ✅ |
| EVM | Base | ETH | ✅ |
| EVM | Linea | ETH | ✅ |
| EVM | Gnosis | xDAI | — |
| EVM | Zora | ETH | — |
| EVM | ZKsync Era | ETH | — |
| SOL | Solana | SOL | — (Jupiter integration planned) |

Balance reads cover **every chain in the table**. Swap support follows whatever 0x v2 currently lists; see [`src/lib/chains.ts`](src/lib/chains.ts) → `supportsSwap`.

---

## Getting Started

This is the fastest path from a fresh machine to a running app. The same commands work on macOS, Linux, and Windows (PowerShell or Git Bash).

### Prerequisites

Make sure you have these installed first:

- **[Node.js](https://nodejs.org/)** — current **LTS** release (or newer). Includes `npm`.
- **[Git](https://git-scm.com/)** — for cloning the repository.

Verify both are on your PATH:

```bash
node --version
git --version
```

You'll also want a free **[Alchemy](https://www.alchemy.com/)** API key (entered in the UI on first launch — no `.env` setup needed) and, optionally, a **[0x](https://0x.org/)** key for swaps.

### Setup

Clone the repo, install dependencies, and start the dev server:

```bash
git clone https://github.com/Marchkkkk/wallet-manager-evm-sol.git
cd wallet-manager-evm-sol
npm install
npm run dev
```

When the dev server starts, **Vite prints a local URL** in the terminal — typically `http://localhost:5173/`. Open it in your browser to use the app.

### Production preview

To build an optimized production bundle and preview it locally before deploying:

```bash
npm run build
npm run preview
```

`npm run build` writes the optimized output to `./dist/`. `npm run preview` then serves that bundle on a local port (printed in the terminal) so you can sanity-check the production build.

Because there is no backend, the `dist/` folder is a self-contained static site — drop it on Vercel, Netlify, GitHub Pages, or your own nginx and it just works.

---

## Configuration

There is **no `.env` file** and no build-time config. Both API keys are entered through the UI and persisted to `localStorage`:

- **Alchemy** — required. Settings dialog auto-opens on first launch.
- **0x** — optional; only the swap dialog uses it.

To use a fresh key set, click the gear icon in the header → **Clear**.

Restrict your API keys by **origin allowlist** on the Alchemy / 0x dashboards. The keys are scoped to read-only data, but you should still gate them.

> ### ⚠️ Enable every required network in the Alchemy dashboard
>
> The Alchemy Portfolio API will only return data for chains that are **explicitly enabled on your Alchemy app**. Any chain not enabled comes back as an `"Unsupported network"` error and silently disappears from the UI for the wallets that requested it.
>
> In your Alchemy dashboard, open your app → **Networks** (or **Endpoints → Core RPC**) and enable **all 12** of:
>
> - **EVM (11):** Ethereum, Polygon, BNB Smart Chain, Avalanche, Arbitrum One, Optimism, Base, Linea, Gnosis, Zora, ZKsync Era
> - **Solana (1):** Solana Mainnet
>
> If you skip a network, the API responds correctly for the chains you *did* enable but returns no data (and emits a console warning) for the ones you didn't — easy to miss, easy to misdiagnose as "the app is broken". Enable everything from the table in [Supported chains](#supported-chains) before troubleshooting elsewhere.

---

## Usage

1. **Paste wallets** into the left panel — comma, space, or newline separated. Any mix of:
   - `0x…` (40 hex) — read-only address.
   - `0x…` (64 hex) — private key. The derived address shows immediately for confirmation, then the raw key disappears from the input.
   - A 12/15/18/21/24-word **BIP-39 mnemonic** — derives account 0 for both EVM (`m/44'/60'/0'/0/0`) and Solana (`m/44'/501'/0'/0'`).
   - A base58 Solana address (read-only).
2. **Center panel** shows one card per wallet, grouped by chain, USD totals at the top, copy-address and refresh buttons in the header. Wallets imported with a key have **Send** and (where supported) **Swap** buttons.
3. **Right panel** aggregates the same tokens across every wallet — click a token row to filter the center panel to wallets holding that token.
4. **Batch send** (header button) — choose source token + destination, opt wallets in/out, set per-wallet concurrency, broadcast.
5. **Export CSV** from the right panel for off-line analysis.

---

## Security

This app is meaningfully different from "a wallet extension". You run it locally; you choose what code is on disk; you supply the keys. There is no remote server to compromise.

Counterweight: that also means **you** are the security perimeter. Read the full threat model and your responsibilities in [`SECURITY.md`](./SECURITY.md). Short version:

- Private keys live in a JS module closure, **never** persisted, **never** sent over the network, wiped on tab close.
- The app cannot defend against malware, malicious browser extensions, a tampered `node_modules`, or physical machine access.
- Treat any wallet imported here as a **hot wallet** from that moment on. Rotate keys after heavy use.
- Never paste a hardware-wallet seed. Hardware-wallet seeds belong in your hardware wallet.

To report a vulnerability privately, see the "Reporting a vulnerability" section in `SECURITY.md`.

---

## Tech stack

- **React 19** + **TypeScript** + **Vite**
- **Zustand** for state, **TanStack Query** for the wallet-balance read pipeline
- **viem** for EVM signing / gas / receipts
- **@solana/kit** + **ed25519-hd-key** for Solana signing & HD derivation
- **@scure/bip39** for mnemonic validation
- **Tailwind CSS v4** + **Radix UI** (shadcn-style components) for the UI
- **Alchemy Portfolio API** (REST) for balance reads
- **0x Swap API v2** (allowance-holder) for swap quotes
- **Vitest** + **Testing Library** + **MSW** for tests

---

## Development

```bash
npm run dev         # Vite dev server with HMR
npm run typecheck   # tsc -b --noEmit
npm run lint        # ESLint over the whole repo
npm run test        # Vitest, single run
npm run test:watch  # Vitest in watch mode
npm run test:ui     # Vitest UI in the browser
npm run build       # type-check + production bundle
```

### Layout

```
src/
  App.tsx                # provider stack + AppShell
  components/
    api-key/             # Alchemy + 0x key dialog
    batch/               # Batch-send dialog, preview, broadcast status
    center/              # Per-wallet cards, balance grouping
    layout/              # AppHeader, three-column shell
    left/                # Wallet input + list
    right/               # Aggregated token list + filter
    send/                # Send dialog, preview, transaction status (EVM + SOL)
    swap/                # Swap dialog, quote refresh, broadcast status
    theme-provider.tsx   # next-themes shim
    ui/                  # shadcn-style primitives
  hooks/                 # useAggregatedData, useBatchableTokens, useWalletBalances
  lib/
    alchemyClient.ts     # Alchemy Portfolio API client (batching, pagination, error mapping)
    swapClient.ts        # 0x v2 client (price, quote, allowance-holder)
    pkVault.ts           # in-memory private-key vault (EVM + Solana)
    txSender.ts          # EVM send pipeline
    solanaTxSender.ts    # Solana send pipeline
    chains.ts            # 11 EVM + Solana chain registry
    viemChains.ts        # viem chain mapping
    address.ts           # address / chain-family detection
    solanaAddress.ts     # base58 + pubkey derivation
    portfolioClient.ts   # NetworkData[] → UI shape adapter
    exportCsv.ts         # portfolio → CSV
  stores/                # Zustand stores (walletStore, uiStore)
  types.ts               # shared types
```

### Contributing

PRs welcome. Please:

1. Run `npm run typecheck && npm run lint && npm run test` before opening.
2. Match the existing style (heavy comments explaining *why*, not *what*; named exports; `Address` / `Hex` aliases over raw strings; no `any`, no `@ts-ignore`).
3. For anything touching `pkVault.ts`, signers, or network calls that carry keys: open an issue first to discuss.

---

## License

[MIT](./LICENSE) © 2026 Marchkkkk

---

## Acknowledgements

- [Alchemy](https://www.alchemy.com/) for the Portfolio API that makes multi-chain balance fan-out feasible on the free tier.
- [0x](https://0x.org/) for the Swap API v2.
- [viem](https://viem.sh/), [@solana/kit](https://github.com/anza-xyz/kit), [shadcn/ui](https://ui.shadcn.com/), [TanStack Query](https://tanstack.com/query), [Zustand](https://github.com/pmndrs/zustand).
