# HAFNIR Gate — Master Roadmap Tracker

> **Status Authority:** This document is the single authoritative roadmap tracker for **HAFNIR Gate**. It distinguishes **code implementation (`IMPLEMENTED`)**, **automated test verification (`TESTED`)**, **production environment provisioning (`PRODUCTION CONFIGURED`)**, and **on-chain / live operational verification (`LIVE VERIFIED`)**. Completed engineering work must not be reopened without concrete failing evidence, and `IMPLEMENTED` / `TESTED` must never be treated as `LIVE VERIFIED`.

---

## 1. Overall Project Overview

- **Platform:** HAFNIR Gate (`hafnir-platform`, Next.js 16.4.6 + React 19.3.0 + Drizzle ORM / Neon PostgreSQL + Better Auth + Solana `@solana/web3.js` / Jupiter v6 + Robinhood Chain `4663` EVM `viem` / Uniswap v3).
- **Initial Product Scope:**
  1. **Spots** (Solana & Robinhood Chain graduated/listed spot discovery, charts, and non-custodial swap execution)
  2. **Trenches** (Solana early-stage / Pump.fun bonding-curve discovery, inspection, graduation tracking, and trading)
  3. **Token Launch** (Solana Meteora DBC / Raydium CPMM + Robinhood Chain Fixed-Supply ERC-20 & Uniswap v3 pool creation)
  4. **HAFNIR Competition** (Volume rankings, eligibility, anti-wash-trading controls, and rewards/payouts lifecycle)
- **Deferred Scope:** **Perps**, **Hyperliquid integration**, and **long-term sovereign blockchain development** remain strictly **DEFERRED** until all four initial products are operational.
- **Safety Posture:** Both `SOLANA_TRADING_ENABLED` / `NEXT_PUBLIC_SOLANA_TRADING_ENABLED` and `ROBINHOOD_TRADING_ENABLED` / `NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED` remain **`"false"`** pending live canary and deployment gates.
- **Latest Verified Baseline (2026-12-13):**
  - Git HEAD: `4edddc7` (`feat(rewards): implement Trader Rewards and Payouts lifecycle`), plus uncommitted working-tree updates for Solana E3 Step 5.4 BUY fee-denomination fix, `drizzle/0019_strong_paibok.sql`, `src/app/admin/treasury-ata/`, and `docs/solana-e3-runbook.md`.
  - `pnpm typecheck` (`tsc --noEmit`): **PASS** (exit `0`).
  - Full Vitest suite (`pnpm vitest run`): **372/372 passed** (`53` test files, `0` failed, `0` skipped).
  - Targeted Solana E3 / trading / evidence tests: **126/126 passed** (`7` files, `0` failed, `0` skipped — per `docs/solana-e3-runbook.md`).

---

## 2. Status Classification Legend

| Status | Meaning |
|---|---|
| `NOT STARTED` | No code, schema, or operational setup exists yet. |
| `IN PROGRESS` | Active implementation or operational setup is underway and incomplete. |
| `IMPLEMENTED` | Code, schema, or UI exists in the repository; not yet verified by a dedicated test suite or live check. |
| `TESTED` | Automated unit/integration/contract tests exist and pass against mocks, local chains, or test fixtures. **Does not imply live mainnet readiness.** |
| `PRODUCTION CONFIGURED` | Production secrets, RPCs, contracts, or treasury accounts are provisioned and verified, but live end-to-end execution is not yet verified. |
| `LIVE VERIFIED` | Verified end-to-end on target mainnet/production with captured evidence and DB reconciliation. |
| `BLOCKED` | Cannot proceed due to an explicit external dependency (e.g., unfunded wallet, missing multisig/RPC/partner config). |
| `DEFERRED` | Explicitly postponed until prerequisite phases/products are operational. |

---

## 3. Phase-by-Phase Milestone Tracker

### Phase 1 — Financial Infrastructure

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Solana reconciliation** | `TESTED` | `docs/solana-e3-runbook.md`, commit `3abb7e8`, working-tree Step 5.4 fix (`126/126` targeted tests pass) | `src/lib/services/trading/fee-reconciliation.ts`, `src/lib/services/trading/jupiter-execution.ts`, `src/lib/services/trading/__tests__/solana-notional-verification.test.ts`, `src/lib/services/trading/__tests__/trading.test.ts`, `drizzle/0009_equal_tomorrow_man.sql` | Execute Step 5.4 live mainnet BUY + SELL canary and verify `confirmAndReconcileSolanaTrade` + `scripts/solana-evidence.ts` `PASS` verdict | Funded user-owned Solana trader wallet (`>= 0.025 SOL`) | **Yes** | **Yes** (canary & live flag) |
| **Unified platform fee ledger** | `TESTED` | `drizzle/0011_equal_photon.sql`, `fee-ledger.test.ts` (19 tests), `milestone-3-1-financial-integrity.test.ts` | `src/lib/services/fee-ledger/index.ts`, `src/lib/services/financial-aggregates.ts`, `src/lib/services/fee-ledger/__tests__/fee-ledger.test.ts`, `src/lib/db/schema.ts` | Verify live ledger writes from real mainnet Solana and Robinhood trades | Live Solana canary & Robinhood deployment | **Yes** | **No** |
| **Robinhood Chain fee infrastructure** | `TESTED` | `docs/robinhood-deployment-runbook.md`, `fee-router.test.ts` (8 tests), `robinhood-trading.test.ts` (14 tests), `foundry/cache/.../dry-run/run-latest.json` | `src/lib/services/trading-evm/HafnirUniswapV3FeeRouter.sol`, `src/lib/services/trading-evm/reconciliation.ts`, `src/lib/services/trading-evm/execution.ts`, `src/lib/services/trading-evm/quoter.ts`, `foundry/script/DeployHafnirUniswapV3FeeRouter.s.sol`, `foundry/test/HafnirFeeRouter*.t.sol`, `drizzle/0010_nappy_frog_thor.sql` | Verify Safe multisig (`HAFNIR_ROBINHOOD_TREASURY`), deploy `HafnirUniswapV3FeeRouter` via `--broadcast`, verify on Blockscout, configure `HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS`, verify DB migration `0010` | Safe multisig verification & funded deployer EOA (`0.005–0.02 ETH` on Chain `4663`) | **Yes** (deployer + canary trader) | **Yes** |
| **Replay protection and financial integrity** | `TESTED` | `milestone-3-1-financial-integrity.test.ts`, `financial-integrity-task-a.test.ts`, `solana-notional-verification.test.ts`, `wallet-auth.test.ts` | `src/lib/services/trading/fee-reconciliation.ts`, `src/lib/services/trading-evm/reconciliation.ts`, `src/lib/services/rate-limit/distributed.ts`, `src/lib/services/__tests__/financial-integrity-task-a.test.ts`, `src/lib/services/__tests__/milestone-3-1-financial-integrity.test.ts` | Consolidated security/operational review in Phase 6 | None for code; live verification depends on Phase 5 | **No** | **No** |

