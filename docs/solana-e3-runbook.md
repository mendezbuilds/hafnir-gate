# HAFNIR — Solana Spots E3 Production Readiness Runbook

> **CRITICAL SAFETY RULE:** Keep `SOLANA_TRADING_ENABLED="false"` and `NEXT_PUBLIC_SOLANA_TRADING_ENABLED="false"` throughout all treasury setup, RPC verification, and offline evidence hardening. Live trading must remain disabled until every gate and preflight condition in this runbook is verified.

---

## 1. Security Blockers 1–6 Status Matrix

All six security blockers were introduced in baseline commit `3abb7e8` (`Initial HAFNIR platform commit with Solana E3 security blockers 1-6 and transaction version alignment`).

| Blocker | Scope & Enforcement | Implemented | Tested (Unit / Integration) | Mainnet-Verified | Outstanding |
|---|---|---|---|---|---|
| **Blocker 1** | Prepared-to-executed transaction message binding (`preparedMessageHash` verified against canonical message bytes on confirmation, including failed transactions and v0/serialized forms) | **Yes** (`fee-reconciliation.ts`, `jupiter-execution.ts`) | **Yes** (`solana-notional-verification.test.ts`, `trading.test.ts`) | **No** | Live HAFNIR-attributed BUY and SELL confirmation on mainnet |
| **Blocker 2** | Persisted `swapMode`, valid `feeMint`, `feeRecipient`, and `feeAccount` required before confirmation; rejects unsupported `swapMode` or unexpected `platformFee.feeMint` | **Yes** (`fee-reconciliation.ts`, `jupiter-execution.ts`) | **Yes** (`solana-notional-verification.test.ts`, `trading.test.ts`) | **Partial** (Mainnet treasury WSOL ATA provisioned & reconciled; live swap confirmation pending) | Production deployment env verification (`HAFNIR_SOLANA_FEE_RECIPIENT`) and live mainnet swap confirmation |
| **Blocker 3** | Fee-account inflow/outflow conservation (`reconcileSolanaFeeAccountFlow`), Token-2022 `TransferChecked` handling, rejects outflows, `SyncNative` on fee account, owner/mint mismatches, and native lamport outflows | **Yes** (`fee-reconciliation.ts`) | **Yes** (`solana-notional-verification.test.ts`, `trading.test.ts`) | **No** | Real mainnet fee-account inflow reconciliation |
| **Blocker 4** | Top-level program allowlisting: permits legitimate Jupiter downstream AMM CPIs inside `jupGroup` while rejecting unknown third-party top-level programs | **Yes** (`fee-reconciliation.ts`, `jupiter-execution.ts`) | **Yes** (`solana-notional-verification.test.ts`, `trading.test.ts`) | **No** | Mainnet execution verification across live Jupiter v6 routes |
| **Blocker 5** | Token-2022 withheld transfer fee decoding on `tokenMint`; rejects 100%-withheld trap and audits `withheldFeeAmount` on BUY and SELL | **Yes** (`fee-reconciliation.ts`) | **Yes** (`solana-notional-verification.test.ts`) | **No** | Optional mainnet Token-2022 spot verification if Token-2022 pairs are enabled |
| **Blocker 6** | Validates all `CloseAccount` instructions (including inside Jupiter CPIs); allows sponsored ATA rent return to original `feePayer` and rejects unauthorized rent diversion | **Yes** (`fee-reconciliation.ts`) | **Yes** (`solana-notional-verification.test.ts`) | **No** | Live mainnet confirmation with ATA creation/closure |

---

## 2. E3-01 through E3-09 Mapping Status

No document, code comment, or test suite in the repository defines an `E3-01`..`E3-09` numbering scheme. Where repository evidence does not establish a mapping, the item is marked **Unresolved** rather than guessed.

| ID | Description | Repo Mapping | Status |
|---|---|---|---|
| `E3-01` .. `E3-09` | Numbered E3 checklist items | **Unresolved** (repository uses **Blocker 1–6** instead of `E3-01`..`E3-09`) | **Unresolved** — requires external roadmap/spec cross-reference if strict ID tracking is needed |

---

## 3. Evidence References & Limitations

