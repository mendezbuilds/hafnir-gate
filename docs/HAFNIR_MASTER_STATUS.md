# HAFNIR — Master Project Status & Architecture Audit

> **Status Authority:** This document is the single authoritative reference for **HAFNIR** (`mendezbuilds/hafnir-gate`). Every status below reflects verified repository state, read-only database inspection, and safe offline checks conducted on **2026-12-28**. Historical reports (`docs/MASTER_ROADMAP.md`, `docs/solana-e3-runbook.md`, `docs/robinhood-deployment-runbook.md`, `docs/post-trade-recovery-runbook.md`) are treated as historical context, never as proof of current completion.
>
> **Audit Posture:** Read-only audit + documentation creation only. No application code, schemas, migrations, database records, environment variables, cron schedules, wallets, smart contracts, or Git history were modified.

---

## Status Classification Vocabulary

| Status | Exact Definition |
|---|---|
| `COMPLETE & VERIFIED` | Implemented **and** supported by relevant passing tests or live target-environment verification evidence. |
| `IMPLEMENTED, NOT VERIFIED` | Code, schema, or contract exists, but sufficient testing/verification evidence for the target environment is unavailable. |
| `PARTIALLY IMPLEMENTED` | Some required functionality exists, but critical parts of the complete feature are missing, unwired, or broken. |
| `UI ONLY` | Interface exists without complete functional backend integration. |
| `BACKEND ONLY` | Backend exists without the required complete user-facing functionality. |
| `BLOCKED` | Progress depends on an unresolved prerequisite (code, deployment, config, wallet funding, or external service). |
| `NOT IMPLEMENTED` | Functionality is absent from the repository. |
| `NOT APPLICABLE` | Feature does not apply to that network or component. |

*Governance rule:* Code existence ≠ tested. Local/mocked tests ≠ Devnet/Testnet validation. Devnet/Testnet validation ≠ Mainnet/production readiness.

---

## Phase 1A — CLOSED (`PASS`)

- **Status:** **`PASS`** (closed & committed on **2026-12-28**)
- **Branch:** `chore/baseline-2026-12-24`
- **Commit:** `36ffb3f8fadc9889672a6f77afb8d0b94e02a10b` (`feat(multichain): complete Phase 1A network registry, isolation, and fail-closed reconciliation`, `31 files changed, 2089 insertions(+), 129 deletions(-)`)
- **Final Verification Evidence (2026-12-28):**
  - Targeted tests (`reconciliation-fail-closed.test.ts`, `phase1a-foundation.test.ts`, `fee-ledger.test.ts`): **`63/63` passed** (`3/3` files, `0` failed)
  - `pnpm typecheck` (`tsc --noEmit`): **PASS** (exit `0`)
  - `pnpm lint` (`eslint`): **PASS** (exit `0`, `0` errors, **`26` warnings**)
  - Full offline Vitest suite (`pnpm vitest run --exclude "src/lib/services/launchpad/__tests__/devnet-terminal.test.ts" --reporter=dot`): **`105 passed | 1 skipped (106)` files, `733 passed | 19 skipped (752)` tests, `0` failed** (`173.41s`)
  - Local `pnpm build` (prior to final 2-line reconciliation test fix): **PASS** (exit `0`, `83/83` static pages generated)
- **Skipped & Excluded Tests (Explicit Record):**
  - **Skipped (1 file / 19 tests):** `src/lib/services/__tests__/post-trade-reliability.integration.test.ts` (requires isolated local PostgreSQL 17 and `RUN_PG_INTEGRATION_TESTS=1`).
  - **Excluded (1 file):** `src/lib/services/launchpad/__tests__/devnet-terminal.test.ts` (executes live Solana Devnet RPC call).