---

### Phase 2 — Identity and Accounts

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Authentication** | `TESTED` | Commit `cb1ba59`, `auth-views.test.tsx` (6 tests), `session-and-route.test.ts` (7 tests) | `src/lib/auth/auth.ts`, `src/lib/auth/auth-client.ts`, `src/lib/auth/session.ts`, `src/lib/auth/origins.ts`, `src/app/api/auth/[...all]/route.ts`, `src/features/auth/components/*` | Production smoke verification with live Resend/Better Auth env | Production `BETTER_AUTH_SECRET`, `DATABASE_URL`, `RESEND_API_KEY` | **No** | **No** |
| **Wallet authentication and linking** | `TESTED` | `wallet-auth.test.ts` (12 tests), `connect-wallet-modal.test.tsx` (5 tests), `drizzle/0001_milky_joshua_kane.sql` | `src/lib/auth/wallet-plugin.ts`, `src/lib/wallet/service.ts`, `src/lib/wallet/verify-signature.ts`, `src/lib/wallet/message.ts`, `src/app/api/profile/wallets/route.ts`, `src/app/api/profile/wallets/[id]/route.ts`, `src/features/wallet/components/ConnectWalletModal.tsx` | Live wallet sign-in & multi-wallet link verification in staging/prod | None | **No** | **No** |
| **Canonical user identity** | `TESTED` | `profile-route.test.ts`, `trader-creator-profile.test.ts` (6 tests), `username-validation.test.ts`, `drizzle/0000_parallel_leader.sql` | `src/lib/db/schema.ts`, `src/lib/profile/validation.ts`, `src/lib/services/profile-read.ts`, `src/app/api/profile/route.ts`, `src/app/api/profile/[username]/route.ts`, `src/features/profile/components/*` | None for core implementation; covered in Phase 6 E2E | None | **No** | **No** |
| **Account status and capabilities** | `TESTED` | `capabilities-authorization.test.ts`, `authorization.ts` | `src/lib/auth/authorization.ts`, `src/lib/auth/__tests__/capabilities-authorization.test.ts` | Verify admin/moderator operational controls if/when admin moderation UI is needed | None | **No** | **No** |

---

### Phase 3 — Core Platform

> **Audit Agreement:** One **consolidated Phase 3 audit** will be conducted after all subphases (`3.1`–`3.5`) are complete, rather than separate per-subphase audits. All five subphases are now `TESTED`; the consolidated Phase 3 audit is `NOT STARTED`.

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **3.1 Solana fee integrity** | `TESTED` | `milestone-3-1-financial-integrity.test.ts`, `solana-notional-verification.test.ts` (40 tests), `docs/solana-e3-runbook.md` | `src/lib/services/trading/fee-reconciliation.ts`, `src/lib/services/trading/jupiter-execution.ts`, `src/lib/services/fee-ledger/index.ts`, `src/lib/services/__tests__/milestone-3-1-financial-integrity.test.ts` | Include in consolidated Phase 3 audit; live confirmation covered in Phase 5 Step 5.4 | Phase 5 Step 5.4 for live verification | **Yes** (Phase 5) | **No** |
| **3.2 Trader overview and history APIs** | `TESTED` | `trader-overview.test.ts` (5 tests), `trader-routes.test.ts` (4 tests), `dashboard-services.test.ts` (6 tests) | `src/lib/services/trader-overview.ts`, `src/lib/services/activity.ts`, `src/lib/services/portfolio.ts`, `src/app/api/trader/overview/route.ts`, `src/app/api/trader/history/route.ts`, `src/app/api/dashboard/overview/route.ts`, `src/app/api/activity/route.ts` | Include in consolidated Phase 3 audit | None | **No** | **No** |
| **3.3 Dashboard and history UI** | `TESTED` | `trader-dashboard.test.tsx` (4 tests), `dashboard-client.test.tsx` (1 test), commit `e383f57` | `src/features/dashboard/components/DashboardClient.tsx`, `src/features/trader/components/TraderDashboardClient.tsx`, `src/features/trader/components/TraderOverviewSection.tsx`, `src/features/trader/components/TraderHistorySection.tsx`, `src/app/(platform)/dashboard/page.tsx`, `src/app/(platform)/trader/page.tsx` | Include in consolidated Phase 3 audit | None | **No** | **No** |
| **3.4 Leaderboards and Competition APIs** | `TESTED` | `leaderboard.test.ts` (5 tests), `leaderboard-routes.test.ts` (4 tests) | `src/lib/services/leaderboard.ts`, `src/app/api/leaderboard/route.ts`, `src/app/api/leaderboard/me/route.ts`, `src/app/api/competitions/route.ts`, `src/app/api/competitions/[competitionId]/leaderboard/route.ts` | Include in consolidated Phase 3 audit; competition economics (`entryFee`, `rewardPool`) remain `not_configured` | Product/economics decision for prizes | **No** | **No** |
| **3.5 Referrals** | `TESTED` | `referrals.test.ts`, `referral-routes.test.ts` (4 tests), `drizzle/0017_next_malcolm_colcord.sql` | `src/lib/services/referrals.ts`, `src/app/api/referrals/attribute/route.ts`, `src/app/api/referrals/list/route.ts`, `src/app/api/referrals/overview/route.ts`, `src/features/referrals/components/*`, `src/app/(platform)/referrals/page.tsx` | Include in consolidated Phase 3 audit; reward payout amounts depend on configured economics | None for core attribution & tracking | **No** | **No** |
| **Consolidated Phase 3 Audit** | `NOT STARTED` | Required by project governance after `3.1`–`3.5` | All Phase 3 services, APIs, schemas, and UIs | Execute single consolidated Phase 3 audit across `3.1`–`3.5` | None (all `3.1`–`3.5` are `TESTED`) | **No** | **No** |