### Tooling
- `scripts/solana-evidence.ts`: Fetches confirmed mainnet-beta transactions via `getTransaction`, validates `genesisHash` (`5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d`), writes immutable `.raw.json` + `.sha256` + `.summary.json` files, and supports offline fee-attribution verification (`--raw`, `--fee-recipient`, `--fee-account`, `--notional-lamports`) returning `PASS`, `FAIL`, `NOT_APPLICABLE`, or `INCONCLUSIVE`.
- Unit tests: `src/lib/evidence/__tests__/solana-evidence.test.ts`.

### Existing Local Captures (`.evidence/solana/`)
- **BUY capture:** `.evidence/solana/buy/4hCGQiccET342gGYNgAraoR4rbaqNrCzrERitiN9APnJ1hDpMor7T1ABPz6PmHC8cXS3RDC9rQLsfYXHPyqFq5PW.raw.json` (slot `478464201`, version `0`, `2026-12-07T05:13:22.000Z`).
- **SELL capture:** `.evidence/solana/sell/MAXaA7ErnXhFkSTKZCTB8Gu3tYHuAqmYoNn95YjMMzAZLidBLP3esAUvv6q9LbiLZec7iieUjKdpX1neJfB1Eh6.raw.json` (slot `478464416`, version `1`, `2026-12-07T05:14:08.000Z`).

### Treasury WSOL ATA Provisioning Evidence (Reconciled 2026-12-13)
- **Status:** **COMPLETE AND RECONCILED**
- **Treasury (`HAFNIR_SOLANA_FEE_RECIPIENT`):** `4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ`
- **WSOL ATA (`WSOL_MINT` = `So11111111111111111111111111111111111111112`):** `A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS`
- **Transaction Signature:** `2jie3EiS5FPVuBGbV4sU2ZCPchkhR6ffAKKXLiWNrfntyPptDDc47pzMpy6ugkWRGadeqBKiKquhEa8Pspv8FWBo` (finalized at slot `480967849`, `blockTime: 1797156308`, `err: null`, `computeUnitsConsumed: 20100`)
- **On-Chain & Lighthouse Verification:**
  - `createIdempotent` (`ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL`) initialized `A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS` (`165` bytes, `state: "initialized"`, `isNative: true`, program `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`, owner/authority `4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ`, `delegate: null`, `closeAuthority: null`; verified at finalized slot `480968761`).
  - Both Lighthouse assertions (`L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95`) succeeded: `assertAccountInfoMulti` (`1,819` CUs) and `assertTokenAccountMulti` (`4,568` CUs).
- **Actual Expenditure & Treasury Balance:**
  - ATA rent deposit: `754,475` lamports
  - Transaction fees: `29,000` lamports (`5,000` base + `24,000` priority fee)
  - Total SOL expenditure: `783,475` lamports (`0.000783475` SOL)
  - Post-tx / current treasury SOL balance: `1,016,525` lamports (`0.001016525` SOL, finalized slot `480968764`)
- **Durable Ledger Status (Neon `ep-weathered-union-bbdracjg-pooler.c-15.us-east-1.aws.neon.tech`):**
  - `treasury_ata_broadcast_attempts` row `5388786e-2607-418b-a47e-38ee39005f59`: `status: "finalized"`, `reconciliation_outcome: "confirmed_success"`, `reconciled_at: "2026-12-13T10:05:08.395Z"`, `retry_count: 0`, `0` duplicates, `0` non-finalized rows.

### Limitations
- `.evidence/` is git-ignored and local-only; it is not committed to source control.
- Both historical captures were signed by third-party wallets (`3VFA…` and `7af2…`) via `https://api.mainnet-beta.solana.com` before any HAFNIR treasury wallet existed.
- Neither transaction includes HAFNIR fee attribution, so they **do not** verify 100 bps fee collection (`NOT_APPLICABLE` when checked against a HAFNIR fee account).

---

## 4. Production Configuration Requirements

### 4.1 Fee Recipient Validation (`HAFNIR_SOLANA_FEE_RECIPIENT`)
Enforced by `resolveHafnirFeeConfig()` in `src/lib/services/trading/config.ts`:
- Must be non-empty; otherwise fails closed with `"HAFNIR_SOLANA_FEE_RECIPIENT is not configured. Platform fee collection cannot be guaranteed."`
- Must decode as a valid 32-byte Solana `PublicKey`.
- Cannot equal System Program (`11111111111111111111111111111111`) or `WSOL_MINT` (`So11111111111111111111111111111111111111112`).

