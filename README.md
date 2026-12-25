<div align="center">

<img src="public/images/hafnir/citadel-hero.jpg" alt="HAFNIR Gate" width="100%" />

# HAFNIR Gate

**Non-custodial multi-chain trading, token launchpad, and competitive trader ecosystem.**

Built for **Solana** and **Robinhood Chain (Chain ID `4663`)** — combining spot execution, early-stage token discovery, bonding-curve launches, on-chain fee reconciliation, Arena progression, and verified-volume referrals in one unified Web3 application.

<p>
  <img alt="Stage" src="https://img.shields.io/badge/Stage-Stabilization%20%2F%20Pre--Launch-19e6a2?style=flat-square&labelColor=0b1114" />
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-16.4-f4f8fa?style=flat-square&labelColor=0b1114" />
  <img alt="React" src="https://img.shields.io/badge/React-19.3-61dafb?style=flat-square&labelColor=0b1114" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178c6?style=flat-square&labelColor=0b1114" />
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-17%20%2B%20Drizzle-19e6a2?style=flat-square&labelColor=0b1114" />
  <img alt="Chains" src="https://img.shields.io/badge/Chains-Solana%20%7C%20Robinhood%204663-84fbe0?style=flat-square&labelColor=0b1114" />
</p>

</div>

---

## What Is HAFNIR?

**HAFNIR Gate** (`hafnir-platform`) is a full-stack, non-custodial Web3 trading and digital financial ecosystem engineered to bring every core stage of the on-chain trader lifecycle into one coherent product:

- **Spot & Swap Trading** — Non-custodial swap preparation, quoting, execution, and on-chain fee reconciliation across **Solana** (Jupiter v6) and **Robinhood Chain `4663`** (Uniswap v3 + custom Solidity `HafnirUniswapV3FeeRouter`).
- **Trenches Discovery** — Early-stage and Pump.fun bonding-curve token discovery, inspection, graduation tracking, and market ingestion pipelines.
- **Token Launchpad** — Solana **Meteora Dynamic Bonding Curve (DBC)** → **DAMM v2** migration with fixed `1B`-supply configuration, plus Robinhood Chain ERC-20 & Uniswap v3 pool creation flows, creator rewards, and launch analytics.
- **Arena & Progression** — Daily/weekly missions, special quests, seasonal campaigns, leaderboards, XP & levels (tracked separately from campaign rewards), streaks, and achievements.
- **Referrals & Rewards** — Referral attribution, verified-volume accrual, reward ledger accounting, and payout request workflows.
- **Trader Identity** — Passwordless Email OTP, Google OAuth, and SIWS/SIWE wallet authentication with multi-wallet linking and public trader profiles.

> **Safety & Custody Posture:** HAFNIR never holds user private keys or custodies user funds. Live trading flags (`SOLANA_TRADING_ENABLED` and `ROBINHOOD_TRADING_ENABLED`) default to `"false"` pending funded mainnet canary verification and final deployment gates.

---

## Who It's Built For

| Audience | What HAFNIR Gives Them |
|---|---|
| **Active On-Chain Traders** | Unified Solana & Robinhood Chain spot trading, charts (`lightweight-charts`), portfolio tracking, activity history, and early-stage *Trenches* discovery. |
| **Token Creators & Launchers** | Standardized token launches with transparent bonding-curve mechanics (Meteora DBC → DAMM v2), fixed-supply defaults, migration tracking, and creator revenue tools. |
| **Competitive Traders** | Structured *Arena* missions, quests, seasonal campaigns, leaderboards, achievements, XP/level progression, and shareable trader identity profiles. |
| **Community Builders & Affiliates** | Attributable referral links backed by verified on-chain trade snapshots and auditable reward ledgers. |

---

## Current Stage

**Status: Active Stabilization / Pre-Launch Engineering** *(not yet open for real-money public launch).*

This repository represents substantial end-to-end engineering work across frontend, APIs, database schema, Solidity contracts, and automated tests. The table below distinguishes verified engineering progress from remaining launch gates:

