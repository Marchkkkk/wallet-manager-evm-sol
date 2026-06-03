# Security Policy

Wallet Manager (EVM + Solana) is a **self-hosted, browser-based** wallet tool. It runs entirely on your machine — no backend, no telemetry, no analytics, no remote logging. You bring your own RPC/data provider API keys (Alchemy, 0x). The threat model and your responsibilities are documented below. Read this before you paste a real private key into the app.

---

## Threat model

### What the app protects

- **Private keys / mnemonics** are held in a JavaScript-module closure (`src/lib/pkVault.ts`) only.
- They are **never** written to `localStorage`, `sessionStorage`, IndexedDB, cookies, or disk.
- They are **never** serialized into the persisted Zustand state.
- They are **never** sent over the network (no telemetry endpoint, no remote logging).
- A `beforeunload` listener wipes the vault on tab close / reload.
- Keys leave the vault only through `withKey` / `withSolanaKey` callbacks (signers) — they are never returned to caller code.

### What the app does NOT protect against

The app is **only as secure as the machine and browser you run it on**. It cannot defend against:

- **Malware / keyloggers / clipboard hijackers** on your OS.
- **Malicious browser extensions** with content-script access to localhost / the app's origin.
- **A compromised supply chain** — i.e. a malicious npm package pulled in transitively (`npm install` runs arbitrary code). Always audit `package-lock.json` diffs.
- **Physical access** to your machine while a key is loaded in memory.
- **Process / memory inspection** by other software running as your user.
- **Shoulder-surfing** while a key is on screen (the input is masked, but a determined observer is a problem).
- **A modified copy of this code**. If you cloned from somewhere other than the official repo, or if `npm install` pulled tampered packages, the in-memory guarantee can be silently removed. Verify the source.

### Network exposure

The app talks to:

- **Alchemy Portfolio API** (`api.g.alchemy.com`) — wallet balance reads. Your API key is in the request URL path.
- **0x Swap API v2** (`api.0x.org`) — swap quotes. Your API key is sent as the `0x-api-key` header.
- **Per-chain public RPC endpoints** (via viem) — transaction broadcasts and `eth_estimateGas` calls for EVM chains.
- **A public Solana RPC** — transaction broadcasts and balance reads on Solana.

These calls go directly from your browser to the third-party APIs. They are subject to the privacy policies of those providers. **The destination addresses, token amounts, and your sending address are visible to those providers and on-chain.**

---

## Your responsibilities

If you are running this with mainnet keys that hold real funds:

1. **Use a dedicated browser profile** with no other extensions installed.
2. **Use a freshly-installed OS** or at least one you trust — preferably air-gapped from your daily-driver browsing.
3. **Verify the source** before `npm install`. Pin lockfile versions. Audit dependency upgrades.
4. **Restrict your Alchemy / 0x keys** by origin allowlist on those providers' dashboards. The keys are usable for read-only data only, but you should still gate them.
5. **Use small test amounts first** on any new chain or any new recipient.
6. **Never paste a hardware-wallet seed.** This app is for hot wallets. Hardware-wallet seeds belong in your hardware wallet, never in software.
7. **Treat any wallet you import here as a hot wallet from that moment forward.** Do not assume memory wipe is bulletproof — assume the OS could have swapped the page to disk at any point. After heavy use, move funds out and rotate keys.

---

## Reporting a vulnerability

If you find a security issue, **do not** open a public GitHub issue.

Instead, email: **`feastp2017@gmail.com`**

Please include:

- A clear description of the vulnerability and its impact.
- A minimal reproduction (code, steps, browser version).
- Whether you have publicly disclosed any part of it.

I aim to acknowledge reports within 7 days and provide an initial assessment within 14 days. Critical issues affecting key custody will be prioritized.

Coordinated disclosure preferred. I will credit reporters in release notes unless you ask otherwise.

---

## Supported versions

This is a single-`main` repository. Only the latest commit on `main` is supported. There are no LTS branches. Pull, rebuild, redeploy your local copy regularly.
