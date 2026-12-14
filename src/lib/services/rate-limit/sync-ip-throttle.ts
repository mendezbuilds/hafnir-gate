import { isIP } from "node:net";
import type { NextRequest } from "next/server";

const SYNC_IP_WINDOW_MS = 60_000;
const SYNC_IP_MAX_REQUESTS = 3;
const MAX_TRACKED_IP_BUCKETS = 10_000;

interface IpBucket {
  count: number;
  windowStartMs: number;
}

const ipBuckets = new Map<string, IpBucket>();

function extractValidIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return isIP(trimmed) !== 0 ? trimmed : null;
}

/**
 * Extracts the client IP from trusted deployment proxy headers without trusting
 * client-supplied leftmost `X-Forwarded-For` entries.
 */
export function getTrustedClientIp(request: NextRequest): string {
  const vercelIp = extractValidIp(
    request.headers.get("x-vercel-forwarded-for")?.split(",")[0],
  );
  if (vercelIp) return vercelIp;

  const cfIp = extractValidIp(request.headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;

  const realIp = extractValidIp(request.headers.get("x-real-ip"));
  if (realIp) return realIp;

  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((p) => p.trim()).filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const valid = extractValidIp(parts[i]);
      if (valid) return valid;
    }
  }

  return "unknown";
}

function pruneIpBuckets(nowMs: number): void {
  for (const [key, bucket] of ipBuckets.entries()) {
    if (nowMs - bucket.windowStartMs >= SYNC_IP_WINDOW_MS) {
      ipBuckets.delete(key);
    }
  }
  while (ipBuckets.size >= MAX_TRACKED_IP_BUCKETS) {
    const oldestKey = ipBuckets.keys().next().value;
    if (oldestKey === undefined) break;
    ipBuckets.delete(oldestKey);
  }
}

/**
 * Lightweight, zero-DB per-IP throttle (3 req/min) executed before any PostgreSQL
 * writes or distributed cooldown checks.
 *
 * Limitation: in-memory per server/serverless isolate (not globally shared across
 * multiple instances); global cross-instance protection is enforced by PostgreSQL
 * `discovery_sync` cooldown.
 */
export function checkTrenchesSyncIpRateLimit(
  clientIp: string,
  nowMs = Date.now(),
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const existing = ipBuckets.get(clientIp);
  if (!existing || nowMs - existing.windowStartMs >= SYNC_IP_WINDOW_MS) {
    if (!existing && ipBuckets.size >= MAX_TRACKED_IP_BUCKETS) {
      pruneIpBuckets(nowMs);
    }
    ipBuckets.set(clientIp, { count: 1, windowStartMs: nowMs });
    return { allowed: true };
  }

  if (existing.count >= SYNC_IP_MAX_REQUESTS) {
    const elapsed = Math.max(0, nowMs - existing.windowStartMs);
    const retryAfterSec = Math.max(
      1,
      Math.ceil((SYNC_IP_WINDOW_MS - elapsed) / 1000),
    );
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true };
}

export function resetTrenchesSyncIpRateLimitForTests(): void {
  ipBuckets.clear();
}