- **What Phase 1A Delivered:**
  - Authoritative network registry ([registry.ts](file:///c:/Users/USER/Desktop/Hafnir%20Gate/src/lib/networks/registry.ts)) covering `solana`, `solana-devnet`, `robinhood` (`4663`), and `robinhood-testnet` (`46630`); deduplicated `ROBINHOOD_MAINNET_CHAIN_ID`, default RPC, and Uniswap v3 `4663` addresses across `robinhood-rpc.ts`, `trading-evm/types.ts`, `trading-evm/config.ts`, `robinhood-launchpad.ts`, and `UnifiedWalletContext.tsx`.
  - Strict fail-closed development-network isolation in `isTradeEligibleForPostTradeEffects`, `confirmAndReconcileSolanaTrade`, `markSolanaTradeFailed`, `serializeTradeRecord`, `confirmAndReconcileEvmTrade` (validating both `trade.network === "robinhood"` and `trade.chainId === 4663`), `markEvmTradeFailed`, `processConfirmedTradeEffects`, `processConfirmedLaunchEffects`, `retryPendingTradeEffects`, `retryPendingLaunchEffects`, `resolveTrustedFeeAttribution`, `buildVerifiedFeeLedgerValues`, `accrueReferralForConfirmedTrade`, `recordArenaTradeProgress`, `recordSpecialQuestTokenCreation`, `financial-aggregates.ts`, `leaderboard.ts`, `referrals.ts`, and `trader-overview.ts` (unconfirmed queries).
  - EVM address normalization in `classifyTradeMarketContext`, `buildMarketCacheKey`, `firstPartyOnly` join, and `listGraduationTimestampsByMint` (`api/markets/catalog/route.ts`).
  - Solana activity cache-key consistency (`solana:` → `spot:solana:` in `external-discovery.ts`).
  - Removed silent `providers[0]` fallbacks in `MarketDataEngine`.
  - Added `validateNetworkEnvironment()` in `src/lib/env.ts` and documented missing Devnet/Testnet/DBC env vars in `.env.example` (gitignored, `.env.local` untouched).
  - Note: Production Supabase, migrations (`0028`), RLS, `.env.local`, cron (`vercel.json`), reward economics, and deployments remained **untouched**.

---

## Phase 1B-A — Network Configuration and Routing Foundation (`PASS` — Approved & Committed)

> **Scope:** Addresses **1B-01** (portfolio fallback & scoping), **1B-02** (centralized RPC/explorer resolution), **1B-04** (fail-closed Solana explorer resolution), and **1B-08** (explicit execution-table `network` predicates in `trader-overview.ts` + non-secret `/api/markets/health` config diagnostics) **only**. **Phase 1B as a whole is NOT complete** (`1B-03`, `1B-05`, `1B-06`, `1B-07`, `1B-09`, `1B-10` remain open).

- **Status:** **`PASS`** (approved & committed on `chore/baseline-2026-12-24` as `feat(multichain): complete Phase 1B-A RPC routing and portfolio isolation`; not pushed)
- **Files Created (3):**
  - [browser-rpc.ts](file:///c:/Users/USER/Desktop/Hafnir%20Gate/src/lib/networks/browser-rpc.ts) — client-safe `resolveBrowserRpcUrl` / `requireBrowserRpcUrl` reading explicit `NEXT_PUBLIC_*` literals backed by `NETWORK_REGISTRY`.
  - [rpc.ts](file:///c:/Users/USER/Desktop/Hafnir%20Gate/src/lib/networks/rpc.ts) — server-only `resolveServerRpcUrl`, `requireServerRpcUrl`, `resolveServerFallbackRpcUrl`, `resolveServerRpcEndpoints` backed by `NETWORK_REGISTRY` (includes `https://solana-rpc.publicnode.com` as primary public fallback only when `SOLANA_RPC_URL` is unset on Solana Mainnet).
  - [phase1ba-routing.test.ts](file:///c:/Users/USER/Desktop/Hafnir%20Gate/src/lib/networks/__tests__/phase1ba-routing.test.ts) — 7 focused tests covering server/browser RPC boundaries, fail-closed portfolio EVM/Solana routing, Devnet non-valuation & SPL exclusion, and non-secret `/api/markets/health` diagnostics.
- **Files Modified (19):**
  - Portfolio & chain safety (`1B-01`): `src/lib/services/portfolio.ts`, `src/features/portfolio/components/PortfolioClient.tsx`
  - RPC & explorer centralization (`1B-02`): `src/features/wallet/lib/solana-rpc.ts`, `src/lib/services/trading/config.ts`, `src/lib/services/launchpad/launch-service.ts`, `src/lib/services/launchpad/devnet-dbc-terminal.ts`, `src/lib/services/verification/authority-verifier.ts`, `src/lib/market-engine/providers/robinhood-rpc.ts`, `src/features/launchpad/components/CreateTokenPanel.tsx`, `src/features/trading/components/DevnetDbcSwapPanel.tsx`, `src/features/trading/components/RobinhoodSwapPanel.tsx`
  - Solana explorer fail-closed (`1B-04`): `src/lib/explorer.ts`, `src/features/markets/components/TokenInspectorTerminal.tsx`, `src/features/trading/components/JupiterSwapPanel.tsx`, `src/features/trading/components/SpotRecentTrades.tsx`
  - Trader overview & diagnostics (`1B-08`): `src/lib/services/trader-overview.ts`, `src/app/api/markets/health/route.ts`
  - Updated tests: `src/lib/__tests__/explorer.test.ts`, `src/features/wallet/__tests__/solana-rpc.test.ts`, `src/lib/services/__tests__/trader-overview.test.ts` (realistic Drizzle `PgDialect` SQL AST `INNER JOIN` + `WHERE` predicate evaluator testing execution vs fee-ledger network matching)
- **Routing Behavior — Before vs After:**
  - **Portfolio EVM fallback (`1B-01`):** *Before:* missing/unknown EVM `chainId` (including `46630`) silently fell back to Ethereum Mainnet (`"1"`), and `PortfolioClient` merged all `chainFamily === "evm"` under Robinhood. *After:* `isSupportedPortfolioEvmChainId` rejects missing/unknown/unsupported chainIds (incl. `46630`) with `rpcStatus: "unavailable"` and `usdValue: null`; `PortfolioClient` matches Robinhood strictly on `NETWORK_REGISTRY.robinhood.walletChainId` (`"4663"`) and Solana strictly via `resolveNetworkByWalletChainId("solana", w.chainId)?.id === "solana"`; `scopedUsd` preserves `null` when no holdings on the active network have live USD pricing.
  - **Portfolio Solana Devnet isolation (`1B-01`):** *Before:* Devnet wallets risked Mainnet USD pricing and SPL queries. *After:* `fetchSolanaNativeBalance` accepts explicit `networkId` (rejecting non-Solana), Devnet SOL receives `usdValue: null` / `priceStatus: "unavailable"`, and SPL holdings are fetched **only** for Mainnet Solana wallets.
  - **RPC & explorer centralization (`1B-02`):** *Before:* 9 runtime files embedded raw Solana/Robinhood RPC or Blockscout URLs; `authority-verifier.ts` had no fallback transport. *After:* server and browser helpers resolve from `NETWORK_REGISTRY` with strict server/`NEXT_PUBLIC_*` separation, `robinhood` server clients (`portfolio.ts`, `authority-verifier.ts`) use `viem` `fallback()`, and `RobinhoodSwapPanel` uses `getExplorerTxUrl("robinhood", ...)`.
  - **Solana explorer safety (`1B-04`):** *Before:* `resolveSolanaCluster` defaulted missing/empty/unknown clusters to `"mainnet-beta"`. *After:* `resolveSolanaCluster` throws on missing, empty, `"mainnet"`, `"testnet"`, `"robinhood"`, or unknown inputs; callers pass explicit `"solana"`.
  - **Trader overview & health diagnostics (`1B-08`):** *Before:* `trader-overview.ts` verified queries filtered only `platformFeeLedger.network`; `/api/markets/health` did not surface env validation. *After:* explicit `eq(solanaTradeExecution.network, "solana")` (`:762`) and `eq(evmTradeExecution.network, "robinhood")` (`:806`) predicates added; `/api/markets/health` returns non-secret `networkConfig: { ok, networks: { [id]: { enabled, ok, issueCount } } }` with `Cache-Control: no-store` when `!envCheck.ok`.
- **Verification Evidence (2026-12-28):**
  - `pnpm typecheck`: **PASS** (`TYPECHECK_EXIT=0`)
  - `pnpm lint`: **PASS** (`LINT_EXIT=0`, `0` errors, **`26` warnings**)
  - Full offline Vitest (`pnpm vitest run --exclude "src/lib/services/launchpad/__tests__/devnet-terminal.test.ts" --reporter=dot`): **PASS** (`VITEST_EXIT=0`) — **`106 passed | 1 skipped (107)` files, `744 passed | 19 skipped (763)` tests, `0` failed** (`140.33s`)
  - `pnpm build` (prior to test-only edit to `trader-overview.test.ts`; zero production code changed after): **PASS** (`BUILD_EXIT=0`, compiled in `8.8s`, `83/83` static pages generated)
  - Targeted suites (`explorer.test.ts`, `solana-rpc.test.ts`, `portfolio-tokens.test.ts`, `phase1ba-routing.test.ts`, `trader-overview.test.ts`): **`5/5` files, `26/26` passed** (`trader-overview.test.ts` **`9/9`**, incl. 4 new network-matching tests covering Solana & Robinhood matched inclusion, mismatched execution/ledger exclusion, missing/empty/unsupported fail-closed exclusion, and unconfirmed history isolation).
  - Earlier Phase 1B-A targeted checks: `reconciliation-fail-closed.test.ts` (`27`), `phase1a-foundation.test.ts` (`17`), `robinhood-swap-panel.test.tsx` (`8`) all passed.
  - **Skipped / Excluded:** `src/lib/services/__tests__/post-trade-reliability.integration.test.ts` (1 file / **19 tests skipped**, requires local PG17 + `RUN_PG_INTEGRATION_TESTS=1`); `src/lib/services/launchpad/__tests__/devnet-terminal.test.ts` (1 file **excluded**, live Solana Devnet RPC).
- **Newly Discovered Risks / Notes:**
  - `@solana/web3.js` `clusterApiUrl()` appends a trailing `/`, whereas `NETWORK_REGISTRY.*.defaultRpcUrl` omits it (callers/tests updated accordingly).
  - Legacy `wallet_identity.chain_id` fixtures/rows use `"mainnet-beta"` alongside `"solana:mainnet"` — normalized via `resolveNetworkByWalletChainId("solana", ...)` in `portfolio.ts` and `PortfolioClient.tsx`.
  - Pre-existing build log noise (out of scope): `bigint: Failed to load bindings` pure-JS fallback, `indexedDB is not defined` during prerender, and `NEXT_PRERENDER_INTERRUPTED` on `/api/arena/leaderboards` (`request.url`).
  - `authority-verifier.ts` still retains an unused/legacy `clusterApiUrl` import for the Solana branch (out of scope for 1B-A).
- **Remaining Phase 1B Scope (NOT Started):**
  - `1B-03` (Phase 1B-B): `wagmi.ts` `46630`, cluster-aware `ConnectionProvider`, hardcoded `4663` UI checks, `SolanaLaunchpadClient` devnet filter.
  - `1B-05` (Phase 1B-B/C): `robinhood-testnet` (`46630`) across `market-engine`, `trading-evm`, `launchpad`, `/api/markets/live|sync`.
  - `1B-06` (Phase 1B-C/E): `native_token_launch.token_mint_address_normalized` column/index (`0029+`), case-normalized writes/lookups, `network`-scoped `syncSolanaBondingGraduation`.
  - `1B-07` (Phase 1B-C): 8 raw SQL `network = 'solana'` queries in `market-catalog.ts`.
  - `1B-09` (Phase 1B-D): Robinhood launch confirmation effects/activity & recovery (`recovery_blocked`).
  - `1B-10` (Phase 1B-E): Migration `0028` unapplied on Supabase; future `0029+` & RLS policy codification pending Mendez approval.
- **Unchanged Production Posture:** No migrations created or applied (`0028` remains unapplied), no Supabase/RLS/prod data/`.env.local`/`vercel.json`/cron/deployment/Arena/reward-economics changes, no push to remote.

---

## Phase 1B — Read-Only Multichain Network Foundation Assessment (2026-12-28)

> **Scope:** Assessment only — **NOT implemented**. Covers all four required environments: **Solana Mainnet (`solana`)**, **Solana Devnet (`solana-devnet`)**, **Robinhood Chain Mainnet (`4663`)**, and **Robinhood Chain Testnet (`46630`)**.

### Assessment Findings

| ID | Area | Severity | Affected Files | Current Behavior | Desired Behavior | Dependencies |
|---|---|---|---|---|---|---|
| **1B-01** | Portfolio EVM chain fallback & filtering | **P1** | `src/lib/services/portfolio.ts:53,59,77`, `src/features/portfolio/components/PortfolioClient.tsx:48-54` | Unknown EVM `chainId` (including `46630`) silently falls back to Ethereum mainnet (`"1"`). Selecting `robinhood` in UI mixes all EVM chains (`chainFamily === "evm"`). Zero ERC-20 or Token-2022 holdings. | Register `46630` (gated by env RPC) with fail-closed `unsupported` status instead of defaulting to `"1"`; filter portfolios strictly by explicit network/chainId. | `NETWORK_REGISTRY`, verified `46630` RPC |
| **1B-02** | Hardcoded RPC & explorer URLs outside registry | **P2** | `CreateTokenPanel.tsx:547`, `DevnetDbcSwapPanel.tsx:37`, `RobinhoodSwapPanel.tsx:74`, `authority-verifier.ts:292`, `launch-service.ts:220,224`, `devnet-dbc-terminal.ts:31`, `trading/config.ts:39,43`, `robinhood-rpc.ts:59` | 8 runtime files still embed raw `mainnet-beta`/`devnet`/`4663` RPC or Blockscout URLs instead of reading from `NETWORK_REGISTRY`. | Route all server and browser RPC/explorer resolution through centralized helpers backed by `NETWORK_REGISTRY`; add RPC fallback transport for Solana and browser wagmi. | None (pure refactor) |
| **1B-03** | Hardcoded `4663` & missing `46630` in wallet/UI/services | **P1** | `wagmi.ts`, `UnifiedWalletContext.tsx:24,66`, `CreateTokenPanel.tsx:249,539,543,1139`, `MyLaunchesPanel.tsx`, `SolanaLaunchpadClient.tsx`, `TokenProfileClient.tsx`, `RewardsClient.tsx`, `PayoutCertificateView.tsx`, `WalletProviders.tsx` | `wagmi.ts` registers only `4663` (no `46630` chain). `WalletProviders.tsx` hardcodes Solana `ConnectionProvider` to `mainnet-beta`. `CreateTokenPanel` and `UnifiedWalletContext` hardcode `4663` checks. `SolanaLaunchpadClient` lacks a `solana-devnet` filter. | Add explicit optional `robinhoodTestnet` chain entry to `wagmi` (when RPC configured), make Solana `ConnectionProvider` cluster-aware, and replace hardcoded `4663` UI checks with registry-driven network definitions. | Verified `46630` RPC & explorer URLs |
| **1B-04** | `resolveSolanaCluster` default to mainnet | **P2** | `src/lib/explorer.ts:15-19` | `getSolscan*Url` helpers still map `undefined`/unknown strings to `"mainnet-beta"` (`getExplorer*Url` already fails closed). | Require explicit `"solana"` or `"solana-devnet"` in callers or migrate call sites to `getExplorer*Url`. | Audit `getSolscan*Url` callers |
| **1B-05** | Missing `robinhood-testnet` (`46630`) in market engine, trading, launchpad & APIs | **P1** | `market-engine/types.ts` (`ChainNetworkId`), `market-engine/registry.ts`, `trading-evm/*`, `launchpad/types.ts`, `launchpad/robinhood-*.ts`, `api/markets/live/route.ts:11`, `api/markets/sync/route.ts:11`, `api/trade/*`, `api/launchpad/*` | `ChainNetworkId` excludes `robinhood-testnet`. `trading-evm` and `robinhood-*` services reject non-`4663`. `/api/markets/live` and `/sync` hardcode `z.literal("solana")`. `NetworkContext` / `GlobalChainSwitcher` have no testnet/environment switch. | Introduce parameterized EVM network/chainId resolution across `market-engine`, `trading-evm`, and `launchpad` (keeping production vs development strictly isolated in execution, fee ledger, and rewards). Remove `z.literal("solana")` where multichain applies. | Verified `46630` RPC, explorer, Uniswap v3/factory addresses |
| **1B-06** | `native_token_launch` case-sensitive unique index & unscoped lookups | **P1** | `drizzle/0007_safe_jigsaw.sql:20`, `schema.ts`, `robinhood-launchpad.ts:971`, `robinhood-bonding.ts:639`, `launch-service.ts:2747`, `unified-activity.ts:251`, `fee-ledger/index.ts:345`, `market-catalog.ts:766`, `launchpad/discovery.ts:309` | `native_token_launch_network_mint_uidx` is case-sensitive on `(network, token_mint_address)` — allowing duplicate mixed-case EVM rows. `robinhood-launchpad.ts:971` uses exact equality; `robinhood-bonding.ts:639` inserts raw event case; `syncSolanaBondingGraduation` (`launch-service.ts:2747`) omits `network` filter; `lower(...)` queries bypass the B-tree index. | Add `token_mint_address_normalized` column + unique `(network, token_mint_address_normalized)` index in a **future approved migration**; normalize all writes and scope `syncSolanaBondingGraduation` by `network`. | Explicit approval for new Drizzle migration (`0029+`, after `0028`) |
| **1B-07** | Solana-hardcoded SQL in shared `market-catalog.ts` | **P2** | `src/lib/services/market-catalog.ts:1161,1199,1263,1346,1926,1938,2031,2038` | 8 raw SQL functions hardcode `network = 'solana'` inside shared catalog/activity/feed queries. | Parameterize `network` cleanly and filter by explicit `NetworkId` (excluding development networks from production catalog surfaces unless requested). | 1B-05 |
| **1B-08** | Redundant defense-in-depth & env validation hardening | **P2** | `trader-overview.ts:767,810`, `trading/config.ts`, `trading-evm/config.ts`, `launch-service.ts`, `env.ts` | `trader-overview.ts` verified queries check `platformFeeLedger.network` without also filtering `solanaTradeExecution.network` / `evmTradeExecution.network`. `validateNetworkEnvironment()` is not yet wired into an explicit readiness check endpoint or startup diagnostic (optional). | Add explicit execution-table `network` predicates to `trader-overview.ts`; expose non-secret network readiness diagnostics for dev/ops without exposing URLs or secrets. | None |
| **1B-09** | Devnet/Testnet isolation in Launchpad & EVM paths | **P1** | `robinhood-launchpad.ts`, `robinhood-bonding.ts`, `launch-service.ts:1975-2025`, `unified-activity.ts` | `confirmRobinhoodTokenLaunch` and `confirmRobinhoodBondingLaunch` do not invoke `processConfirmedLaunchEffects` (and `robinhood-bonding.ts` skips activity logging). `reconcileSolanaLaunch` (`record_setup_fee`) is a no-op on Robinhood; `inspectAndPrepareLaunchRecovery` returns `recovery_blocked`. `SOLANA_DEVNET_TRADING_ENABLED` defaults **enabled** unless `"false"`. | Wire EVM launch confirmation/activity/recovery cleanly while keeping `robinhood-testnet` (`46630`) and `solana-devnet` strictly excluded from production `platform_fee_ledger` and production reward effects. Explicitly document `SOLANA_DEVNET_TRADING_ENABLED` default posture. | 1B-05, 1B-06 |
| **1B-10** | Schema & migration dependencies (`0028` + future `0029+`) | **P1** | `drizzle/0028_lowly_randall_flagg.sql`, `src/lib/db/schema.ts:863,1058`, `drizzle/*.sql` | Migration `0028` is committed but **unapplied** on Supabase (`0000`–`0027` live). `platform_fee_ledger` and `reward_payout_request` correctly restrict `network IN ('solana', 'robinhood')` (must remain production-only!). `native_token_launch.token_mint_address_normalized` does not exist yet. `evm_indexer_cursor` and separate reward ledgers do not exist yet. RLS is enabled externally on 42/42 Supabase tables but absent from `drizzle/*.sql`. | Keep `platform_fee_ledger` and `reward_payout_request` strictly production-only. Sequence migrations cleanly: (1) apply `0028` when approved; (2) `0029` adding `token_mint_address_normalized` (+ backfill & unique index) + explicit RLS policy hygiene; (3) later phase migrations for reward ledgers / finality / EVM indexer cursor. | Explicit Mendez approval before any migration |

### Proposed Phase 1B Implementation Sequence (Pending Approval — NOT Started)

1. **1B-A — Centralize RPC/explorer resolution & fix unsafe portfolio/explorer defaults (`1B-01` fallback fix, `1B-02`, `1B-04`, `1B-08`):** No migrations required; removes silent Ethereum `"1"` fallback in `portfolio.ts`, removes remaining raw RPC/explorer URLs, adds explicit `network` filters in `trader-overview.ts`, and adds Solana RPC fallback transport.
2. **1B-B — Cluster-aware wallet/network config for all 4 environments (`1B-03`, `1B-05` config layer):** Wire optional env-configured `robinhood-testnet` (`46630`) into `wagmi.ts`, `market-engine/types.ts`, and `portfolio.ts`, make Solana `ConnectionProvider` cluster-aware, and replace hardcoded `4663` UI checks — keeping Testnet disabled by default until real `46630` RPC/explorer endpoints are supplied.
3. **1B-C — Parameterize `market-catalog.ts` & launch lookup scoping (`1B-07`, `1B-06` code-side scoping):** Remove hardcoded `network = 'solana'` SQL in `market-catalog.ts`, scope `syncSolanaBondingGraduation` by `network`, normalize writes in `robinhood-bonding.ts` and lookup in `robinhood-launchpad.ts`.
4. **1B-D — Schema preparation (requires explicit approval; no prod apply yet):** Draft (or rehearse locally on PG17) `0029` for `native_token_launch.token_mint_address_normalized` + unique index, alongside sequencing plan for `0028`.
5. **1B-E — Testnet readiness verification gate:** Add automated tests verifying all 4 environments route independently with zero cross-chain or dev→prod contamination.

---

## Baseline Snapshot (Verified 2026-12-28)

| Field | Verified Value |
|---|---|
| Repository | `mendezbuilds/hafnir-gate` |
| Branch | `chore/baseline-2026-12-24` |
| `HEAD` commit | `c084e54a232d179a424219662f48dba1efc04b22` (`fix(build): exclude standalone hafnir-video subproject from root typecheck and lint`) |
| Latest Phase 2 commit | `2319e8589a22a89bd53d06dc029d861d4d77b4af` (`feat: add automated post-trade and launch recovery`) |
| Working tree (prior to this file) | Clean (`git status --short` empty) |
| Committed Drizzle migrations | 29 SQL files (`0000`–`0028`, `drizzle/meta/_journal.json` indices `0`–`28`) |
| Live Supabase (`ronsxozudnocicoewxcq`, Postgres `17.11.0.003`, `eu-west-1`) | **28 applied** (`0000`–`0027`, `max_created_at = 1798125283480`); **`0028` NOT applied** |
| Scheduled recovery cron (`vercel.json`) | Absent (**NOT activated**) |
| Trading feature flags | `SOLANA_TRADING_ENABLED` & `ROBINHOOD_TRADING_ENABLED` default to disabled (`false`) |
| Safe offline checks (2026-12-28) | `pnpm typecheck`: PASS (`0`) · `pnpm lint`: PASS (`0` errors, `27` warnings) · Offline Vitest: `103/104` files (`689` passed, `19` skipped, `0` failed) |

---

## Section 1 — Project Overview

**HAFNIR** (`hafnir-platform`, Next.js `16.4.6`, React `19.3.0`, TypeScript `5`, Drizzle ORM `0.45.4`, PostgreSQL `17` via `pg` / Supabase with `@neondatabase/serverless` fallback, Better Auth `1.7.29`, Tailwind CSS `4.3.3`, Wagmi `3.7.12` / Viem `2.58.8`, `@solana/web3.js` `3.2.1`, `@meteora-ag/dynamic-bonding-curve-sdk` `2.0.1`) is a non-custodial multichain trading, token-launch, and trader-progression ecosystem.

### Supported & Planned Networks
- **Solana Mainnet-Beta (`solana`)** — Core execution, discovery, Trenches, and Launchpad implemented; live mainnet trading canary pending and flags disabled.
- **Solana Devnet (`solana-devnet`)** — Launchpad (Meteora DBC + DAMM v2), bonding-curve swap terminal, and graduation detection implemented and partially live-tested on Devnet, with **critical isolation leaks** into real reward/Arena logic.
- **Robinhood Chain Mainnet (`robinhood`, Chain ID `4663` / `0x1237`)** — Spot router, ERC-20 launchpad, and bonding curve contracts implemented; **no live contracts deployed** (dry-run only).
- **Robinhood Chain Testnet (Chain ID `46630`)** — **NOT IMPLEMENTED.** Zero occurrences of `46630` exist anywhere in `src/`, `scripts/`, `foundry/`, or `docs/`.
- **Hyperliquid (`hyperliquid`)** — Read-only market discovery/orderbook/OHLCV adapter exists; **Perps UI and execution are deferred/unavailable**.

### Core Product Ecosystem
1. **Spots (`/assets`, `/trade`)** — Graduated/listed token discovery, charts, risk verification, and non-custodial swaps (Jupiter v6/Pump.fun/DAMM v2/DBC on Solana; Uniswap v3 via `HafnirUniswapV3FeeRouter` on Robinhood Chain).
2. **Trenches (`/trenches`)** — Early-stage bonding-curve token discovery, live activity tracking, curve progress, graduation detection, and quick inspection/trading. Currently **Solana-only**.
3. **Launchpad (`/launchpad`, `/create-token`, `/launchpad/my-launches`, `/launchpad/tokens/[network]/[address]`)** — Fixed-supply token creation via bonding curve or instant liquidity pool.
4. **Arena & Campaigns (`/arena`, `/competition`)** — Shared cross-chain trader progression ecosystem: daily/weekly missions, special quests, streaks, seasonal campaigns, leaderboards, XP, levels, badges, and achievements.
5. **Financial Reward Programs (4 strictly separate programs):**
   - **Trader Rewards** — Individual trader rewards ledger; **$25.00** minimum withdrawal; 0% HAFNIR payout fee.
   - **Creator Rewards** — **30%** of eligible trading fees generated by each individual HAFNIR-launched token, attributable to that token's creator (NOT 30% of all platform revenue).
   - **Referral Rewards** — **0.05%** of eligible referred trading volume, capped at **$5.00** per qualified referral, **$10,000.00** eligible-volume qualification threshold.
   - **Arena Rewards** — Mission/quest/campaign USDC rewards from funded pools, separate from Trader, Creator, and Referral Rewards.
6. **Portfolio, Trader & Identity (`/dashboard`, `/portfolio`, `/trader`, `/activity`, `/profile`, `/profile/[username]`, `/settings`)** — Unified account identity linking 0..N Solana and EVM wallets under one `userId`.

---

## Section 2 — Executive Status

HAFNIR has strong architectural foundations (non-custodial multi-wallet auth, server-verified transaction reconciliation, a unified `platform_fee_ledger`, a cross-chain `trade_attribution_snapshot` with Phase 2 lease-fenced recovery, solid Solidity contracts with Foundry fuzz/invariant/fork tests for the fee router, and 42/42 Supabase tables protected with RLS).

However, **the project is NOT ready for full multichain testing or mainnet release**:

1. **Robinhood Chain Testnet (`46630`) does not exist yet** — all EVM code hardcodes Mainnet `4663`.
2. **Zero EVM contracts are live-deployed** in repository artifacts (`broadcast/` and `foundry/cache/` contain dry-run simulations for `HafnirUniswapV3FeeRouter` on `4663` only).
3. **Solana Devnet is NOT isolated from real progression/rewards** — Devnet trades are valued in USD and passed to `processConfirmedTradeEffects`, and `retryPendingLaunchEffects` does not exclude `solana-devnet`.
4. **Two of the four financial reward programs do not exist yet** — **Trader Rewards** has no ledger/accrual; **Creator Rewards (30% fee share)** has zero implementation anywhere in `src/`.
5. **The two existing reward/Arena programs have critical bugs** — **Referrals** mark rewards `approved` from dollar 1 without checking the `$10,000` qualification threshold or wash-trade flags; **Rewards UI** filters for `source === "trader"` (always empty), blocking **all** payouts; **Arena quest claims** have a race condition and do not create payout requests; **UserProfileClient** crashes on confirmed creator launches due to an API contract mismatch.
6. **Trenches, live sync, webhook/event ingestion, token terminals, and ERC-20 portfolio balances are Solana-only.**
7. **Live database usage confirms early development stage:** Supabase holds `0` mainnet Solana trades, `0` Devnet trades, `0` EVM trades, `0` fee-ledger rows, `0` referral reward rows, `0` payout requests, `0` Arena quest completions, and `4` `solana-devnet` launches (`469` Solana market assets, `1` Robinhood market asset). Migration `0028` is **not** applied to Supabase.

---

## Section 3 — Complete Feature Inventory

### 3A. Core Platform & Infrastructure

| Feature | Status | Implemented | Missing / Gaps | Key Files & Migrations | Tests / Evidence | Blockers & Completion Criteria |
|---|---|---|---|---|---|---|
| **Auth (Email OTP, Google OAuth, Better Auth sessions)** | `COMPLETE & VERIFIED` | Passwordless Email OTP (`emailOTP`), Google OAuth, HTTP-only sessions (7d expiry, 5m cookie cache), trusted origins, DB-backed rate limits. Password auth intentionally disabled. | Live production Resend/OAuth smoke test not logged in repo. | `src/lib/auth/auth.ts`, `auth-client.ts`, `session.ts`, `origins.ts`, `otp-delivery.ts`, `src/app/api/auth/[...all]/route.ts`, `0000` | `session-and-route.test.ts`, `otp-delivery.test.ts`, `auth-views.test.tsx`, `validation.test.ts` (all pass offline 2026-12-28) | Live Resend/Google OAuth smoke test in target env. |
| **Account status & RBAC capabilities** | `COMPLETE & VERIFIED` | Live DB checks (`active`/`restricted`/`suspended`, `user`/`moderator`/`admin`, `canTrade`, `canCreateTokens`), admin guard (`requireAdminCapability`). | No admin moderation UI for suspending/restricting users. | `src/lib/auth/authorization.ts`, `0014` | `capabilities-authorization.test.ts`, `dbc-admin-auth.test.ts` (pass offline) | Optional admin moderation UI (P3). |
| **Wallet auth & multi-wallet linking (SIWS/SIWE)** | `COMPLETE & VERIFIED` | Atomic single-use nonces (5m TTL), Ed25519 (Solana) + EIP-191 (EVM) signature checks, unique `(chainFamily, addressNormalized)`, primary-per-family index, safe unlink preventing lockout. | `message.ts` labels all EVM chains `"Ethereum"`. `ConnectionProvider` hardcoded to Solana mainnet. | `src/lib/wallet/*`, `src/features/wallet/*`, `src/app/api/profile/wallets/*`, `0001`, `0013` | `wallet-auth.test.ts`, `connect-wallet-modal.test.tsx`, `global-wallet-state.test.tsx` (pass offline) | Add `46630` chain support + cluster-aware Solana `ConnectionProvider` + chain-accurate SIWE label. |
| **Trader identity & public profiles** | `PARTIALLY IMPLEMENTED` | Usernames, bio/socials, privacy toggles (`showArenaStats`, `showLaunchpadHistory`, `showActivityHistory`), `/api/profile/[username]/{trader,creator,arena}`. | **CRITICAL:** `UserProfileClient.tsx` expects `tokenAddress`, `id`, `totalVolumeUsd` while `profile-read.ts` returns `tokenMintAddress`, `launchId`, `byNetwork` → runtime `TypeError` on creator launches. No XP history endpoint. | `src/lib/services/profile-read.ts`, `src/features/profile/components/UserProfileClient.tsx`, `src/app/api/profile/*`, `0014`, `0026` | `profile-route.test.ts`, `trader-creator-profile.test.ts` (mocked backend only — **UI contract mismatch untested**) | Align `UserProfileClient.tsx` with `profile-read.ts` + add component tests. |
| **Database architecture & RLS** | `PARTIALLY IMPLEMENTED` | 40 Drizzle tables + 2 legacy Supabase tables (`waitlist`, `waitlist_backup`). All **42/42** `public` tables verified `rowsecurity = true`, `policy_count = 0` on live Supabase (deny-by-default for PostgREST). | RLS is **not** codified in `drizzle/*.sql` (applied externally). `0028` unapplied on Supabase. `src/lib/db/index.ts` uses `ssl: { rejectUnauthorized: false }` for remote `pg`. Legacy `waitlist`/`waitlist_backup` absent from `schema.ts`. | `src/lib/db/schema.ts`, `src/lib/db/index.ts`, `drizzle/0000`–`0028` | Live read-only Supabase SQL check (2026-12-28) | Codify RLS policies/enablement in Drizzle SQL; apply `0028` when approved; clean up `rejectUnauthorized` & legacy tables. |
| **API architecture & rate limiting** | `PARTIALLY IMPLEMENTED` | 73 route handlers under `src/app/api/`. Distributed Postgres `rate_limit` fails closed (`503`). | `GET /api/trade/status?network=solana` has **no** rate limit (unlike `robinhood`). Solana `quote`/`prepare`/`confirm` return unsanitized `result.error`. `/api/markets/live` and `/sync` hardcode `z.literal("solana")`. | `src/lib/services/rate-limit/*`, `src/lib/services/trading/rate-limit.ts`, `src/app/api/**` | `trade-routes.test.ts`, `milestone-3-1-financial-integrity.test.ts` (pass offline) | Add rate limit on Solana status, sanitize Solana route errors, remove `z.literal("solana")` gates. |
| **Background workers & post-trade/launch recovery** | `PARTIALLY IMPLEMENTED` | Phase 2 durable state machine (`unified-activity.ts`) with atomic worker leases, owner fencing, `SET LOCAL lock_timeout`, deterministic lock order, poison-pill cap, LRU ordering, backfill reserve, authenticated `/api/internal/post-trade-recovery` (`CRON_SECRET`, timing-safe compare, rejects query secrets). | (1) Migration `0028` not applied to Supabase; (2) No `vercel.json` cron active; (3) `classifyTradeMarketContext` is EVM case-sensitive; (4) Unvalued USD trades permanently dropped; (5) `solana-devnet` not excluded from effects/backfill; (6) Robinhood launch confirms do not invoke `processConfirmedLaunchEffects`. | `src/lib/services/unified-activity.ts`, `src/app/api/internal/post-trade-recovery/route.ts`, `docs/post-trade-recovery-runbook.md`, `0027`, `0028` | `route.test.ts` (passes offline); `post-trade-reliability.integration.test.ts` (**19 skipped** offline; previously tested on local PG17 per commit `2319e85`) | Fix 4 bugs above, apply `0028` when approved, configure scheduler, run cross-chain PG17 tests. |
| **Email notifications (Resend)** | `IMPLEMENTED, NOT VERIFIED` | Branded HTML/text templates: email verification, password reset/changed, OTP, payout eligibility (`$25`), requested, processing, settled, failed. | Live Resend delivery unverified in repo. `syncEligibilityNotificationCycle` checks `$25` while referral payout balance uses `$5`. | `src/lib/email/resend.ts`, `src/lib/email/templates.ts`, `src/lib/services/rewards/service.ts` | `templates.test.ts`, `otp-delivery.test.ts` (pass offline, mocked) | Reconcile `$5` vs `$25` threshold copy; run staging Resend smoke test. |
| **Admin functionality** | `PARTIALLY IMPLEMENTED` | Admin auth (`requireAdminSession`/`requireAdminCapability`), Devnet DBC PoolConfig UI (`/admin/dbc-devnet-config`), DBC/DAMM v2 revenue API (`/api/admin/dbc-revenue`), Mainnet Treasury WSOL ATA ceremony UI (`/admin/treasury-ata`, Solflare Universal Links). | No admin UI for DBC revenue claims, Arena campaign management/settlement, payout settlement (`processing` → `paid`), Robinhood operations, or user moderation. | `src/app/admin/*`, `src/app/api/admin/*`, `src/lib/services/treasury-ata/*`, `0019`, `0024` | `dbc-admin-auth.test.ts`, `dbc-devnet-config-page.test.tsx`, 4 `treasury-ata` security tests (pass offline) | Build ops workflows for payout settlement & campaign management as rewards activate. |
| **Observability & health checks** | `PARTIALLY IMPLEMENTED` | Lightweight `GET /api/markets/health` (declarative registry only — does **not** probe actual RPC/DB/feed liveness), structured JSON logs in webhook & recovery endpoints, `sanitizeErrorMessage`. | No real RPC/DB/external-feed health probes, no error-tracking/alerting integration (e.g., Sentry/OTel), no recovery lag dashboard, `Sidebar.tsx` hardcodes `"All Systems Online · v3"`. | `src/app/api/markets/health/route.ts`, `src/app/api/internal/post-trade-recovery/route.ts`, `src/components/layout/Sidebar.tsx` | Tested indirectly via `global-network.test.tsx` | Add real liveness/readiness probes, alerting, and remove hardcoded status copy. |
| **Environment validation & config** | `PARTIALLY IMPLEMENTED` | Zod validation for DB, Better Auth, OAuth, Resend, rate limits, `CRON_SECRET`, `POST_TRADE_*` in `src/lib/env.ts`. | 11+ chain/RPC/trading/launchpad env vars read directly from `process.env`, undocumented in `.env.example`, and absent from `env.ts`. | `src/lib/env.ts`, `.env.example` | No dedicated `env.ts` validation test | Centralize & validate all chain, RPC, contract, and fee-recipient env vars. |

---

### 3B. Trading, Launchpad, Markets & Ecosystem Matrix (Summary)

*Detailed per-network breakdowns follow in Sections 4–7.*

| Area | Solana Mainnet | Solana Devnet | Robinhood Mainnet (`4663`) | Robinhood Testnet (`46630`) |
|---|---|---|---|---|
| Wallet Connect & Auth | `COMPLETE & VERIFIED` (offline) | `PARTIALLY IMPLEMENTED` | `COMPLETE & VERIFIED` (offline) | `NOT IMPLEMENTED` |
| Spot Trading Backend | `IMPLEMENTED, NOT VERIFIED` (flag `false`) | `PARTIALLY IMPLEMENTED` (DBC/DAMM v2) | `BLOCKED` (router undeployed) | `NOT IMPLEMENTED` |
| Bonding Curve Trading | `IMPLEMENTED, NOT VERIFIED` (Pump.fun / DBC) | `IMPLEMENTED, NOT VERIFIED` (live CILA quote) | `NOT IMPLEMENTED` (ABI unused) | `NOT IMPLEMENTED` |
| Launchpad (Bonding Curve) | `BLOCKED` (125 bps config unverified) | `IMPLEMENTED, NOT VERIFIED` (4 DB rows) | `BLOCKED` (factory undeployed) | `NOT IMPLEMENTED` |
| Launchpad (Instant Pool) | `IMPLEMENTED, NOT VERIFIED` (DAMM v2) | `IMPLEMENTED, NOT VERIFIED` (DAMM v2) | `BLOCKED` (no live deploy/recovery) | `NOT IMPLEMENTED` |
| Launch Recovery & Reconcile | `COMPLETE & VERIFIED` (offline) | `COMPLETE & VERIFIED` (offline) | `NOT IMPLEMENTED` (`recovery_blocked`) | `NOT IMPLEMENTED` |
| Trenches | `COMPLETE & VERIFIED` (offline) | `NOT IMPLEMENTED` | `NOT IMPLEMENTED` (UI blocked) | `NOT IMPLEMENTED` |
| Event Ingestion / Indexing | `COMPLETE & VERIFIED` (Helius adapter) | `NOT IMPLEMENTED` | `NOT IMPLEMENTED` (0 callers) | `NOT IMPLEMENTED` |
| Token Terminal / Trade Tape | `COMPLETE & VERIFIED` (offline) | `PARTIALLY IMPLEMENTED` (DBC only) | `NOT IMPLEMENTED` | `NOT IMPLEMENTED` |
| Token Balances (Portfolio) | `PARTIALLY IMPLEMENTED` (no Token-2022) | `PARTIALLY IMPLEMENTED` | `PARTIALLY IMPLEMENTED` (no ERC-20) | `NOT IMPLEMENTED` |
| Post-Trade Reliability | `COMPLETE & VERIFIED` (offline; PG17 prev.) | `BLOCKED` (leaks into real rewards) | `PARTIALLY IMPLEMENTED` (casing/reorg bugs) | `NOT IMPLEMENTED` |
| Fee Ledger (`platform_fee_ledger`) | `IMPLEMENTED, NOT VERIFIED` (0 rows) | `NOT APPLICABLE` (excluded by check) | `IMPLEMENTED, NOT VERIFIED` (0 rows) | `NOT APPLICABLE` |
| Perps / Hyperliquid | `NOT APPLICABLE` | `NOT APPLICABLE` | `NOT APPLICABLE` | `NOT APPLICABLE` |

*(Perps / Hyperliquid across ecosystem: `UI ONLY` / read-only discovery adapter — explicitly deferred.)*

---

## Section 4 — Solana Status (Mainnet vs Devnet)

### 4A. Solana Mainnet (`solana`)
- **Wallet & Auth:** `COMPLETE & VERIFIED` (offline) — Ed25519 SIWS, multi-wallet linking, `ConnectionProvider` uses `NEXT_PUBLIC_SOLANA_RPC_URL` (`mainnet-beta`).
- **Treasury Custody:** `COMPLETE & VERIFIED` (per [docs/solana-e3-runbook.md](file:///c:/Users/USER/Desktop/Hafnir%20Gate/docs/solana-e3-runbook.md)) — Treasury `4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ`, WSOL ATA `A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS`, finalized tx `2jie3EiS5FPVuBGbV4sU2ZCPchkhR6ffAKKXLiWNrfntyPptDDc47pzMpy6ugkWRGadeqBKiKquhEa8Pspv8FWBo` (slot `480967849`). *(Production hosting secret sync must still be verified prior to release.)*
- **Spot Trading (Jupiter v6):** `IMPLEMENTED, NOT VERIFIED` — `jupiter-execution.ts` + `fee-reconciliation.ts` enforce Security Blockers 1–6 (`preparedMessageHash`, `swapMode`/`feeMint`/`feeAccount`, inflow/outflow conservation, program allowlist, Token-2022 withheld-fee trap check, `CloseAccount` rent validation). 100 bps WSOL BUY fee-denomination fix implemented. **Blocked from live verification** by unfunded trader wallet (`>= 0.025 SOL` required) and disabled `SOLANA_TRADING_ENABLED`.
- **Pump.fun Bonding Curve Trading:** `IMPLEMENTED, NOT VERIFIED` — `pumpfun-execution.ts`, 100 bps HAFNIR fee via `SystemProgram.transfer`, explicit SOL & SPL balance checks.
- **Launchpad — Meteora DBC:** `BLOCKED` — `meteora-dbc-config.ts` targets **125 bps gross** (`100 bps HAFNIR / 25 bps Meteora`), fixed `1,000,000,000` supply, `9` decimals, `80%` curve / `20%` DAMM v2, `85 SOL` graduation, `50%/50%` permanently locked LP, `creatorTradingFeePercentage = 0`, legacy 100 bps config `hkseGcdsG1XwkYrgYcfYPfHcm7Bt5K5PmSMm1PtgpHQ` rejected. `scripts/init-mainnet-dbc-config.ts` exists, **but no repository artifact proves the new 125 bps mainnet `PoolConfig` is initialized on-chain.**
- **Launchpad — Meteora DAMM v2 Instant Pool:** `IMPLEMENTED, NOT VERIFIED` — `launch-service.ts` builds mint/revoke/metadata + `initialize_customizable_pool` + optional creator buy (`minimumAmountOut: BigInt(1)` — **no real slippage protection**). Legacy Raydium CPMM builders still remain in `solana-instructions.ts` and `confirmSolanaTokenLaunch`.
- **DBC Revenue & Graduation:** `IMPLEMENTED, NOT VERIFIED` — `dbc-revenue.ts` handles partner fee claim, DAMM v2 locked LP position fee claim, leftover withdrawal, and `prepare_migrate`. `syncHafnirDbcGraduationsBatch` detects migration and upserts DAMM v2 pool. Mainnet live claims unverified (`0` rows in `dbc_revenue_claim`).
- **Trenches, Discovery, Terminal & Helius Ingestion:** `IMPLEMENTED, NOT VERIFIED` (code tested offline; `469` Solana assets in Supabase). Fetches `trending_pools` + `new_pools`, multi-DEX discovery, Pump.fun curve enrichment, DexScreener 24h activity, Helius enhanced/raw webhook adapter (`POST /api/markets/ingest/webhook`). **Bugs:** (1) `external-discovery.ts` writes activity cache with `"solana:"` instead of `"spot:solana:"` (cache miss on every read); (2) `market-catalog.ts:777` uses `lower()` on case-sensitive Solana mints; (3) `listGraduationTimestampsByMint` omits `network` filter; (4) `risk-engine.ts` status strings diverge from `market-catalog.ts` enums.
- **Portfolio:** `PARTIALLY IMPLEMENTED` — Fetches native SOL + legacy SPL (`Tokenkeg...`), **missing Token-2022 balances**.
- **RPC & Fallback:** `PARTIALLY IMPLEMENTED` — Single URL only (`SOLANA_RPC_URL` / `NEXT_PUBLIC_SOLANA_RPC_URL`); **no fallback transport**.
- **Finality & Reconciliation:** `PARTIALLY IMPLEMENTED` — Uses `commitment: "confirmed"` (not `"finalized"`). `fee-reconciliation.ts:3505-3512` would mislabel future fee-bearing mainnet DAMM v2 trades as `venue: "jupiter"`.
- **Database reality (Supabase):** `0` mainnet trades, `0` mainnet launches, `0` fee ledger rows, `469` `market_asset` rows.

### 4B. Solana Devnet (`solana-devnet`)
- **Launchpad (Meteora DBC + DAMM v2):** `IMPLEMENTED, NOT VERIFIED` — **4 `solana-devnet` rows** exist in Supabase `native_token_launch`. Devnet fee claimer defaults to `3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF` (isolated from mainnet). Admin config UI exists at `/admin/dbc-devnet-config`.
- **DBC Bonding Curve Terminal & Trading:** `IMPLEMENTED, NOT VERIFIED` — `devnet-dbc-terminal.ts`, `meteora-dbc-execution.ts`, `/api/trade/devnet-dbc/*` implemented; `devnet-terminal.test.ts` contains a live Devnet RPC check against a CILA pool (excluded from offline run). Flag `SOLANA_DEVNET_TRADING_ENABLED` defaults **enabled** unless set `"false"`.
- **DAMM v2 Graduated Devnet Trading:** `IMPLEMENTED, NOT VERIFIED` — `meteora-damm-v2-execution.ts` uses CLMM Q64.64 math, `hafnirFeeBps: 0` (pool fee only).
- **Network Switching in UI:** `PARTIALLY IMPLEMENTED` — `ConnectWalletModal` retries SIWS on `solana:devnet` on chain mismatch, **but** `WalletProviders.tsx` hardcodes `ConnectionProvider` to `mainnet-beta`. `SolanaLaunchpadClient.tsx` has no `solana-devnet` filter option. `markSolanaTradeFailed` (`fee-reconciliation.ts:3956-3968`) hardcodes `network: "solana"` in activity metadata (`isDevnetTrade` unused — flagged by ESLint warning line `3839`).
- **CRITICAL Isolation Leak (P0):** `solana-devnet` trades still compute mainnet `tradeUsdAmount` (`fee-reconciliation.ts:3452-3480`), `isTradeEligibleForPostTradeEffects` (`:2783-2791`) does **not** exclude `solana-devnet`, `resolveTrustedFeeAttribution` receives hardcoded `network: "solana"` (`:3499`), and `retryPendingLaunchEffects` (`unified-activity.ts:1510-1545`) does **not** exclude `solana-devnet`. **Running Devnet trade/launch tests can contaminate real Arena points, XP, achievements, and referrals.**
- **Database reality (Supabase):** `0` devnet trades, `4` devnet launches.

---

## Section 5 — Robinhood Chain Status (Mainnet `4663` vs Testnet `46630`)

### 5A. Robinhood Chain Mainnet (`robinhood`, Chain ID `4663` / `0x1237`)
- **Wallet & SIWE Auth:** `COMPLETE & VERIFIED` (offline) — Configured in `wagmi.ts` and `chains.ts`; explicit user-triggered chain switch via `switch-evm-chain.ts`.
- **Network Config & RPC:** `PARTIALLY IMPLEMENTED` — Server has `viem` `fallback([ROBINHOOD_RPC_URL, ROBINHOOD_RPC_FALLBACK_URL])`. Browser wagmi has single URL only. `ROBINHOOD_CHAIN_ID`, `DEFAULT_ROBINHOOD_RPC_URL`, and Uniswap v3 addresses are duplicated across `robinhood-rpc.ts`, `trading-evm/types.ts`, `trading-evm/config.ts`, `robinhood-launchpad.ts`, and `UnifiedWalletContext.tsx`.
- **Spot Trading (`HafnirUniswapV3FeeRouter.sol`):** `BLOCKED` — Stateless, zero-admin Solidity `^0.8.24` contract (100 bps ETH fee, reentrancy guard, rejects fee-on-transfer, no-return ERC-20 safe). **31 Foundry tests** exist (incl. fuzz, invariant, and 3 fork tests on `4663`), plus `quoter.ts`, `execution.ts`, `reconciliation.ts`. **Blocker:** NOT deployed anywhere (`broadcast/` and `foundry/cache/` contain **dry-run only** artifacts for `4663`); Safe multisig treasury verification pending; `ROBINHOOD_TRADING_ENABLED` defaults `false`. Minor gaps: no explicit ETH/ERC-20 balance check in `prepareRobinhoodTrade`, skips sell simulation when approval tx is needed.
- **Launchpad — Instant Pool (`HafnirFixedSupplyERC20.sol` + Uni v3):** `BLOCKED` — Contract implemented (immutable fixed supply, no mint/burn/pause/owner, `evmVersion: paris` compiled artifact). `robinhood-launchpad.ts` builds 4–5 txs ($1 fee, deploy, approve, Uni v3 `multicall` mint to creator, optional initial buy via Fee Router). **Gaps:** fragile `nonce + 1` address prediction; no `creationFeeTxHash` app-level `23505` handling; LP NFT sent to creator (not locked/burned); **does not call `processConfirmedLaunchEffects`**; no Foundry tests for `HafnirFixedSupplyERC20.sol`.
- **Launchpad — Bonding Curve (`HafnirBondingCurve.sol`):** `PARTIALLY IMPLEMENTED` & `BLOCKED` — Contains `HafnirCurveToken` (18 dec), `HafnirBondingCurvePool` (100 bps buy/sell fee, 80/20 split, permanent LP burn to `0x...dEaD`), and `HafnirBondingCurveFactory`. `robinhood-bonding.ts` + `scripts/deploy-robinhood-bonding-factory.ts` exist, **but:**
  - **Undeployed** (no broadcast artifact, no Foundry deploy script, no Foundry tests, no runbook section).
  - **Contract bugs:** `_graduate()` sets `amount0Min: 1, amount1Min: 1` (zero slippage protection); `_computeSqrtPriceX96` truncates bottom 32 bits of X96 precision; no empty `name`/`symbol` or exact `totalSupply` validation.
  - **Confirm bugs:** `confirmRobinhoodBondingLaunch` does not check `log.address === factoryCfg.address`, `curveTx.value` vs `initialBuyAmount`, or `created.args`; skips `recordIdempotentPlatformActivity` and `processConfirmedLaunchEffects`.
  - **Unwired graduation:** `syncRobinhoodBondingGraduation` has **zero runtime callers** and never upserts the graduated Uniswap v3 pool.
  - **No pre-graduation trading:** `HAFNIR_BONDING_POOL_ABI` is unused outside `robinhood-bonding.ts` and tests.
- **Launch Recovery & Reconciliation:** `NOT IMPLEMENTED` — `reconcileSolanaLaunch` (`record_setup_fee`) is a silent no-op for `robinhood`; `inspectAndPrepareLaunchRecovery` returns `recovery_blocked`.
- **Discovery, Trenches, Event Ingestion & Terminal:** `NOT IMPLEMENTED` / `PARTIALLY IMPLEMENTED` — CoinGecko Onchain `trending_pools` only (no `new_pools`, no multi-DEX scan, no factory log indexing). `ROBINHOOD_DEX_FACTORY_EVENTS` has **zero callers**. `MARKET_ECOSYSTEMS.robinhood` omits `"trenches"` and `"bonding_curve"`. `/api/markets/live` and `/sync` reject Robinhood. No `/api/markets/terminal/robinhood/*`. `getPublicLaunchTokenProfile` assumes Uni v3 even for bonding-curve tokens. `risk-engine.ts` leaks `"Jupiter"` text.
- **Portfolio & ERC-20 Balances:** `PARTIALLY IMPLEMENTED` — Native ETH across 6 EVM chains; **zero ERC-20 holdings** (`PortfolioClient.tsx` hardcodes `[]`). Selecting `robinhood` mixes all EVM chains (`w.chainFamily === "evm"`).
- **Confirmation & Finality:** `PARTIALLY IMPLEMENTED` — Accepts 1-confirmation receipts; **no confirmation depth, `safe`/`finalized` tag, or reorg rollback**.
- **Contract Verification:** `PARTIALLY IMPLEMENTED` — Blockscout verification documented for `HafnirUniswapV3FeeRouter` only.
- **Database reality (Supabase):** `0` EVM trades, `0` Robinhood launches, `1` `market_asset` row.

### 5B. Robinhood Chain Testnet (Chain ID `46630`)
- **Overall Status:** `NOT IMPLEMENTED` across **every** subsystem.
- Verified via full repository regex scan: **zero references to `46630`** in `src/`, `scripts/`, `foundry/`, or `docs/`.
- **Not testnet-ready.** Requires centralized chain config (`robinhood-testnet`), RPC + fallback, Blockscout explorer URL, wagmi chain definition, DB network/check-constraint isolation, Uniswap v3 availability verification on `46630`, contract deployment & verification, bonding-curve trading wiring, launch recovery, and EVM event indexing before testnet E2E testing can begin.

---

## Section 6 — Arena & Campaigns

Arena is designed as a **shared cross-chain ecosystem** keyed by `userId` (aggregating multiple Solana + EVM wallets under one trader identity).

| Feature | Status | Implemented | Missing / Issues | Key Files |
|---|---|---|---|---|
| **Daily missions (max 450 base pts)** | `PARTIALLY IMPLEMENTED` | `daily_spots_500` (100), `daily_bonding_500` (100), `daily_graduated_500` (100), `daily_creator_token_trade` (150) via `recordArenaTradeProgress`. | Affected by EVM case-sensitivity bug in `classifyTradeMarketContext` (may misclassify Robinhood launches as `spots`) and unvalued-USD trade drop bug. | `src/lib/services/arena/config.ts`, `service.ts`, `unified-activity.ts` |
| **Weekly missions (max 1,800 base pts)** | `PARTIALLY IMPLEMENTED` | `weekly_spots_4000` (400), `weekly_bonding_4000` (400), `weekly_graduated_4000` (400), `weekly_launchpad_10_trades` (600). | Same EVM casing + unvalued-USD drop + Devnet leak bugs. | `arena/config.ts`, `arena/service.ts` |
| **Special quests** | `PARTIALLY IMPLEMENTED` | 4 quests (`quest_token_creation`, `quest_spots_20k`, `quest_graduated_15k`, `quest_spots_10k`). | **ALL 4 unconfigured/unfunded** (`economicsStatus: "unconfigured"`, `usdcRewardUsd: null`, `fundedPoolActive: false`). **Race condition** in `claim/route.ts` (no txn/conditional `WHERE`). Claim does **not** create `reward_payout_request`. `ArenaRoomClient.tsx` links graduated quest to `/trenches` instead of `/assets`. | `arena/config.ts`, `src/app/api/arena/quests/[slug]/claim/route.ts`, `ArenaRoomClient.tsx` |
| **Streaks** | `PARTIALLY IMPLEMENTED` | UTC daily streak tracking (`arena_streak`), safe against backfilled-trade regression. | Milestones 3/7/14/30d have `bonusPoints: null` (`unconfigured`); **streak bonus points are never awarded**. | `arena/config.ts`, `arena/service.ts` |
| **Seasonal campaigns & prize pools** | `PARTIALLY IMPLEMENTED` | Single hardcoded seed `camp_season_1` (`season-1-genesis`, `2026-12-01` → `2027-03-31`, `unconfigured`, `prizePoolUsd: null`). `ensureArenaSeeds` runs writes inside GET handlers. | No winner determination, snapshot freeze, eligibility audit, funded USDC pool ledger, or distribution/settlement pipeline. | `arena/service.ts`, `src/app/api/arena/*`, `0025` |
| **Arena points leaderboards** | `IMPLEMENTED, NOT VERIFIED` | Daily, weekly, seasonal points leaderboards (`arena_points_ledger`). | Live data empty (`0` rows). Separate from volume-based competition leaderboards. | `arena/service.ts`, `src/app/api/arena/leaderboards/route.ts` |
| **Volume competitions & wash-trade detection** | `PARTIALLY IMPLEMENTED` | 5 rolling 30d competitions (`all-markets`, `spots`, `trenches`, `solana`, `robinhood`), all `not_configured`. Wash-trade heuristics (`self_trade_creator_token`, `rapid_round_trip_wash`, `high_frequency_repeat_pattern`, `abnormal_volume_spike`). | Economics unconfigured; **wash-trade detection is NOT wired into Referral accrual**. | `src/lib/services/leaderboard.ts`, `src/app/api/competitions/*`, `CompetitionClient.tsx` |
| **XP, levels & achievements/badges** | `PARTIALLY IMPLEMENTED` | 25 XP/trade + 1 XP/$100, 150 XP/launch, 100 XP/mission; curve `round(250 * level^1.5)`; 7 default achievements. | **BUG:** `evaluateAchievementsForUser` (`progression/service.ts:148-151`) counts **unconfirmed** launches toward `first_launch` (+200 XP). No user-facing XP/progression history endpoint. | `src/lib/services/progression/service.ts`, `arena/config.ts`, `0025`, `0026` |
| **Cross-chain identity & idempotency** | `PARTIALLY IMPLEMENTED` | Keyed by `userId`, `executionKey = "${chainFamily}:${executionId}"`, lease + owner fencing + per-stage completion timestamps. | Broken by: (1) Devnet leak, (2) EVM casing in `classifyTradeMarketContext`, (3) unvalued-USD silent drop, (4) no reorg reversal. | `src/lib/services/unified-activity.ts`, `0027`, `0028` |

---

## Section 7 — Financial Reward Systems (Strictly Separate)

> **Economic Separation Rule:** Trader Rewards, Creator Rewards, Referral Rewards, and Arena Rewards are four distinct economic systems and must never be conflated.

### 7.1 Trader Rewards (`$25.00` min withdrawal)
- **Status:** `NOT IMPLEMENTED`
- **What exists:** Generic constants `MINIMUM_PAYOUT_USD = "25.00"` (`25e8`) and `PLATFORM_PAYOUT_FEE_PCT = 0` in `src/lib/services/rewards/types.ts`, plus generic `reward_payout_request` / `reward_payout_event` / `reward_payout_certificate` tables (`0018`).
- **What is missing:** No `trader_rewards_ledger`, no cashback/trader-reward accrual logic, no payout settlement runner (`recordPayoutStateTransition` has zero callers outside tests), `settlementStatus.operational` is hardcoded `false`. `trader-overview.ts:703-708` explicitly returns `rewards: { status: "unavailable" }`. `rewards/service.ts` reads **only** `referralRewardLedger`.
- **Contradiction:** `syncEligibilityNotificationCycle` (`rewards/service.ts:154`) notifies users at `$25.00`, while `computeRewardBalancesFromRows` (`:138`) uses `$5.00` (referral minimum).

### 7.2 Creator Rewards (`30%` of eligible trading fees from each HAFNIR-launched token)
- **Status:** `NOT IMPLEMENTED`
- **Exact policy:** 30% of eligible trading fees generated by each individual HAFNIR-launched token, attributed to that specific token's creator (**not** 30% of total HAFNIR platform revenue).
- **What exists:** `platform_fee_ledger` resolves `creatorUserId` and `creatorWallet` for both Solana and Robinhood (`fee-ledger/index.ts:309-396`, verifying `walletIdentity` ownership).
- **What is missing:** **Zero `30%` / `0.30` / `3000 bps` calculation anywhere in `src/`.** No `creator_rewards_ledger`, no accrual job, no creator claim/payout flow, and `getExcludedCreatorFinancialAggregates()` (`financial-aggregates.ts:624-651`) returns `status: "excluded"` with `null` fee figures. Note: Meteora DBC on-chain `creatorTradingFeePercentage = 0` (meaning creator rewards must be accounted server-side from HAFNIR's 100 bps fee share, unless contract economics change — do not alter without Mendez approval).

### 7.3 Referral Rewards (`0.05%` volume · `$5.00` max · `$10,000` threshold)
- **Status:** `PARTIALLY IMPLEMENTED`
- **Verified constants (`src/lib/services/referrals.ts:23-29`):**
  - `REFERRAL_THRESHOLD_USD = "10000.00000000"` (`$10,000`)
  - `REFERRAL_RATE_BPS = 5n` (`0.05%`)
  - `REFERRAL_MAX_REWARD_USD = "5.00000000"` (`$5.00` cap per referred user)
  - `REFERRAL_WITHDRAWAL_THRESHOLD_USD = "5.00"` (DB check constraint in `0025` allows `$5.00` for `payout_source = 'referral'`, `$25.00` otherwise)
  - `NEW_USER_ATTRIBUTION_WINDOW_MS = 3600000` (1 hour)
  - Formula: `min((volume * 5n) / 10000n, 5 * 1e8)`
- **Cross-chain:** `accrueReferralForConfirmedTrade` is invoked by `unified-activity.ts` for both Solana and Robinhood confirmed trades after `attributedAt`.
- **Critical flaws:**
  1. **Premature approval:** Sets `rewardStatus: "approved"` from dollar 1, even while `qualificationStatus` remains `"in_progress"` until `$10,000`.
  2. **Zero anti-abuse integration:** Never calls `detectSuspiciousPatternsForUser` (`leaderboard.ts`), so wash-traded volume can immediately become `approved` and withdrawable.
  3. **No working UI payout path:** `RewardsClient.tsx` filters for `r.source === "trader"` (permanently empty, disabling payout submission), labels Referrals `"Awaiting Economics"`, and `ReferralsClient.tsx` has no payout button.
  4. **Devnet leak:** `solana-devnet` trades are not excluded before calling `unified-activity.ts`.

### 7.4 Arena Rewards (missions, quests, campaigns, funded USDC)
- **Status:** `PARTIALLY IMPLEMENTED` (points only; USDC unfunded)
- **What exists:** Mission points (`arena_points_ledger`), quest completion table (`arena_quest_completion`), campaign table (`arena_campaign`).
- **What is missing:** All 4 special quests & Season 1 campaign are `unconfigured` / `fundedPoolActive: false` / `null` USDC rewards; no funded pool ledger, winner selection, snapshot freeze, or distribution pipeline; `claim/route.ts` has a race condition and is disconnected from `reward_payout_request`.

### 7.5 Fee Structure & Platform Economics Audit

| Fee / Flow | Configured Value in Code | Target / Expected | Match? | Notes |
|---|---|---|---|---|
| Solana Spot / Pump.fun fee | `100 bps` (`1.00%`) | `1.00%` | Yes | `HAFNIR_TRENCHES_FEE_BPS = 100` (`trading/types.ts`). |
| Solana Meteora DBC fee (Devnet & Mainnet) | `125 bps` gross (`cliffFeeNumerator = 12_500_000`) | `1.00%` HAFNIR + `0.25%` Meteora = `1.25%` | Yes | Verified in `meteora-dbc-config.ts:24-28`; legacy 100 bps config rejected. Mainnet `PoolConfig` init unverified on-chain. |
| Solana DAMM v2 Devnet swap fee | `hafnirFeeBps: 0` (25 bps pool fee) | Pool fee only on Devnet | Yes | Mainnet fee-bearing DAMM v2 venue label bug in `fee-reconciliation.ts:3505`. |
| Robinhood Uni v3 Spot fee | `100 bps` (`1.00%`) | `1.00%` | Yes | `HAFNIR_EVM_FEE_BPS = 100` & `FEE_BPS = 100` in Solidity. Undeployed. |
| Robinhood Bonding Curve fee | `100 bps` (`1.00%`) buy & sell | `1.00%` | Yes | In `HafnirBondingCurve.sol`. Undeployed. |
| Token creation fee (Solana & Robinhood) | `$1.00 USD` equivalent (5% confirm tolerance) | `$1.00` | Yes | Live SOL/ETH price (<5 min staleness check). |
| Platform payout fee | `0%` | `0%` | Yes | Enforced by DB check constraint `platform_fee_usd = 0`. |
| Creator fee share | **Missing** | `30%` of token's eligible fees | **No** | Not implemented anywhere in `src/`. |
| Referral rate / cap / threshold | `0.05%` / `$5.00` / `$10,000` | `0.05%` / `$5.00` / `$10,000` | Yes (formula) | **No** on gating (`approved` before `$10K`) and abuse checks. |
| Trader Rewards min withdrawal | `$25.00` constant | `$25.00` | Partial | Ledger missing; notification vs referral `$5` mismatch. |
| Arena funded USDC pools | `null` / `unconfigured` | Configured per campaign | Pending decision | Intentionally unconfigured until Mendez approves budgets. |

---

## Section 8 — Database & Infrastructure

### 8.1 Migration State (Verified 2026-12-28)
- **Repository:** 29 migrations (`drizzle/0000_parallel_leader.sql` through `drizzle/0028_lowly_randall_flagg.sql`).
- **Live Supabase (`ronsxozudnocicoewxcq`, Postgres `17.11.0.003`):**
  - `drizzle.__drizzle_migrations`: **`28` applied**, `max_created_at = 1798125283480` → **`0000` through `0027` applied**.
  - **`0028_lowly_randall_flagg.sql` is NOT applied** (verified via `information_schema.columns`: `trade_attribution_snapshot.processing_status` exists; `lease_expires_at`, `processing_owner`, and `native_token_launch.effects_*` do **not** exist).
  - **Local PG17 rehearsal:** Per commit `2319e85`, `0028` was previously tested against an isolated local Postgres 17 DB (`127.0.0.1:55432/hafnir_phase1_test`). Not re-run during this read-only audit.
- **RLS Verification (Live Supabase):**
  - **42/42 tables in `public`** have `rowsecurity = true` and `policy_count = 0` (deny-by-default for PostgREST/anon/authenticated; server-side `pg` only).
  - **Gap:** Zero `ENABLE ROW LEVEL SECURITY` / `CREATE POLICY` statements exist in `drizzle/*.sql`. Future migrations adding tables must explicitly enable RLS.
  - Extra tables present in Supabase but absent from `schema.ts`: `waitlist`, `waitlist_backup`.

### 8.2 Complete Migration Inventory (`0000`–`0028`)

| # | Migration | Purpose / Objects | Supabase |
|---|---|---|---|
| `0000` | `parallel_leader` | Core auth: `user`, `session`, `account`, `verification`, `rate_limit` | Applied |
| `0001` | `milky_joshua_kane` | `wallet_identity`, `wallet_nonce`, nullable `user.email`, username, onboarding | Applied |
| `0002` | `nice_pyro` | `platform_activity` | Applied |
| `0003` | `steep_devos` | `rate_limit.last_request` → `bigint` | Applied |
| `0004` | `worthless_rage` | `tracked_asset`, `tracked_perp_market`, `user_watchlist`, `user.preferred_market_chain` | Applied |
| `0005` | `mushy_human_fly` | `market_asset`, `market_pool`, `native_token_launch`, `ingestion_event` | Applied |
| `0006` | `fair_thor` | `asset_verification`, `pool_verification` | Applied |
| `0007` | `safe_jigsaw` | Launchpad metadata/provider/pool/curve columns on `native_token_launch` | Applied |
| `0008` | `certain_microbe` | Category, socials, `initial_buy_amount`, `graduation_threshold`, `authorities_revoked` | Applied |
| `0009` | `equal_tomorrow_man` | `solana_trade_execution` | Applied |
| `0010` | `nappy_frog_thor` | `evm_trade_execution` | Applied |
| `0011` | `equal_photon` | `platform_fee_ledger` | Applied |
| `0012` | `silly_vertigo` | Check constraints on `platform_fee_ledger` | Applied |
| `0013` | `mixed_gorgon` | `wallet_nonce.requested_by_user_id` + link check constraint | Applied |
| `0014` | `lively_gamora` | User status, role, capabilities, public profile fields | Applied |
| `0015` | `ordinary_dorian_gray` | `product_category` & USD valuation columns on trade execution tables | Applied |
| `0016` | `daily_justice` | `swap_mode`, `fee_mint`, `prepared_message_hash` on `solana_trade_execution` | Applied |
| `0017` | `next_malcolm_colcord` | `referral_code`, `referral_attribution`, `referral_reward_ledger` | Applied |
| `0018` | `clammy_whistler` | `reward_payout_request`, `reward_payout_event`, `reward_payout_certificate`, `reward_notification_cycle` | Applied |
| `0019` | `strong_paibok` | `treasury_ata_callback_states` | Applied |
| `0020` | `condemned_black_tom` | `market_asset.market_cap_usd` | Applied |
| `0021` | `unique_red_skull` | `market_asset.last_curve_attempt_at`, `curve_failure_count` | Applied |
| `0022` | `material_roland_deschain` | Launch creation-fee columns + `platform_fee_ledger.launch_id` FK & checks | Applied |
| `0023` | `launchpad_idempotency_fee_state` | `native_token_launch.idempotency_key` unique index | Applied |
| `0024` | `dbc_revenue_claim` | `dbc_revenue_claim` | Applied |
| `0025` | `parallel_namora` | Arena/progression tables (`arena_*`, `user_progression`, `user_xp_ledger`, `achievement_definition`, `user_achievement`, `trade_attribution_snapshot`), referral `$5` cap & payout source updates | Applied |
| `0026` | `sticky_doctor_doom` | Move `show_arena_stats`, `show_launchpad_history`, `show_activity_history` from `user` to `user_progression` | Applied |
| `0027` | `slim_famine` | Phase 1 per-stage recovery columns & partial index on `trade_attribution_snapshot` | Applied |
| `0028` | `lowly_randall_flagg` | Phase 2 lease columns (`lease_expires_at`, `processing_owner`) on `trade_attribution_snapshot` & full `effects_*` columns/index/check on `native_token_launch` | **NOT Applied** |

### 8.3 Missing Schema Elements for Full Multichain Ecosystem
1. `native_token_launch.token_mint_address_normalized` + unique `(network, token_mint_address_normalized)` index (eliminates EVM case bugs).
2. Testnet support/isolation (`'robinhood-testnet'` / `environment` column) across trade, launch, catalog, fee, and attribution tables.
3. `trader_rewards_ledger` (separate from referrals).
4. `creator_rewards_ledger` (30% share per HAFNIR-launched token, FK to `platform_fee_ledger.id`).
5. `arena_campaign_settlement` / `arena_campaign_winner` (funded USDC pool snapshots & claim FK to `reward_payout_request`).
6. Finality/reorg tracking columns (`confirmation_depth`, `finalized_at`, `reorged_at`, `reorg_status`) on `evm_trade_execution` and `solana_trade_execution`.
7. `evm_indexer_cursor(chain_id, contract_address, last_processed_block, updated_at)`.
8. RLS statements codified in future migrations.
9. DB check-constraint alignment with `risk-engine.ts` verification/tradability statuses.

### 8.4 Smart Contract & Deployment Inventory

| Contract | Source File | Foundry Tests | Broadcast Artifact | Live Deployment |
|---|---|---|---|---|
| `HafnirUniswapV3FeeRouter` | `src/lib/services/trading-evm/HafnirUniswapV3FeeRouter.sol` | 31 tests (unit, fuzz, invariant, 3 fork on `4663`) | Dry-run only (`4663`) in `broadcast/` & `foundry/cache/` | **None** |
| `HafnirFixedSupplyERC20` | `src/lib/services/launchpad/HafnirFixedSupplyERC20.sol` | **None** | **None** | **None** |
| `HafnirBondingCurve` (+ `HafnirCurveToken`, `HafnirBondingCurveFactory`) | `src/lib/services/launchpad/HafnirBondingCurve.sol` | **None** (`solc` compile test only in Vitest) | **None** | **None** |

*Compiler note:* `foundry.toml` pins `evm_version = "cancun"`, while `erc20-artifact.ts` and `bonding-curve-artifact.ts` were compiled with `evmVersion: paris` (both `solc 0.8.39`).

### 8.5 Aggregate Supabase Row Counts (Read-Only, No PII)
- `solana_trade_execution`: `0` mainnet, `0` devnet · `evm_trade_execution`: `0`
- `native_token_launch`: `0` mainnet, `4` devnet, `0` robinhood
- `platform_fee_ledger`: `0` · `dbc_revenue_claim`: `0` · `trade_attribution_snapshot`: `0`
- `referral_reward_ledger`: `0` · `reward_payout_request`: `0` · `arena_quest_completion`: `0`
- `market_asset`: `469` solana, `1` robinhood

---

## Section 9 — Frontend Status

All 26 Next.js pages exist across `(auth)` (4), `(platform)` (20), and `admin` (2).

| Route / Area | Status | Verified Issues / Mismatches |
|---|---|---|
| `/login`, `/signup`, `/verify-email`, `/onboarding/profile` | `COMPLETE & VERIFIED` (offline) | Clean passwordless OTP + OAuth + wallet auth flows. |
| `/dashboard` (`DashboardClient.tsx`) | `PARTIALLY IMPLEMENTED` | **Fabricated upward sparkline arrays** rendered regardless of live data; links `"Arena Live"` to `/competition` instead of `/arena`; `/arena` missing from ecosystem rail. |
| `/assets` (`MarketsDiscoveryClient.tsx`) | `PARTIALLY IMPLEMENTED` | Works for both chains (`graduatedOnly=true`), routes cleanly to `/trade?ecosystem=...&token=...`. Robinhood relies on CoinGecko `trending_pools` only. |
| `/trade` (`MultiChainTradeTerminal.tsx`) | `PARTIALLY IMPLEMENTED` | `trade/page.tsx:52` hardcodes `getAssetMarketHistory("SOL", "24H")`. `SpotRecentTrades` is Solana-only. `RobinhoodSwapPanel` clamps invalid slippage to `100` bps silently and omits `trader-*`/`arena`/`referrals`/`rewards` cache invalidation. `JupiterSwapPanel` omits `arena`/`referrals`/`rewards` cache invalidation. |
| `/trenches` (`TrenchesPageClient.tsx`) | `PARTIALLY IMPLEMENTED` | Solana-only; Robinhood blocked via `NetworkUnavailableNotice`. `MobileTrenchesCard` hardcodes `· SOL`. |
| `/launchpad`, `/create-token`, `/launchpad/my-launches`, `/launchpad/tokens/[network]/[address]` | `PARTIALLY IMPLEMENTED` | `TokenProfileClient.tsx:121-141` hardcodes `"ERC-20 Deployment"` / `"via HAFNIR Fee Router"` on **Solana** launches. `SolanaLaunchpadClient.tsx:82` shows active `"Trade"` button even when `publicTradingEnabled` is `false`, doesn't sync network filter, lacks `solana-devnet` option. `CreateTokenPanel.tsx` defaults to `"solana-devnet"` (doesn't sync on switch) and hardcodes `https://rpc.mainnet.chain.robinhood.com`. |
| `/arena` (`ArenaRoomClient.tsx`) | `PARTIALLY IMPLEMENTED` | Advertises `"Special Quests (Individual USDC Rewards)"` while all 4 are unfunded. Links graduated volume quest (`quest_graduated_15k`) to `/trenches` instead of `/assets`. |
| `/competition` (`CompetitionClient.tsx`) | `PARTIALLY IMPLEMENTED` | Volume leaderboards work; all economics `not_configured`. |
| `/rewards` (`RewardsClient.tsx`) | `UI ONLY` / **Broken** | **CRITICAL:** Filters `r.source === "trader"` (always empty since API hardcodes `"referral"`) → payout button permanently disabled. Progress bar uses `$5` while text prints `$25`. Labels Referrals `"Awaiting Economics"`. |
| `/rewards/certificates/[referenceId]` | `IMPLEMENTED, NOT VERIFIED` | Certificate view implemented; no settled payouts exist yet. |
| `/referrals` (`ReferralsClient.tsx`) | `PARTIALLY IMPLEMENTED` | Tracking/codes work; **no payout button or `$5` cap/minimum disclosure**. |
| `/portfolio` (`PortfolioClient.tsx`) | `PARTIALLY IMPLEMENTED` | **Zero ERC-20 holdings** (`[]` hardcoded); `robinhood` filter mixes all EVM chains (`chainFamily === "evm"`); fabricated sparkline array; no Token-2022. |
| `/trader` (`TraderDashboardClient.tsx`) | `PARTIALLY IMPLEMENTED` | Unified Spot/Trench history works. Reports Rewards as `"Unavailable · Phase 3.5"`, contradicting `RewardsClient`. |
| `/activity` | `IMPLEMENTED, NOT VERIFIED` | Unified feed across recorded events; `"rewards"` missing from TS `ActivityCategory` union. |
| `/profile`, `/profile/[username]` (`UserProfileClient.tsx`) | **Broken** (`PARTIALLY IMPLEMENTED`) | **CRITICAL:** API contract mismatch with `profile-read.ts` causes blank KPIs and runtime `TypeError` (`l.tokenAddress.slice(0, 8)`) for any creator with ≥1 confirmed launch. |
| `/settings` | `COMPLETE & VERIFIED` (offline) | Profile, privacy toggles, and wallet linking/unlinking. |
| `/perps` | `UI ONLY` (Deferred) | Honest `"Unavailable · Coming Soon"`, but `GlobalChainSwitcher.tsx:18` advertises `"Perps · Order Book"`. |
| Global Shell (`Topbar`, `Sidebar`) | `PARTIALLY IMPLEMENTED` | Always displays Solana address instead of active network wallet; `Sidebar.tsx:258` hardcodes `"All Systems Online · v3"`. |
| `/admin/dbc-devnet-config`, `/admin/treasury-ata` | `IMPLEMENTED, NOT VERIFIED` | Admin-only Solana operational tools. |

---

## Section 10 — Testing Evidence

### 10.1 Fresh Read-Only Checks Run on 2026-12-28 (`HEAD c084e54`)

| Check | Command | Result | Scope / Limitations |
|---|---|---|---|
| **Typecheck** | `pnpm typecheck` (`tsc --noEmit`) | **PASS** (exit `0`) | Full repo minus `hafnir-video`. |
| **Lint** | `pnpm lint` (`eslint`) | **PASS** (exit `0`, `0` errors, `27` warnings) | Confirms unused `isDevnetTrade` in `fee-reconciliation.ts:3839`, missing hook deps in `TrenchesSection.tsx` & `RewardsClient.tsx`, unused imports. |
| **Offline Vitest suite** | `pnpm vitest run --exclude "src/lib/services/launchpad/__tests__/devnet-terminal.test.ts" --reporter=dot` | **PASS** — `103` passed, `1` skipped (`104` files); **`689` passed, `19` skipped (`708` tests)**; `0` failed (`111.03s`) | Heavily mocked unit/route/component tests. Skipped: `post-trade-reliability.integration.test.ts` (requires `RUN_PG_INTEGRATION_TESTS=1`). Excluded: `devnet-terminal.test.ts` (live Devnet RPC). Note: `mainnet-lifecycle-gaps.test.ts` logged mocked-DB missing `transaction()` message. |

### 10.2 Historical Evidence (Not Re-Run in This Audit)
- **Foundry fee router suite** (31 tests across 5 files, incl. 3 fork tests on `4663`): documented in `docs/robinhood-deployment-runbook.md` and `foundry/test/*.sol`.
- **PostgreSQL 17 integration suite** (`post-trade-reliability.integration.test.ts`, 19 tests): previously executed against local PG17 rehearsal DB per Phase 2 commit `2319e85`.
- **Solana Treasury WSOL ATA provisioning:** live mainnet finalized tx `2jie3EiS5FPVuBGbV4sU2ZCPchkhR6ffAKKXLiWNrfntyPptDDc47pzMpy6ugkWRGadeqBKiKquhEa8Pspv8FWBo` (slot `480967849`, 2026-12-13, `docs/solana-e3-runbook.md`).
- **Solana Devnet DBC launches:** `4` rows recorded in Supabase `native_token_launch`.

### 10.3 Critical Untested Paths
- Live **Solana Mainnet** Jupiter v6 BUY/SELL canary + fee attribution (`scripts/solana-evidence.ts`).
- Live **Solana Mainnet** 125 bps Meteora DBC `PoolConfig` init, launch, curve swap, graduation, DAMM v2 fee claim.
- **Any** Robinhood Chain Testnet (`46630`) flow (not implemented).
- **Any** live Robinhood Chain Mainnet (`4663`) contract deployment, launch, swap, or fee reconciliation.
- Foundry unit/fuzz/invariant/fork tests for **`HafnirBondingCurve.sol`** and **`HafnirFixedSupplyERC20.sol`**.
- EVM reorg, replaced transaction (`nonce` bump/cancel), and confirmation-depth handling.
- End-to-end **cross-chain Arena/referral accumulation** under one `userId` with both Solana + Robinhood trades.
- `UserProfileClient.tsx` component rendering against real `profile-read.ts` JSON payloads.
- Live Resend email delivery and automated cron invocation of `/api/internal/post-trade-recovery` post-`0028`.
- `pnpm build` (not run in this audit).

---

## Section 11 — Outstanding Bugs & Risks

### P0 — Critical Safety, Security, Financial or Data Integrity
1. **Solana Devnet leaks into real Arena/XP/Referrals:** `isTradeEligibleForPostTradeEffects` (`fee-reconciliation.ts:2783`), `tradeUsdAmount` valuation (`:3452`), `resolveTrustedFeeAttribution` (`:3499`), and `retryPendingLaunchEffects` (`unified-activity.ts:1510`) fail to exclude `solana-devnet`.
2. **Referrals approve rewards prematurely & skip wash-trade protection:** `accrueReferralForConfirmedTrade` (`referrals.ts:845`) sets `rewardStatus: "approved"` before `$10,000` qualification and never runs `detectSuspiciousPatternsForUser`.
3. **`HafnirBondingCurve.sol` graduation slippage & precision bugs:** `_graduate()` uses `amount0Min: 1, amount1Min: 1`; `_computeSqrtPriceX96` truncates bottom 32 bits; missing supply/name/symbol validation.
4. **EVM launch confirmation security gaps:** `confirmRobinhoodBondingLaunch` (`robinhood-bonding.ts:563`) omits `log.address === factoryCfg.address`, `curveTx.value`, and `created.args` checks; `robinhood-launchpad.ts` uses fragile `nonce + 1` prediction.
5. **Arena Special Quest claim race & disconnect:** `src/app/api/arena/quests/[slug]/claim/route.ts:59-74` uses non-atomic check-then-update and never creates `reward_payout_request`.
6. **Zero reorg / finality protection on both chains:** EVM accepts 1-confirmation receipts with no rollback; Solana uses `confirmed` instead of `finalized`.
7. **Rewards payout UI completely blocked:** `RewardsClient.tsx:119-165` filters `source === "trader"` (always empty).

### P1 — Blocks Essential Ecosystem Functionality
8. **Robinhood Chain Testnet (`46630`) completely absent** across codebase, configs, and DB.
9. **Zero EVM contracts deployed** (`HafnirUniswapV3FeeRouter` dry-run only; `HafnirBondingCurveFactory` & `HafnirFixedSupplyERC20` have no Foundry tests/broadcasts).
10. **Creator Rewards (`30%` per-token fee share) NOT implemented** anywhere in `src/`.
11. **Trader Rewards ledger (`$25` min) NOT implemented**; payout settlement runner has zero callers.
12. **Migration `0028` NOT applied to Supabase**; cron scheduler (`vercel.json`) not configured.
13. **`UserProfileClient.tsx` runtime crash** on confirmed creator launches (`tokenAddress` vs `tokenMintAddress`).
14. **EVM bonding-curve trading, graduation sync, recovery, Trenches, log indexing, terminal, and ERC-20 portfolio balances missing/unwired.**
15. **EVM case-sensitivity bug in `classifyTradeMarketContext`** (`unified-activity.ts:219`) misclassifies HAFNIR Robinhood tokens as `spots`.
16. **Unvalued-USD confirmed trades permanently dropped** from Arena/XP/streaks/achievements (`unified-activity.ts:426`, `:1012`).
17. **Solana mainnet 125 bps DBC `PoolConfig` init unverified on-chain**; live E3 BUY/SELL canary blocked on funded wallet (`>= 0.025 SOL`).

### P2 — Important Product Functionality
18. Unconfirmed launches unlock `first_launch` achievement (`progression/service.ts:148`).
19. `minimumAmountOut: BigInt(1)` on Solana creator initial buys (`launch-service.ts:871`, `:1031`).
20. `external-discovery.ts` activity cache key bug (`"solana:"` vs `"spot:solana:"`).
21. `market-catalog.ts` hardcodes `network = 'solana'` in 8+ functions, uses `lower()` on Solana mints (`:777`), omits `network` in `listGraduationTimestampsByMint` (`:1545`).
22. `cache.ts` doesn't lowercase EVM addresses; `market-engine.ts` silently falls back to `providers[0]`.
23. `risk-engine.ts` statuses diverge from `market-catalog.ts`; leaks `"Jupiter"` text on Robinhood.
24. No RPC fallback on Solana (browser/server) or Robinhood browser wagmi; `ConnectionProvider` hardcoded to mainnet.
25. Missing Token-2022 balances in `portfolio.ts`; `PortfolioClient` mixes all EVM chains under `robinhood`.
26. `markSolanaTradeFailed` hardcodes `network: "solana"` in activity metadata; DAMM v2 venue label bug in `fee-reconciliation.ts:3505`.
27. `GET /api/trade/status?network=solana` lacks rate limiting; Solana trade routes leak unsanitized errors.
28. `syncEligibilityNotificationCycle` (`$25`) vs referral payout min (`$5`) mismatch; `claim`/settlement ops UI missing.
29. RLS not codified in `drizzle/*.sql`; `src/lib/db/index.ts` uses `ssl: { rejectUnauthorized: false }`.

### P3 — Polish & Optimization
30. Fabricated sparklines in `DashboardClient.tsx` and `PortfolioClient.tsx`.
31. Misleading UI copy: `TokenProfileClient` (`"ERC-20 Deployment"` on Solana), `SolanaLaunchpadClient` (active `"Trade"` button when disabled), `ArenaRoomClient` (wrong `/trenches` link & unfunded reward copy), `Sidebar` (`"All Systems Online · v3"`), `GlobalChainSwitcher` (`"Perps · Order Book"`), `Topbar`/`Sidebar` wallet preference, `message.ts` SIWE label.
32. `trade/page.tsx:52` hardcoded `SOL` history; missing cache invalidations in `RobinhoodSwapPanel` / `JupiterSwapPanel`; silent slippage clamping in `RobinhoodSwapPanel`.
33. Duplicated `ROBINHOOD_CHAIN_ID` / RPC / Uni v3 constants across 5 files; 11+ chain env vars missing from `env.ts` & `.env.example`.
34. Legacy `waitlist` / `waitlist_backup` tables in Supabase outside `schema.ts`; 27 ESLint warnings; `vitest.config.ts` CJS/ESM warning.

---

## Section 12 — Complete Development Roadmap

> **Ordering Rule:** Arena and financial reward testing **must not** occur until Phase 1 (multichain foundation & Devnet/Testnet isolation) and Phase 4 (reward logic fixes) are complete. Solana (Phase 2) and Robinhood Chain (Phase 3) may run in **parallel** after Phase 1.

### Phase 1 — Multichain Foundation & Network Isolation
- **Scope:** Centralize chain registry (`solana`, `solana-devnet`, `robinhood` `4663`, `robinhood-testnet` `46630`) removing duplicates; validate/document all chain/RPC/trading env vars in `env.ts` & `.env.example`; isolate `solana-devnet` and `robinhood-testnet` completely from USD reward valuation, `platform_fee_ledger`, `trade_attribution_snapshot`, and Arena/XP/referral workers; add `native_token_launch.token_mint_address_normalized`; fix EVM casing in `classifyTradeMarketContext`, `cache.ts`, `market-catalog.ts`; fix `external-discovery.ts` `"spot:solana:"` cache key and `market-engine.ts` fallback bug; codify RLS in Drizzle SQL; apply `0028` to dev/staging target DB when approved.
- **Dependencies:** None.
- **Exit Criteria:** Zero testnet/devnet rows can touch real fee, Arena, XP, or referral tables; all normalization & isolation tests pass.

### Phase 2 — Solana Devnet Ecosystem Completion *(parallel with Phase 3)*
- **Scope:** Add Solana RPC fallback transport; make `ConnectionProvider` cluster-aware; fix `markSolanaTradeFailed` devnet metadata & `fee-reconciliation.ts` DAMM v2 venue label; align USDC quote schema/UI with WSOL-only DBC rule; replace `minimumAmountOut: BigInt(1)` creator buy slippage; add Token-2022 balances in `portfolio.ts`; add rate limit on Solana `/api/trade/status` and sanitize Solana route errors; clean up `SolanaLaunchpadClient` / `TokenProfileClient` labels.
- **Dependencies:** Phase 1.
- **Exit Criteria:** Full Solana Devnet flow (connect → launch → curve buy/sell → graduate → DAMM v2 swap → fee claim) passes cleanly with zero leakage into mainnet reward/Arena tables.

### Phase 3 — Robinhood Chain Testnet (`46630`) Ecosystem Completion *(parallel with Phase 2)*
- **Scope:** Harden `HafnirBondingCurve.sol` (graduation slippage, exact `_computeSqrtPriceX96`, supply/name/symbol validation); write Foundry unit/fuzz/invariant/fork tests for both `HafnirBondingCurve.sol` and `HafnirFixedSupplyERC20.sol`; verify Uni v3 on `46630` and deploy + Blockscout-verify `HafnirUniswapV3FeeRouter` and `HafnirBondingCurveFactory` on `46630`; remove fragile `nonce + 1` prediction; harden `confirmRobinhoodBondingLaunch`; wire `processConfirmedLaunchEffects` on both Robinhood confirm paths; implement EVM launch `reconcile`/`recover`; wire `hafnir_bonding_v1` pre-graduation quotes/swaps and `syncRobinhoodBondingGraduation` (with `upsertMarketPool`); build EVM log indexer (`evm_indexer_cursor`); enable Trenches, `/api/markets/live|sync`, token terminal, and ERC-20 portfolio balances; fix `PortfolioClient` EVM-chain filter & add browser RPC fallback.
- **Dependencies:** Phase 1.
- **Exit Criteria:** Full Robinhood Chain Testnet (`46630`) flow (connect → ERC-20/curve launch → curve buy/sell → graduate → Uni v3 swap via router → Trenches discovery → portfolio ERC-20 balance → launch recovery) passes cleanly.

### Phase 4 — Shared Identity, Arena, Campaigns & Rewards Completion
- **Scope:** Keep all 4 programs strictly separate:
  1. **Trader Rewards:** Implement `trader_rewards_ledger`, accrual, `$25` min withdrawal, settlement & reconciliation workflow.
  2. **Creator Rewards:** Implement `creator_rewards_ledger` with exact **30%** share of eligible trading fees per HAFNIR-launched token across both chains.
  3. **Referral Rewards:** Gate approval on `$10,000` threshold, wire `detectSuspiciousPatternsForUser` anti-abuse checks, align `$5`/`$25` notifications, expose payout UI in `ReferralsClient` / `RewardsClient`.
  4. **Arena Rewards:** Fix quest claim race condition & wire to `reward_payout_request`; add seasonal campaign snapshot freeze, winner selection, and funded USDC distribution pipeline.
- **Also fix:** `UserProfileClient.tsx` API mismatch crash, unconfirmed-launch `first_launch` achievement, unvalued-USD trade dropping, fabricated sparklines, misleading UI copy, post-trade cache invalidations, `risk-engine.ts` status alignment.
- **Dependencies:** Phase 1 (can start before Phases 2–3 finish; **testing** waits for Phase 1 isolation + Phases 2–3 data flows).
- **Exit Criteria:** Unified `userId` aggregates verified Solana + Robinhood activity cleanly; all 4 reward programs match exact economics with zero cross-contamination and working UI/API contracts.

### Phase 5 — Cross-Chain Integration, Security & End-to-End Testing
- **Scope:** Add finality depth (`safe`/`finalized`) + reorg/replaced-tx handling on EVM and `finalized` option on Solana; activate automated recovery cron (`vercel.json` or external scheduler) with `CRON_SECRET`; run full PG17 + Solana Devnet + Robinhood Testnet (`46630`) E2E suites covering crash/retry/lease contention, duplicate webhooks, reorgs, and cross-chain Arena/rewards accuracy; run `pnpm build` and security audit.
- **Dependencies:** Phases 2, 3, 4.
- **Exit Criteria:** Clean crash/retry/reorg recovery on both testnets; zero duplicate payouts or progression; `typecheck`, `lint`, `build`, Vitest, PG17, and Foundry all pass.

### Phase 6 — Mainnet Preparation & Release Readiness
- **Scope:** Initialize & verify 125 bps Solana Mainnet Meteora DBC `PoolConfig`; execute Solana Mainnet E3 BUY/SELL canary (`scripts/solana-evidence.ts` `PASS`); deploy & Blockscout-verify `HafnirUniswapV3FeeRouter` and `HafnirBondingCurveFactory` on Robinhood Chain Mainnet (`4663`) via Ledger/hardware signer with verified Safe multisig treasury; execute Robinhood Mainnet canary; sync production hosting secrets & monitoring alerts; gradually enable feature flags under explicit release sign-off.
- **Dependencies:** Phase 5 + external security review + explicit Mendez release authorization.
- **Exit Criteria:** Verified live contracts and reconciled canary trades/fees on both mainnets, operational payout settlement controls, and live monitoring/incident runbooks.

---

## Section 13 — Release Readiness Gates

- **Before Full Solana Devnet Testing:** Phase 1 isolation fixes complete (zero Devnet leak into real fees/Arena/XP/referrals), cluster-aware `ConnectionProvider`, Solana RPC fallback, `markSolanaTradeFailed` devnet fix.
- **Before Full Robinhood Testnet (`46630`) Testing:** Phase 1 complete, `46630` chain registry/RPC/explorer configured, `HafnirBondingCurve.sol` hardened + Foundry-tested, contracts deployed & Blockscout-verified on `46630`, bonding-curve trading/graduation/recovery/indexer/Trenches/ERC-20 portfolio wired.
- **Before Mainnet Preparation:** Phases 1–5 complete, zero open P0/P1 bugs, PG17 + Devnet + Testnet E2E suites green, reward programs strictly separated and verified, `0028` (and any new migrations) rehearsed cleanly with RLS codified.
- **Before Production Deployment:** Phase 6 complete — live 125 bps Solana DBC `PoolConfig` verified, Solana E3 BUY/SELL canary `PASS`, Robinhood `4663` Safe multisig + hardware-deployed contracts verified on Blockscout, Robinhood canary `PASS`, `CRON_SECRET` + scheduler live, explicit release decision recorded.

---

## Section 14 — Immediate Next Task

### Recommended Single Next Task (Pending Approval): **Approve Phase 1B-B (`1B-03` + `1B-05` config layer)**

- **Phase 1A:** CLOSED (`PASS`, commit `36ffb3f8fadc9889672a6f77afb8d0b94e02a10b`).
- **Phase 1B-A (`1B-01`, `1B-02`, `1B-04`, `1B-08`):** **`PASS`** (approved & committed on `chore/baseline-2026-12-24`, not pushed). Full Phase 1B is **not** complete.
- **Do NOT start Phase 1B-B** until Mendez explicitly approves the Phase 1B-B scope (and supplies verified `46630` RPC/explorer endpoints where required).

- **Why it comes first:** Every downstream test — Solana Devnet, Robinhood Testnet (`46630`), Arena, and Rewards — is currently unsafe or blocked without a single source of truth for chain IDs (including `46630`) and airtight separation preventing test-network trades/launches from contaminating real fee, Arena, XP, achievement, and referral tables.
- **Dependencies:** None.
- **What it will accomplish:**
  1. Centralize chain configuration (`solana`, `solana-devnet`, `robinhood` `4663`, `robinhood-testnet` `46630`), eliminating duplicated `ROBINHOOD_CHAIN_ID`/RPC/Uni v3 constants.
  2. Add strict mainnet-only eligibility guards in `isTradeEligibleForPostTradeEffects`, `fee-reconciliation.ts` (`tradeUsdAmount` valuation + `resolveTrustedFeeAttribution`), `retryPendingTradeEffects`, and `retryPendingLaunchEffects` so `solana-devnet` and `robinhood-testnet` can **never** emit real Arena points, XP, achievements, or referral rewards.
  3. Fix EVM address case-sensitivity in `classifyTradeMarketContext` and `cache.ts`.
  4. Document/validate chain env vars in `src/lib/env.ts` and `.env.example` (without printing or committing secret values).
- **Must NOT be touched during this task:** Smart contract Solidity files, reward economics/formulas, production Supabase migrations (do NOT apply `0028`), cron activation (`vercel.json`), trading feature flags, or UI redesigns.
- **Completion Evidence:**
  - `pnpm typecheck`, `pnpm lint`, and `pnpm vitest run` pass.
  - New targeted unit/integration tests proving: (a) `solana-devnet` and `robinhood-testnet` trades/launches never insert into `platform_fee_ledger`, `trade_attribution_snapshot`, `arena_*`, `user_xp_ledger`, or `referral_reward_ledger`; (b) checksummed vs lowercase EVM addresses classify identically in `classifyTradeMarketContext` and `cache.ts`; (c) zero duplicated `ROBINHOOD_CHAIN_ID` definitions remain.

---

## Development Discipline Protocol

All future HAFNIR development must follow these rules:

1. **Reference this file:** Every implementation task must reference `docs/HAFNIR_MASTER_STATUS.md` and name the specific section/item being addressed.
2. **Update status with evidence:** Every completed task must update the relevant row(s) in this document — status changes require concrete evidence (commit hash, test output, TX hash, or DB verification).
3. **Explicit scope & exclusions:** Every task must declare what is in scope and what must not be touched.
4. **No bundling:** Do not combine unrelated feature work, refactors, or opportunistic fixes into a single task.
5. **No unapproved production mutations:** Never apply migrations to production, alter live data, activate crons, or flip trading flags during Devnet/Testnet development without explicit approval.
6. **Gate reward testing:** Never run Arena or financial reward testing until reward logic fixes and Devnet/Testnet isolation safeguards are complete.
7. **Gate mainnet activation:** No mainnet deployment or live trading activation without an explicit release decision backed by Section 13 evidence.