---

### Phase 4 — Initial User-Facing Products

> **Readiness Rule:** Discovery and market-data readiness for **Spots** and **Trenches** MUST NOT depend on having a funded trader wallet.

#### 4A. Spots

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Token/market discovery** | `TESTED` | Commit `53f06e3`, `markets-routes.test.ts` (5 tests), `market-engine.test.ts` (5 tests), `markets-ui.test.tsx` (8 tests) | `src/app/(platform)/assets/page.tsx`, `src/features/markets/components/MarketsDiscoveryClient.tsx`, `src/app/api/markets/discover/route.ts`, `src/app/api/markets/catalog/route.ts`, `src/lib/market-engine/graduation.ts`, `src/lib/services/market-catalog.ts` | Verify live provider responses in deployed environment (does not require funded wallet) | External market data APIs (CoinGecko / RPC) | **No** | **No** |
| **Market-data freshness** | `TESTED` | `market-engine.test.ts`, `providers.test.ts` (8 tests), `market-persistence.test.ts` (3 tests) | `src/lib/services/market-data.ts`, `src/lib/market-engine/cache.ts`, `src/lib/market-engine/services/market-engine.ts`, `src/lib/market-engine/providers/coingecko-onchain.ts`, `src/lib/market-engine/providers/coingecko-legacy.ts` | Validate production cache TTLs & rate-limit behavior under live traffic | CoinGecko API availability / key | **No** | **No** |
| **Charts and market information** | `TESTED` | `markets-ui.test.tsx`, `providers.test.ts` | `src/features/trading/components/HistoricalMarketChart.tsx`, `src/features/markets/components/OhlcCandlestickChart.tsx`, `src/features/markets/components/MarketDetailModal.tsx`, `src/app/api/markets/ohlcv/route.ts`, `src/app/api/market/history/route.ts`, `src/app/api/markets/quotes/[network]/[address]/route.ts` | Live visual QA on deployed build | None | **No** | **No** |
| **Solana BUY/SELL execution** | `TESTED` | `docs/solana-e3-runbook.md` (`126/126` targeted tests), `jupiter-swap-panel.test.tsx` (1 test), `trade-routes.test.ts` (12 tests) | `src/features/trading/components/JupiterSwapPanel.tsx`, `src/features/trading/components/MultiChainTradeTerminal.tsx`, `src/app/api/trade/prepare/route.ts`, `src/app/api/trade/confirm/route.ts`, `src/app/api/trade/quote/route.ts`, `src/lib/services/trading/jupiter-execution.ts` | Step 5.4 mainnet canary BUY + SELL & enable `SOLANA_TRADING_ENABLED` | Funded Solana trader wallet (`>= 0.025 SOL`) & explicit authorization | **Yes** | **Yes** |
| **Robinhood BUY/SELL execution** | `TESTED` | `robinhood-swap-panel.test.tsx` (8 tests), `robinhood-trading.test.ts` (14 tests), `trade-routes.test.ts` | `src/features/trading/components/RobinhoodSwapPanel.tsx`, `src/lib/services/trading-evm/execution.ts`, `src/lib/services/trading-evm/quoter.ts`, `src/app/api/trade/*` | Deploy `HafnirUniswapV3FeeRouter` on Chain `4663`, run live canary BUY + SELL, enable `ROBINHOOD_TRADING_ENABLED` | Safe verification, contract deployment, funded Robinhood wallet | **Yes** | **Yes** |
| **Fee collection and reconciliation** | `TESTED` | `fee-reconciliation.ts` + `reconciliation.ts` + `fee-ledger/index.ts` unit/integration suites | `src/lib/services/trading/fee-reconciliation.ts`, `src/lib/services/trading-evm/reconciliation.ts`, `src/lib/services/fee-ledger/index.ts` | Live mainnet fee-collection proof on Solana and Robinhood Chain | Phase 5 canaries | **Yes** | **Yes** |

