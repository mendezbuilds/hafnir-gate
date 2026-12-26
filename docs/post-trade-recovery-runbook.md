# HAFNIR — Automated Post-Trade & Launch Recovery Runbook

This runbook covers configuration, scheduling, security, and operational monitoring for Phase 2 recovery infrastructure (`POST`/`GET /api/internal/post-trade-recovery`).

> **Do not enable the schedule in production until migration `0028_lowly_randall_flagg.sql` is applied to live Supabase and `CRON_SECRET` is configured in Vercel Production.**

---

## 1. Environment Variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `CRON_SECRET` | **Yes** | — | Dedicated bearer/header secret (min `16` chars, recommend `openssl rand -base64 32`). Returns `503` if unset or too short; `401` on missing/invalid credentials. |
| `POST_TRADE_LOCK_TIMEOUT_MS` | No | `5000` | Transaction-local PostgreSQL `SET LOCAL lock_timeout` (clamped `250`–`30000` ms). Fails fast under contention so workers roll back cleanly and retry later. |
| `POST_TRADE_LEASE_DURATION_MS` | No | `120000` | Atomic worker lease duration (clamped `5000`–`900000` ms) on `trade_attribution_snapshot.lease_expires_at` and `native_token_launch.effects_lease_expires_at`. |

## 2. Authentication Rules

- Accepted headers:
  - `Authorization: Bearer <CRON_SECRET>` *(Vercel Cron standard)*
  - `x-cron-secret: <CRON_SECRET>`
- Comparison uses SHA-256 digest + `crypto.timingSafeEqual` (`constantTimeEqualStrings`).
- Query-string secrets (`?secret=`, `?token=`, `?cron_secret=`) are explicitly rejected (`401`) to avoid leaking credentials in HTTP access logs.
- All responses use `Cache-Control: no-store`.

## 3. Activating Scheduled Execution on Vercel

After migration `0028` is applied and `CRON_SECRET` is saved in **Vercel → Settings → Environment Variables**, add a `vercel.json` at the repo root:

```json
{
  "crons": [
    {
      "path": "/api/internal/post-trade-recovery?limit=50&launchLimit=25",
      "schedule": "*/5 * * * *"
    }
  ]
}
```

Vercel automatically sends `Authorization: Bearer <CRON_SECRET>` on each scheduled invocation. Every 5 minutes balances rapid recovery with minimal Supabase load.

*(Note: on Vercel Hobby plans, crons run at most once per day. If using Hobby during early rollout, either trigger `POST /api/internal/post-trade-recovery` from an external free scheduler such as GitHub Actions with `Authorization: Bearer ${{ secrets.CRON_SECRET }}`, or run daily on Hobby.)*

## 4. State Machine & Lease Safety

Both `trade_attribution_snapshot` (`referral`, `arena`, `xp`, `achievements`) and `native_token_launch` (`quest`, `xp`, `achievements`) share the same safeguards:

1. **Atomic lease claim:** `UPDATE ... WHERE <incomplete> AND (status <> 'processing' OR lease_expires_at IS NULL OR lease_expires_at <= now())`. Active unexpired leases cannot be stolen.
2. **Stale lease recovery:** Workers crashing mid-run leave `processing` rows whose lease expires after `POST_TRADE_LEASE_DURATION_MS`, making them eligible for automatic reclamation on the next recovery run.
3. **Owner fencing:** Every stage transaction and finalize transaction verifies `processing_owner === ownerId` under `FOR UPDATE` locks (`"user"` → target row). A stalled worker whose lease expired can never overwrite a newer worker's state.
4. **Transaction-local lock timeout:** Every stage/finalize transaction sets `SET LOCAL lock_timeout = '<ms>ms'`. Lock timeout (`55P03`) rolls back only that stage transaction cleanly; prior completed stages remain intact and the row stays retriable.
5. **Starvation & poison-pill protection:** Retry queries filter by `attempts < maxAttempts` (default `10`), `retryCooldownMs` (default `60000` ms for non-processing rows), LRU ordering (`last_attempt_at ASC NULLS FIRST`), and reserve `30%` of the trade budget for missing-snapshot backfills (Solana + EVM merged chronologically).

## 5. Manual Recovery Example

```bash
curl -X POST "https://app.hafnir.systems/api/internal/post-trade-recovery" \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"executionKey":"solana:<execution_id>"}'
```

## 6. Structured Log Event

Each run logs one JSON line (`event: "post_trade_recovery_run"`) containing `trigger`, `executedAt`, `durationMs`, `ok`, and per-domain counts (`attempted`, `completed`, `partialFailures`, `leaseBusy`, `errorCount`, `fatalError`) with secrets redacted and no PII.

HTTP status codes:
- `200`: both trade and launch recovery ran cleanly (individual row errors remain in `trades.errors` / `launches.errors`).
- `207`: one domain encountered a fatal error while the other continued independently.
- `400`: invalid parameters or malformed JSON body.
- `401`: missing/invalid secret or query-string secret attempt.
- `503`: `CRON_SECRET` is missing or shorter than 16 characters.