### 4.2 Initialized WSOL Associated Token Account (`HAFNIR_SOLANA_WSOL_FEE_ACCOUNT`)
- If `HAFNIR_SOLANA_WSOL_FEE_ACCOUNT` (or `HAFNIR_SOLANA_FEE_ACCOUNT`) is omitted, `resolveHafnirFeeConfig()` derives the WSOL ATA from `HAFNIR_SOLANA_FEE_RECIPIENT`.
- If explicitly set, it must be a valid `PublicKey` and must **not** equal `HAFNIR_SOLANA_FEE_RECIPIENT`.
- **On-chain requirements** enforced by `verifyFeeAccountOnChain()` in `src/lib/services/trading/config.ts`:
  - Account must exist on-chain (`confirmed` commitment) and be **initialized** (`state === "initialized"`).
  - Account owner program must be SPL Token (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`).
  - Token `mint` must match `WSOL_MINT` (`So11111111111111111111111111111111111111112`).
  - Token `owner` must equal `HAFNIR_SOLANA_FEE_RECIPIENT`.
  - `delegate` must be `null`/unset.
  - `closeAuthority` must be `null`/unset or equal `HAFNIR_SOLANA_FEE_RECIPIENT`.

### 4.3 Helius RPC Requirements (`SOLANA_RPC_URL`)
- `SOLANA_RPC_URL` must point to a reliable Solana mainnet-beta RPC (currently configured in `.env.local` to `mainnet.helius-rpc.com`; if unset, `getSolanaTradingRpcUrl()` falls back to `https://api.mainnet-beta.solana.com`, which is rate-limited and unsuitable for production).
- Must support `getGenesisHash`, `getParsedAccountInfo`, and `getTransaction` with `maxSupportedTransactionVersion: 1` and `json` encoding.
- Keep `JUPITER_API_KEY` configured if using `https://api.jup.ag/swap/v1` (otherwise `getJupiterSwapBaseUrl()` uses `https://lite-api.jup.ag/swap/v1`).

### 4.4 Trading Feature Flags
- **Backend:** `SOLANA_TRADING_ENABLED` — checked by `isSolanaTradingEnabled()` (`=== "true"`). Must stay `"false"` until preflight is complete.
- **Frontend:** `NEXT_PUBLIC_SOLANA_TRADING_ENABLED` — controls UI swap availability. Must stay `"false"` in lockstep with `SOLANA_TRADING_ENABLED` until authorization.
- Note: `getTradingFeatureStatus()` fails closed if either `SOLANA_TRADING_ENABLED !== "true"` or `resolveHafnirFeeConfig()` fails.

---

## 5. Mainnet Preflight Checklist

Before authorizing live trading, complete every item in order:

1. **Treasury & WSOL ATA Provisioning (Human / Treasury Custody)** — **COMPLETE & RECONCILED (2026-12-13)**
   - [x] Designate production `HAFNIR_SOLANA_FEE_RECIPIENT` (`4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ`).
   - [x] Initialize its WSOL Associated Token Account (`WSOL_MINT`) on Solana mainnet-beta (`A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS`, tx `2jie3EiS5FPVuBGbV4sU2ZCPchkhR6ffAKKXLiWNrfntyPptDDc47pzMpy6ugkWRGadeqBKiKquhEa8Pspv8FWBo`).
   - [x] Verify the WSOL ATA has `owner == HAFNIR_SOLANA_FEE_RECIPIENT`, `delegate == null`, `closeAuthority == null` (or treasury), and `state == "initialized"` (finalized RPC + Lighthouse + Neon ledger reconciled).
2. **Environment Configuration**
   - [x] Set `HAFNIR_SOLANA_FEE_RECIPIENT` in `.env.local` (`4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ`). *(Production deployment secrets must still be verified before Production enablement.)*
   - [x] Optionally set `HAFNIR_SOLANA_WSOL_FEE_ACCOUNT` (or confirm derived ATA `A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS` matches the initialized account via `resolveHafnirFeeConfig()`).
   - [x] Confirm `SOLANA_RPC_URL` is set to the Helius mainnet endpoint in `.env.local`.
   - [x] Keep `SOLANA_TRADING_ENABLED="false"` and `NEXT_PUBLIC_SOLANA_TRADING_ENABLED="false"` while verifying config.
3. **Read-Only On-Chain & Code Verification** — **COMPLETE (2026-12-13)**
   - [x] Run `pnpm vitest run src/lib/services/trading src/lib/evidence src/app/api/trade` (`7` files, `126` tests passed, `0` failed, `0` skipped, exit `0`) and `pnpm tsc --noEmit` (exit `0`).
   - [x] Verify `verifyFeeAccountOnChain(...)` returns `{ ok: true, mint: WSOL_MINT, owner: HAFNIR_SOLANA_FEE_RECIPIENT }` against Helius mainnet RPC (`mainnet.helius-rpc.com`).
4. **Controlled Mainnet Canary (BUY + SELL) & Evidence Capture** — **CODE PREREQUISITE COMPLETE; LIVE CANARY PENDING**
   - [x] **BUY Fee-Denomination Discovery & Fix (2026-12-13):** Empirical Jupiter `ExactIn` `/quote` vs. `/swap` simulation (`WSOL -> TRUMP`, `10,000,000` lamports) showed `/quote` reports `platformFee.amount` in `outputMint` units (`7,720` `TRUMP`) while `/swap` with HAFNIR's WSOL `feeAccount` (`A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS`) deducts `100 bps` from `inputMint` WSOL (`100,000` lamports). Updated `fetchJupiterTradeQuote()` (`src/lib/services/trading/jupiter-execution.ts`) to derive `hafnirFeeAmount` from WSOL input lamports on WSOL-input BUY quotes and allow `outputMint`-reported quote `feeMint` when `expectedFeeMint === WSOL_MINT`. Updated `reconcileSolanaFeeAccountFlow()` (`src/lib/services/trading/fee-reconciliation.ts`) to enforce `±1` lamport tolerance in both directions (preserving zero-outflow enforcement). Verified with `pnpm tsc --noEmit` (exit `0`) and `pnpm vitest run src/lib/services/trading src/lib/evidence src/app/api/trade` (`7` files, `126` tests passed, `0` failed, `0` skipped, exit `0`).
   - [ ] **Canary Prerequisites (Blocked — No Funded Trader Wallet Available):**
     - **Trader Wallet:** No funded, user-controlled Solana trader wallet is currently available. (`wallet_identity` contains one verified Solana address `GGvDJmAbnksTzfHieZBPq2BevurMgeS9PXUbRGQDMJbf`, which currently has `0` lamports SOL and no `TRUMP` ATA `HNkayUGK2GB1aNtYEggjT1Q3BvdMvuee3d4FhwsrpRwK` on-chain.)
     - **Required Funding:** At least `0.025` SOL (`25,000,000` lamports) in the designated user-owned trader wallet (covers `0.01` SOL BUY principal, `2,039,280` lamports `TRUMP` ATA rent, `2,039,280` lamports transient WSOL ATA rent, base/priority fees, rent-exempt floor, and safety buffer).
     - **Trading Flags:** Keep `SOLANA_TRADING_ENABLED="false"` and `NEXT_PUBLIC_SOLANA_TRADING_ENABLED="false"` until explicit canary execution approval.
   - [ ] Execute one small-notional BUY (`0.01` SOL `WSOL -> TRUMP`) and one small-notional SELL (`100%` `TRUMP -> WSOL`) routed through HAFNIR's fee account.
   - [ ] Capture both transactions with `scripts/solana-evidence.ts` (using an allowlisted public mainnet RPC from `ALLOWED_PUBLIC_MAINNET_HOSTS`) and run fee-attribution verification (`--fee-recipient` / `--fee-account` / `--notional-lamports`).
   - [ ] Confirm both BUY and SELL return `verdict: "PASS"` with `observedOutflowRaw: "0"` and `differenceRaw` within `±1` lamport.
   - [ ] Confirm `confirmAndReconcileSolanaTrade` succeeds in the application DB for both trades.

---

## 6. Explicit Conditions to Authorize Live Trading

Live trading (`SOLANA_TRADING_ENABLED="true"` and `NEXT_PUBLIC_SOLANA_TRADING_ENABLED="true"`) may **only** be authorized when **all** of the following hold:
1. All unit/integration tests and `tsc --noEmit` pass on the release commit.
2. `HAFNIR_SOLANA_FEE_RECIPIENT` is configured and its mainnet WSOL ATA passes `verifyFeeAccountOnChain()`.
3. Production `SOLANA_RPC_URL` (Helius mainnet) is active and healthy.
4. At least one real mainnet BUY and one real mainnet SELL routed through HAFNIR have been captured and verified with `verdict: "PASS"` in `scripts/solana-evidence.ts` and reconciled cleanly by `confirmAndReconcileSolanaTrade`.