#### 4B. Trenches

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Newly launched token discovery** | `TESTED` | Commit `53f06e3`, `markets-ui.test.tsx` (8 tests), `markets-routes.test.ts` | `src/app/(platform)/trenches/page.tsx`, `src/features/markets/components/TrenchesPageClient.tsx`, `src/features/markets/components/TrenchesSection.tsx`, `src/app/api/markets/discover/route.ts`, `src/lib/services/external-discovery.ts` | Verify live discovery feed in production without wallet dependency | External RPC / CoinGecko / ingestion events | **No** | **No** |
| **Continuous Pump.fun launch monitoring** | `IN PROGRESS` | `webhook/route.ts` & `external-discovery.ts` implement HMAC-verified `POST /api/markets/ingest/webhook`; `TrenchesSection.tsx` queries `/api/markets/discover` (`staleTime: 60_000`, `refetchOnWindowFocus: false`) | `src/app/api/markets/ingest/webhook/route.ts`, `src/lib/services/external-discovery.ts`, `src/features/markets/components/TrenchesSection.tsx` | Provision live Helius/external webhook emitter pointing to `/api/markets/ingest/webhook` (or add continuous polling/streaming) and verify live auto-refresh cadence | External Helius webhook / `INGESTION_WEBHOOK_SECRET` or `HELIUS_WEBHOOK_SECRET` | **No** | **No** |
| **Token metadata and market data** | `TESTED` | `providers.test.ts` (8 tests), `verification.test.ts` (6 tests), `market-catalog.test.ts` (5 tests) | `src/app/api/markets/assets/[network]/[address]/route.ts`, `src/lib/services/verification/*`, `src/lib/services/market-catalog.ts` | Live verification against newly launched Pump.fun mints | Helius / Solana RPC | **No** | **No** |
| **Bonding-curve inspection** | `TESTED` | `providers.test.ts`, `solana-pumpfun.ts` (`decodePumpFunBondingCurveAccount`) | `src/lib/market-engine/providers/solana-pumpfun.ts`, `src/features/markets/components/TrenchesSection.tsx`, `src/app/api/markets/assets/[network]/[address]/route.ts` | Live inspection QA on active Pump.fun bonding curves | Solana RPC | **No** | **No** |
| **Graduation tracking** | `TESTED` | Commit `53f06e3`, `graduation.ts`, `markets-routes.test.ts` | `src/lib/market-engine/graduation.ts`, `src/lib/services/external-discovery.ts`, `src/features/markets/components/TrenchesSection.tsx` | Verify live `curve_graduated` transition from `pumpfun` to `pumpswap` / Spots | Live webhook/pool discovery | **No** | **No** |
| **BUY/SELL execution** | `TESTED` | `jupiter-execution.ts`, `TrenchesSection.tsx` (`JupiterSwapPanel`), `docs/solana-e3-runbook.md` | `src/features/markets/components/TrenchesSection.tsx`, `src/features/trading/components/JupiterSwapPanel.tsx`, `src/lib/services/trading/jupiter-execution.ts` | Live mainnet canary & enable `SOLANA_TRADING_ENABLED` | Funded Solana trader wallet (`>= 0.025 SOL`) & explicit authorization | **Yes** | **Yes** |
| **Fee collection and reconciliation** | `TESTED` | `fee-reconciliation.ts`, `fee-ledger/index.ts`, `solana-notional-verification.test.ts` | `src/lib/services/trading/fee-reconciliation.ts`, `src/lib/services/fee-ledger/index.ts` | Live mainnet verification for `productCategory: "trench"` | Phase 5 Step 5.4 canary | **Yes** | **Yes** |

#### 4C. Token Launch

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Token creation** | `TESTED` | `launchpad.test.ts` (9 tests), `launchpad-auth.test.ts`, `launchpad-routes.test.ts`, commit `53f06e3` | `src/app/(platform)/launchpad/page.tsx`, `src/app/(platform)/create-token/page.tsx`, `src/features/launchpad/components/*`, `src/lib/services/launchpad/launch-service.ts`, `src/lib/services/launchpad/robinhood-launchpad.ts` | Live devnet/mainnet token launch smoke tests | Funded creator wallet; `METEORA_DBC_CONFIG_MAINNET` / `DEVNET` if using bonding curve | **Yes** | **Yes** (mainnet) |
| **Transaction preparation and signing** | `TESTED` | `create-token-panel.test.tsx` (2 tests), `launchpad-routes.test.ts`, `launchpad-auth.test.ts` | `src/app/api/launchpad/prepare/route.ts`, `src/lib/services/launchpad/solana-instructions.ts`, `src/lib/services/launchpad/robinhood-launchpad.ts`, `src/features/launchpad/components/CreateTokenPanel.tsx` | Live wallet signing QA on Solana & Robinhood Chain | Funded wallet | **Yes** | **No** |
| **On-chain confirmation** | `TESTED` | `create-token-panel.test.tsx`, `launchpad-routes.test.ts`, `drizzle/0005_mushy_human_fly.sql` | `src/app/api/launchpad/confirm/route.ts`, `src/lib/services/launchpad/launch-service.ts`, `src/lib/services/launchpad/robinhood-launchpad.ts` | Live on-chain confirmation verification | Funded wallet | **Yes** | **Yes** (mainnet) |
| **Metadata handling** | `TESTED` | `launchpad-routes.test.ts`, `launchpad.test.ts` | `src/app/api/launchpad/metadata/[id]/route.ts`, `src/app/api/launchpad/image/[id]/route.ts`, `src/lib/services/launchpad/solana-instructions.ts` | Verify public metadata/image URL reachability from deployed origin | Production domain / origin config | **No** | **No** |
| **Liquidity and graduation flow** | `TESTED` | `launch-service.ts`, `robinhood-launchpad.ts`, `graduation.ts`, `launchpad.test.ts` | `src/lib/services/launchpad/launch-service.ts`, `src/lib/services/launchpad/robinhood-launchpad.ts`, `src/lib/market-engine/graduation.ts` | Configure `METEORA_DBC_CONFIG_MAINNET` / `DEVNET` for bonding-curve launches; implement atomic creator initial buy on Meteora DBC if desired (currently explicitly rejected in `launch-service.ts` L276–282); live pool creation test | Meteora DBC partner config env vars; funded wallet | **Yes** | **Yes** (mainnet) |