| Area | Status | Details |
|---|---|---|
| **Core Platform & Auth** | `Implemented & Tested` | Better Auth (Email OTP via Resend, Google OAuth, SIWS/SIWE wallet auth), multi-wallet linking, onboarding, and role/capability guards. |
| **Database & Security** | `Live Configured (PG 17)` | Live Supabase PostgreSQL `17.11` migrated through **`0027`** (`28` SQL migrations). All **`42 / 42`** `public` tables have **RLS enabled** with zero permissive policies and server-only `postgres` access (`anon`/`authenticated` revoked). |
| **Post-Trade Reliability** | `Tested (PG 17 Integration)` | Phase 1 per-stage ACID recovery state machine on `trade_attribution_snapshot` with `FOR UPDATE` locking, idempotent ledger upserts, mismatch gating, retry starvation protection, and error redaction (`14/14` PG integration tests + `80/80` unit tests passing). |
| **Solana & EVM Trading** | `Implemented & Unit/Contract Tested` | Jupiter v6 + Meteora DBC/DAMM v2 execution, `HafnirUniswapV3FeeRouter` Foundry suite, on-chain fee reconciliation, and durable treasury ATA ledger. Live trading flags remain **`"false"`**. |
| **Arena, Referrals & Rewards** | `In Stabilization` | Schema, services, and UI implemented; scheduled retry worker for `retryPendingTradeEffects()` and Phase 2 referral threshold/payout polish remain before public launch. |
| **Perpetuals / Hyperliquid** | `Deferred` | Intentionally deferred until Spot, Trenches, Launchpad, and Competition are live-verified. |

### Remaining Gates Before Public Launch
1. **Production Deployment Alignment** — Merge `chore/baseline-2026-12-24` into `master` and verify Vercel production environment variables (`DATABASE_URL`, `DIRECT_DATABASE_URL`, `BETTER_AUTH_*`, `RESEND_*`) for `app.hafnir.systems`. *(The live `master` branch still runs the legacy Neon-only HTTP driver while the database is on Supabase PG `17`.)*
2. **Background Recovery & Phase 2** — Schedule `retryPendingTradeEffects()` on a cron/worker, finalize referral eligibility threshold rules, and complete payout UI/workflow polish.
3. **Mainnet Canaries** — Execute funded wallet BUY/SELL canary verification on Solana and deploy/verify `HafnirUniswapV3FeeRouter` on Robinhood Chain `4663` before flipping live trading flags on.

For the full milestone-by-milestone tracker, see [docs/MASTER_ROADMAP.md](docs/MASTER_ROADMAP.md).

---

## Screenshots & Visual Preview

### Authentication & Onboarding (Live Local Build)

| Sign Up & Multi-Method Onboarding (`/signup`) | Sign In (`/login`) |
| :---: | :---: |
| <img src="docs/screenshots/signup.png" alt="HAFNIR Sign Up page" width="100%" /> | <img src="docs/screenshots/login.png" alt="HAFNIR Sign In page" width="100%" /> |

> *Platform workspace routes (`/dashboard`, `/trade`, `/trenches`, `/launchpad`, `/arena`, `/portfolio`, `/profile`, `/rewards`, `/referrals`) are session-gated behind `requireServerSession()` and require authentication. Screenshots above were captured directly from the local Next.js build on `chore/baseline-2026-12-24`.*

### Product Art Direction (Liquid Glass / Obsidian & Emerald)

| HAFNIR Arena & Competition | Portfolio & Vault Identity |
| :---: | :---: |
| <img src="public/images/hafnir/competition-trophy.jpg" alt="HAFNIR Competition visual" width="100%" /> | <img src="public/images/hafnir/portfolio-vault.jpg" alt="HAFNIR Portfolio Vault visual" width="100%" /> |

---

## Product Pillars & Routes

| Pillar | App Routes | Key Capabilities |
|---|---|---|
| **Auth & Identity** | `/login`, `/signup`, `/verify-email`, `/onboarding/profile`, `/settings` | Email OTP, Google OAuth, SIWS/SIWE wallet sign-in, multi-wallet linking, account capabilities |
| **Dashboard & Portfolio** | `/dashboard`, `/portfolio`, `/assets`, `/activity` | Portfolio overview, asset balances, unified activity timeline |
| **Trading & Markets** | `/trade`, `/trenches` | Solana & Robinhood Chain spot trading, charts, bonding-curve token discovery & graduation tracking |
| **Token Launchpad** | `/launchpad`, `/create-token`, `/launchpad/my-launches`, `/launchpad/tokens/[network]/[address]` | Meteora DBC → DAMM v2 & Robinhood ERC-20 launches, token analytics, creator management |
| **Arena & Competitions** | `/arena`, `/competition` | Daily/weekly missions, special quests, seasonal campaigns, leaderboards, streaks, XP & badges |
| **Rewards & Referrals** | `/rewards`, `/rewards/certificates/[referenceId]`, `/referrals` | Referral attribution, verified-volume accrual, claimable reward records, certificates |
| **Trader Profiles** | `/trader`, `/profile`, `/profile/[username]` | Public trader identity, stats, achievements, launch & activity visibility controls |
| **Admin Operations** | `/admin/dbc-devnet-config`, `/admin/treasury-ata` | Capability-gated DBC config & durable treasury ATA management |
| **Perpetuals** | `/perps` | *Deferred roadmap placeholder* |

---

## Architecture & Engineering Highlights