#### 4D. HAFNIR Competition

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Competition configuration** | `TESTED` | `leaderboard.ts` (`HAFNIR_COMPETITIONS`), `leaderboard-routes.test.ts` (4 tests) | `src/lib/services/leaderboard.ts`, `src/app/api/competitions/route.ts`, `src/app/(platform)/competition/page.tsx`, `src/features/competition/components/CompetitionClient.tsx` | Move from static competition definitions to live/scheduled season config when launching competitions | Product decision on competition schedule | **No** | **No** |
| **Eligibility rules** | `TESTED` | `leaderboard.test.ts` (5 tests), `leaderboard.ts` (`ExclusionReasonCode`) | `src/lib/services/leaderboard.ts`, `src/lib/services/__tests__/leaderboard.test.ts` | Verify live eligibility filtering against real trade rows | Live trade volume | **No** | **No** |
| **Scoring and leaderboard integrity** | `TESTED` | `leaderboard.test.ts`, `leaderboard-routes.test.ts` | `src/lib/services/leaderboard.ts`, `src/app/api/leaderboard/route.ts`, `src/app/api/leaderboard/me/route.ts`, `src/app/api/competitions/[competitionId]/leaderboard/route.ts` | Included in consolidated Phase 3 audit | None | **No** | **No** |
| **Anti-wash-trading controls** | `TESTED` | `leaderboard.test.ts`, `leaderboard.ts` (`SuspiciousFlagCode`: self-trade, rapid round-trip, high-freq repeat, abnormal spike) | `src/lib/services/leaderboard.ts`, `src/features/competition/components/CompetitionClient.tsx` | Tune thresholds with real beta trading data | Live beta data | **No** | **No** |
| **Economics configuration** | `NOT STARTED` | `leaderboard.ts` L58–60 (`economicsStatus: "not_configured"`, `entryFee: null`, `rewardPool: null`) | `src/lib/services/leaderboard.ts`, `src/lib/services/referrals.ts` | Define and configure entry fees, reward pools, and referral reward rates | Business / product authorization | **No** | **Yes** |
| **Payout operations** | `TESTED` | Commit `4edddc7`, `rewards.test.ts` (8 tests), `rewards-ui.test.tsx` (3 tests), `drizzle/0018_clammy_whistler.sql` | `src/lib/services/rewards/service.ts`, `src/lib/services/rewards/types.ts`, `src/app/api/rewards/*`, `src/features/rewards/components/*`, `src/app/(platform)/rewards/*` | Connect real treasury disbursement execution / ops workflow for `processing` -> `paid` transitions with on-chain `txSignature`; verify live Resend emails | Competition economics & treasury payout funding | **Yes** (treasury disbursement) | **Yes** |

---

### Phase 5 — Blockchain and Production Readiness

#### 5A. Solana Mainnet Readiness

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Deployment status** | `IMPLEMENTED` | `docs/solana-e3-runbook.md`, git `4edddc7` + working tree | `src/lib/services/trading/*`, `src/app/api/trade/*`, `scripts/solana-evidence.ts` | Commit working-tree Step 5.4 / treasury-ata changes and deploy release build | Explicit release/deploy approval | **No** | **Yes** |
| **Treasury configuration** | `LIVE VERIFIED` | `docs/solana-e3-runbook.md` §3 & §5 (reconciled 2026-12-13): Treasury `4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ`, WSOL ATA `A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS`, tx `2jie3EiS5FPVuBGbV4sU2ZCPchkhR6ffAKKXLiWNrfntyPptDDc47pzMpy6ugkWRGadeqBKiKquhEa8Pspv8FWBo` (slot `480967849`), Neon row `5388786e-2607-418b-a47e-38ee39005f59` reconciled | `src/lib/services/trading/config.ts`, `src/lib/services/treasury-ata/*`, `src/app/admin/treasury-ata/page.tsx`, `drizzle/0019_strong_paibok.sql` | Verify `HAFNIR_SOLANA_FEE_RECIPIENT` in production hosting secrets (currently verified in `.env.local`) | Production hosting secret sync | **No** | **No** |
| **RPC configuration** | `PRODUCTION CONFIGURED` | `docs/solana-e3-runbook.md` §4.3 & §5.2 (`SOLANA_RPC_URL` set to Helius mainnet in `.env.local`; `verifyFeeAccountOnChain()` passed) | `src/lib/services/trading/config.ts`, `src/features/wallet/lib/solana-rpc.ts` | Verify `SOLANA_RPC_URL` and `JUPITER_API_KEY` in production deployment env | Production hosting secret sync | **No** | **No** |
| **Database migrations** | `LIVE VERIFIED` | `docs/solana-e3-runbook.md` §3 (Neon `ep-weathered-union-bbdracjg-pooler.c-15.us-east-1.aws.neon.tech` reconciled `treasury_ata_broadcast_attempts`); `drizzle/0009` & `0011` & `0019` | `drizzle/0009_equal_tomorrow_man.sql`, `drizzle/0011_equal_photon.sql`, `drizzle/0019_strong_paibok.sql` | Ensure target production DB runs `pnpm db:migrate` cleanly on release | None | **No** | **No** |
| **Feature flags** | `PRODUCTION CONFIGURED` | `docs/solana-e3-runbook.md` (`SOLANA_TRADING_ENABLED="false"`, `NEXT_PUBLIC_SOLANA_TRADING_ENABLED="false"`) | `src/lib/services/trading/config.ts`, `src/app/api/trade/status/route.ts` | Keep disabled until Step 5.4 canary passes; enable only on explicit authorization | Step 5.4 canary `PASS` | **No** | **Yes** |
| **Transaction execution (Step 5.4 canary)** | `BLOCKED` | `docs/solana-e3-runbook.md` §5.4: BUY fee-denomination fix implemented (`jupiter-execution.ts`, `fee-reconciliation.ts`), `126/126` targeted tests pass; registered trader wallet `GGvDJmAbnksTzfHieZBPq2BevurMgeS9PXUbRGQDMJbf` has `0` lamports SOL and no `TRUMP` ATA | `src/lib/services/trading/jupiter-execution.ts`, `src/lib/services/trading/fee-reconciliation.ts`, `scripts/solana-evidence.ts` | Fund user-owned trader wallet with `>= 0.025 SOL` (`25,000,000` lamports); execute 1 BUY (`0.01 SOL` `WSOL -> TRUMP`) + 1 SELL (`100% TRUMP -> WSOL`) | **External Blocker:** Unfunded trader wallet (`>= 0.025 SOL` required) + explicit canary authorization | **Yes** | **Yes** |
| **Fee verification** | `TESTED` | `docs/solana-e3-runbook.md` §5.4 (`126/126` targeted tests pass; `solana-evidence.ts` ready; historical captures `.evidence/solana/` are third-party `NOT_APPLICABLE`) | `scripts/solana-evidence.ts`, `src/lib/evidence/__tests__/solana-evidence.test.ts`, `src/lib/services/trading/fee-reconciliation.ts` | Capture both Step 5.4 canary txs via `scripts/solana-evidence.ts` and confirm `verdict: "PASS"`, `observedOutflowRaw: "0"`, `differenceRaw` within `±1` lamport, and DB reconciliation | Step 5.4 canary execution | **Yes** | **Yes** |
| **Monitoring and failure handling** | `TESTED` | `trade-routes.test.ts`, `src/app/api/trade/fail/route.ts`, `src/lib/services/trading/rate-limit.ts` | `src/app/api/trade/fail/route.ts`, `src/app/api/trade/status/route.ts`, `src/lib/services/rate-limit/distributed.ts` | Verify live alert/log monitoring on canary & beta | Production logging/ops | **No** | **No** |

#### 5B. Robinhood Chain (`4663`) Readiness

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Deployment status** | `TESTED` | `docs/robinhood-deployment-runbook.md`, `foundry/cache/DeployHafnirUniswapV3FeeRouter.s.sol/4663/dry-run/run-latest.json`, `fee-router.test.ts` (8 tests) | `src/lib/services/trading-evm/HafnirUniswapV3FeeRouter.sol`, `foundry/script/DeployHafnirUniswapV3FeeRouter.s.sol`, `foundry/test/DeployHafnirFeeRouter.t.sol`, `foundry/test/HafnirFeeRouter*.t.sol` | Run live `--broadcast` deployment via hardware wallet/keystore and verify contract source on Blockscout (`https://robinhoodchain.blockscout.com/api`) | Verified Safe multisig + funded deployer EOA (`0.005–0.02 ETH` on Chain `4663`) + explicit deploy authorization | **Yes** (deployer gas) | **Yes** |
| **Treasury configuration** | `NOT STARTED` | `docs/robinhood-deployment-runbook.md` §1.3 (requires Safe `getOwners()`, `getThreshold()`, `0.0001 ETH` inbound test, threshold outbound test, fork test) | `docs/robinhood-deployment-runbook.md`, `foundry/test/HafnirFeeRouter.fork.t.sol` | Provision/verify Safe Multisig on Chain `4663` and set `HAFNIR_ROBINHOOD_TREASURY` | Human/treasury Safe custody & Chain `4663` ETH | **Yes** | **Yes** |
| **RPC configuration** | `IMPLEMENTED` | `docs/robinhood-deployment-runbook.md` §1.4, `src/lib/services/trading-evm/config.ts` (`DEFAULT_ROBINHOOD_RPC_URL` + `ROBINHOOD_RPC_FALLBACK_URL`) | `src/lib/services/trading-evm/config.ts`, `src/lib/market-engine/providers/robinhood-rpc.ts` | Configure & verify primary `ROBINHOOD_RPC_URL` and secondary `ROBINHOOD_RPC_FALLBACK_URL` in production env | Production hosting secret sync | **No** | **No** |
| **Database migrations** | `IMPLEMENTED` | `drizzle/0010_nappy_frog_thor.sql` (`evm_trade_execution`), `drizzle/0011_equal_photon.sql` (`platform_fee_ledger`) | `drizzle/0010_nappy_frog_thor.sql`, `drizzle/0011_equal_photon.sql`, `docs/robinhood-deployment-runbook.md` §6 | Run `pnpm db:migrate` and verify `evm_trade_execution` exists in target production DB | Target DB access | **No** | **No** |
| **Feature flags** | `PRODUCTION CONFIGURED` | `docs/robinhood-deployment-runbook.md` (`ROBINHOOD_TRADING_ENABLED="false"`, `NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED="false"`) | `src/lib/services/trading-evm/config.ts`, `src/app/api/trade/status/route.ts` | Keep disabled until contract deployment, Blockscout verification, DB migration, and canary pass | Contract deploy + canary + explicit authorization | **No** | **Yes** |
| **Transaction execution** | `TESTED` | `robinhood-trading.test.ts` (14 tests), `robinhood-swap-panel.test.tsx` (8 tests) | `src/lib/services/trading-evm/execution.ts`, `src/lib/services/trading-evm/quoter.ts`, `src/features/trading/components/RobinhoodSwapPanel.tsx` | Execute live mainnet BUY + SELL canary on Chain `4663` after router deployment | Deployed `HafnirUniswapV3FeeRouter` + funded trader wallet on Chain `4663` | **Yes** | **Yes** |
| **Fee verification** | `TESTED` | `robinhood-trading.test.ts`, `fee-router.test.ts`, `reconciliation.ts` | `src/lib/services/trading-evm/reconciliation.ts`, `src/lib/services/fee-ledger/index.ts` | Verify `100 bps` ETH fee forwarding to `HAFNIR_ROBINHOOD_TREASURY` Safe on live Chain `4663` canary | Deployed router + live canary | **Yes** | **Yes** |
| **Monitoring and failure handling** | `TESTED` | `src/app/api/trade/status/route.ts`, `src/app/api/trade/fail/route.ts`, `robinhood-swap-panel.test.tsx` | `src/app/api/trade/status/route.ts`, `src/app/api/trade/fail/route.ts`, `src/lib/services/trading-evm/config.ts` | Verify live `/api/trade/status?network=robinhood` & rollback drill post-deploy | Deployed router & app | **No** | **No** |