- **Verified Codebase Footprint:** `27` App Router pages · `73` API routes · `14` feature modules · `29` shared UI components · `28` SQL migrations · `104` automated test files.
- **Dual-Chain Execution & Fee Routing:**
  - **Solana:** `@solana/web3.js`, Jupiter v6 quote/swap execution, Meteora Dynamic Bonding Curve SDK, DAMM v2 migration handling, and a durable treasury ATA broadcast ledger.
  - **Robinhood Chain (`4663`):** `viem` + `wagmi` + custom Solidity `HafnirUniswapV3FeeRouter` with Foundry unit, fork, fuzz, and invariant tests.
- **Reliable Post-Trade Processing Pipeline:**
  - Confirmed, reconciled trades create a durable `trade_attribution_snapshot` tracking four independent completion stages: **referral accrual**, **Arena progress**, **XP progression**, and **achievements**.
  - Deterministic `user` → `snapshot` `FOR UPDATE` row locking prevents race conditions and double-credits under concurrent retries.
  - Solana `mismatch` trades are explicitly gated out of downstream rewards; retry selection prevents poison-pill starvation and redacts connection URIs/tokens before persisting `last_error`.
- **Database Security & Integrity:**
  - Serverless-safe PostgreSQL pooling via `pg` + `drizzle-orm/node-postgres` (with Neon HTTP fallback preserved for legacy `.neon.tech` URLs).
  - All `42` `public` tables in Supabase enforce Row Level Security with zero permissive policies and server-only access.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Framework & UI** | Next.js `16.4.6` (App Router), React `19.3.0`, TypeScript `5`, Tailwind CSS `4`, `lucide-react`, `lightweight-charts` |
| **State & Validation** | TanStack Query `5`, Zustand `5`, Zod `4` |
| **Auth & Email** | Better Auth `1.7` (Email OTP, Google OAuth, custom wallet plugin), Resend `6` |
| **Database** | PostgreSQL `17` (Supabase), Drizzle ORM `0.45`, Drizzle Kit `0.31`, `pg` |
| **Solana** | `@solana/web3.js`, Wallet Adapter, `@meteora-ag/dynamic-bonding-curve-sdk`, `tweetnacl`, `bs58` |
| **EVM / Robinhood `4663`** | `viem`, `wagmi`, `@walletconnect/ethereum-provider`, Solidity + Foundry |
| **Testing & Tooling** | Vitest `5`, React Testing Library, ESLint `9`, `pnpm` `12` |

---

## Project Structure

```text
├── drizzle/                    # 28 ordered SQL migrations & Drizzle snapshots (0000–0027)
├── docs/
│   ├── MASTER_ROADMAP.md       # Authoritative milestone & launch-gate tracker
│   ├── solana-e3-runbook.md    # Solana reconciliation & canary runbook
│   ├── robinhood-deployment-runbook.md
│   └── screenshots/            # README UI screenshots
├── foundry/                    # Solidity deployment scripts, mocks & Foundry tests
├── public/images/hafnir/       # Brand art & visual assets
├── src/
│   ├── app/                    # Next.js App Router: (auth), (platform), admin, 73 API routes
│   ├── components/             # Design system & shared layout shell (Liquid Glass UI)
│   ├── features/               # 14 domain feature modules (trading, launchpad, arena, auth, etc.)
│   └── lib/
│       ├── auth/               # Better Auth config, wallet plugin, session & capability guards
│       ├── db/                 # Drizzle schema & PostgreSQL client
│       ├── email/              # Resend client & branded HTML templates
│       └── services/           # Trading, fee reconciliation, DBC/DAMM v2, Arena, XP, referrals, recovery
└── .env.example                # Documented environment variable template
```

---

## Local Development

### Prerequisites
- **Node.js** `20+`
- **pnpm** `12+`
- **PostgreSQL** `17` (local Docker or Supabase)

### Setup

```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment variables
cp .env.example .env.local
# Fill in DATABASE_URL, DIRECT_DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL,
# NEXT_PUBLIC_APP_URL, and optional Resend / Google OAuth / RPC provider keys.

# 3. Run database migrations
pnpm db:migrate

# 4. Start the development server
pnpm dev
```

### Verification Commands

```bash
pnpm typecheck   # TypeScript check (tsc --noEmit)
pnpm lint        # ESLint
pnpm test        # Vitest unit & component suites
pnpm build       # Production Next.js build
```

---

## Documentation & Runbooks

- [Master Roadmap Tracker](docs/MASTER_ROADMAP.md)
- [Solana E3 Reconciliation Runbook](docs/solana-e3-runbook.md)
- [Robinhood Chain Deployment Runbook](docs/robinhood-deployment-runbook.md)

---

## Author

Built and engineered by **MendezBuilds** — [github.com/mendezbuilds/hafnir-gate](https://github.com/mendezbuilds/hafnir-gate).

*Private portfolio project — no open-source license is granted unless explicitly added.*