---

### Phase 6 — Integration and Release

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Cross-product integration** | `IN PROGRESS` | Commit `53f06e3` (product separation & Launchpad -> Spots/Trenches routing), commit `4edddc7` (Rewards & Payouts) | `src/components/layout/*`, `src/features/network/NetworkContext.tsx`, `src/lib/navigation.ts` | End-to-end cross-product flow verification (Auth -> Launch -> Trenches/Spots -> Trade -> Trader/Competition -> Rewards) | Phase 3 audit + Phase 5 live verification | **Yes** (trade/launch steps) | **No** |
| **End-to-end regression testing** | `IN PROGRESS` | Unit/integration suite (`vitest`) & `tsc --noEmit` active | `vitest.config.ts`, `src/**/__tests__/*` | Run full E2E regression against staging/prod build after Phase 5 | Phase 5 readiness | **Yes** | **No** |
| **Security and operational review** | `NOT STARTED` | Pending consolidated Phase 3 audit & Phase 5 evidence | `docs/solana-e3-runbook.md`, `docs/robinhood-deployment-runbook.md` | Execute consolidated Phase 3 audit + Phase 5 security/ops sign-off | Phase 3 & Phase 5 completion | **No** | **Yes** |
| **Private beta readiness** | `BLOCKED` | Blocked by Solana Step 5.4 canary, Robinhood Chain deployment, and consolidated Phase 3 audit | `docs/MASTER_ROADMAP.md` | Clear all Phase 3, 4, 5, and 6 pre-beta gates | External wallet/treasury/deploy blockers | **Yes** | **Yes** |
| **Private beta** | `NOT STARTED` | — | — | Controlled invite-only beta | Private beta readiness | **Yes** | **Yes** |
| **Public launch clearance** | `NOT STARTED` | — | — | Final sign-off to enable public access & live trading flags | Private beta completion | **Yes** | **Yes** |

---

### Deferred

> **Deferred Policy:** **Perps** must remain **DEFERRED** until all four initial products (**Spots**, **Trenches**, **Token Launch**, **HAFNIR Competition**) are operational.

| Milestone | Status | Evidence / Source | Relevant File Paths | Outstanding Work | Dependencies / Blockers | Funded-Wallet Testing? | Explicit Auth? |
|---|---|---|---|---|---|---|---|
| **Perps** | `DEFERRED` | `src/app/(platform)/perps/page.tsx` ("PERPS Coming Soon. / Unavailable"), commit `53f06e3` | `src/app/(platform)/perps/page.tsx`, `src/app/api/markets/perps/route.ts`, `src/app/api/markets/perps/[symbol]/route.ts`, `src/app/api/markets/orderbook/route.ts` | Do not activate or build execution until all 4 initial products are operational | Initial 4 products operational | **No** (deferred) | **Yes** |
| **Hyperliquid integration** | `DEFERRED` | `src/lib/market-engine/providers/hyperliquid.ts`, `src/app/api/markets/perps/*` | `src/lib/market-engine/providers/hyperliquid.ts`, `src/lib/market-engine/services/market-engine.ts` | Read-only discovery adapter exists; execution & margin integration deferred | Perps activation | **No** (deferred) | **Yes** |
| **Long-term sovereign blockchain development** | `DEFERRED` | Project scope | — | Deferred long-term R&D | Public launch & platform maturity | **No** | **Yes** |

---

## 4. Product Readiness Matrix

| Product | Discovery / Read-Only UI | Market Data / Metadata | Execution Code | Automated Tests | Live Mainnet Verified | Blocking Gap |
|---|---|---|---|---|---|---|
| **Spots** | `TESTED` | `TESTED` | `TESTED` | `TESTED` | **No** | Solana Step 5.4 canary (`0.025 SOL` wallet) & Robinhood Chain router deployment |
| **Trenches** | `TESTED` | `TESTED` | `TESTED` | `TESTED` | **No** | Continuous Pump.fun webhook emitter (`IN PROGRESS`) & Solana Step 5.4 canary |
| **Token Launch** | `TESTED` | `TESTED` | `TESTED` | `TESTED` | **No** | `METEORA_DBC_CONFIG_*` env (for bonding curve) & live funded-wallet launch smoke test |
| **HAFNIR Competition** | `TESTED` | `TESTED` | `TESTED` (Rankings & Rewards UI/API) | `TESTED` | **No** | Competition economics (`not_configured`) & live treasury payout execution workflow |
| **Perps** | `DEFERRED` (Coming Soon UI) | `DEFERRED` (Hyperliquid adapter exists) | `NOT STARTED` | `DEFERRED` | **No** | Explicitly **DEFERRED** until initial 4 products are operational |

---

## 5. Blockchain Readiness Matrix

| Chain | Fee Infrastructure Code | Contract / Treasury Custody | RPC Config | DB Migrations | Trading Flags | Live Canary / Fee Proof |
|---|---|---|---|---|---|---|
| **Solana (Mainnet-Beta)** | `TESTED` (`126/126` targeted tests; Step 5.4 BUY fee-denomination fix implemented) | `LIVE VERIFIED` (Treasury `4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ`, WSOL ATA `A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS` finalized slot `480967849`, Neon reconciled) | `PRODUCTION CONFIGURED` (Helius mainnet in `.env.local`; `verifyFeeAccountOnChain` passed) | `LIVE VERIFIED` (`0009`, `0011`, `0019` reconciled on Neon) | `false` (disabled) | `BLOCKED` — Registered trader wallet `GGvDJmAbnksTzfHieZBPq2BevurMgeS9PXUbRGQDMJbf` has `0` lamports; requires `>= 0.025 SOL` + explicit auth |
| **Robinhood Chain (`4663`)** | `TESTED` (`HafnirUniswapV3FeeRouter.sol`, `fee-router.test.ts`, `robinhood-trading.test.ts`, Foundry dry-run) | `NOT STARTED` (Safe multisig verification & `HAFNIR_ROBINHOOD_TREASURY` pending) | `IMPLEMENTED` (Primary + fallback `viem` transport; prod env pending) | `IMPLEMENTED` (`0010`, `0011`; prod migration verification pending) | `false` (disabled) | `NOT STARTED` — Pending Safe verification, `--broadcast` deploy, Blockscout verification, and live canary |

---

## 6. External Blockers

1. **Solana Step 5.4 Mainnet Canary Wallet Funding (`BLOCKED`):**
   - Registered trader wallet `GGvDJmAbnksTzfHieZBPq2BevurMgeS9PXUbRGQDMJbf` is unfunded (`0` lamports SOL, no `TRUMP` ATA).
   - **Required:** User-controlled Solana wallet funded with at least **`0.025 SOL`** (`25,000,000` lamports) + explicit authorization to execute the controlled `0.01 SOL` BUY + `100%` SELL canary.
2. **Robinhood Chain (`4663`) Safe Multisig & Deployer Funding (`BLOCKED`):**
   - Requires verified Safe multisig (`HAFNIR_ROBINHOOD_TREASURY`) on Chain `4663` (owners, threshold, inbound/outbound test, fork test) and funded hardware/keystore deployer EOA (`0.005–0.02 ETH`) + explicit `--broadcast` authorization.
3. **Continuous Pump.fun Webhook Emitter (`IN PROGRESS` / External Config):**
   - `POST /api/markets/ingest/webhook` is implemented, but live continuous Pump.fun launch ingestion requires an external Helius/indexer webhook subscription and `INGESTION_WEBHOOK_SECRET` / `HELIUS_WEBHOOK_SECRET`.
4. **Meteora DBC Partner Config & Competition Economics (`NOT STARTED` / Business Config):**
   - Bonding-curve token launches require `METEORA_DBC_CONFIG_MAINNET` / `METEORA_DBC_CONFIG_DEVNET`.
   - Competition/referral reward amounts require business configuration (`economicsStatus: "not_configured"` in `src/lib/services/leaderboard.ts`).

---

## 7. Deferred Work

- **Perps UI & Order Execution** (`src/app/(platform)/perps/page.tsx`) — Intentionally gated as *Unavailable · Coming Soon*.
- **Hyperliquid Perpetuals Execution & Margin Integration** (`src/lib/market-engine/providers/hyperliquid.ts`) — Read-only market discovery adapter exists; trading/margin/funding execution is deferred.
- **Long-Term Sovereign Blockchain Development** — Post-launch R&D.

---

## 8. Next Recommended Checkpoint

1. **Consolidated Phase 3 Audit (No Funded Wallet Required):**
   - Conduct the single consolidated Phase 3 audit across `3.1`–`3.5` (`Solana fee integrity`, `Trader overview/history APIs`, `Dashboard/history UI`, `Leaderboards/Competition APIs`, and `Referrals`) and commit the clean working-tree changes (`docs/solana-e3-runbook.md`, `drizzle/0019_strong_paibok.sql`, Step 5.4 fix, `docs/MASTER_ROADMAP.md`) once reviewed.
2. **In Parallel — Unblock Solana Step 5.4 Canary (Requires Funded Wallet + Explicit Auth):**
   - Fund a user-controlled Solana trader wallet with **`>= 0.025 SOL`**, authorize Step 5.4 canary execution, run 1 BUY (`0.01 SOL` `WSOL -> TRUMP`) + 1 SELL (`100% TRUMP -> WSOL`), capture both with `scripts/solana-evidence.ts`, and verify `verdict: "PASS"` + DB reconciliation before considering `SOLANA_TRADING_ENABLED="true"`.
