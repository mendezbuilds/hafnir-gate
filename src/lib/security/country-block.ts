import type { NextRequest } from "next/server";

const COUNTRY_CODE_RE = /^[A-Z]{2}$/;

const EXEMPT_PREFIXES = [
  "/api/internal/",
  "/api/markets/ingest/",
  "/api/webhooks/",
  "/api/health",
  "/api/markets/health",
  "/blocked",
  "/terms",
  "/privacy",
  "/risk",
  "/_next/",
  "/images/",
  "/charting_library/",
] as const;

const NEW_ACTION_API_PATHS = new Set([
  "/api/trade/prepare",
  "/api/launchpad/prepare",
  "/api/rewards/payouts",
]);

/**
 * Parses `BLOCKED_COUNTRIES` env var into uppercase ISO 3166-1 alpha-2 codes.
 * Empty by default (no countries blocked).
 */
export function getBlockedCountries(rawEnv?: string): Set<string> {
  const raw = rawEnv ?? process.env.BLOCKED_COUNTRIES ?? "";
  const codes = new Set<string>();
  for (const part of raw.split(",")) {
    const code = part.trim().toUpperCase();
    if (COUNTRY_CODE_RE.test(code)) {
      codes.add(code);
    }
  }
  return codes;
}

export function getCountryFromHeaders(
  headers: Pick<Headers, "get">,
): string | null {
  const raw = headers.get("x-vercel-ip-country")?.trim().toUpperCase() ?? "";
  return COUNTRY_CODE_RE.test(raw) ? raw : null;
}

export function isCountryBlocked(
  country: string | null | undefined,
  rawBlockedEnv?: string,
): boolean {
  if (!country) return false;
  const blocked = getBlockedCountries(rawBlockedEnv);
  if (blocked.size === 0) return false;
  return blocked.has(country.trim().toUpperCase());
}

export function isCountryBlockExemptPath(pathname: string): boolean {
  if (pathname === "/favicon.ico" || pathname === "/robots.txt" || pathname === "/sitemap.xml") {
    return true;
  }
  return EXEMPT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix),
  );
}

export function isNewActionApiPath(pathname: string): boolean {
  return NEW_ACTION_API_PATHS.has(pathname);
}

/**
 * Evaluates whether a request is blocked by `BLOCKED_COUNTRIES`.
 * - Cron, internal, webhook, health, legal, confirm, status, and recovery routes are NEVER blocked.
 * - Only NEW action APIs (`POST /api/trade/prepare`, `/api/launchpad/prepare`, `/api/rewards/payouts`)
 *   and non-exempt UI pages are blocked.
 */
export function evaluateCountryAccess(params: {
  pathname: string;
  method?: string;
  headers: Pick<Headers, "get">;
  rawBlockedEnv?: string;
}): { blocked: boolean; country: string | null; isApiAction: boolean } {
  const country = getCountryFromHeaders(params.headers);
  const { pathname } = params;
  const method = (params.method ?? "GET").toUpperCase();

  if (isCountryBlockExemptPath(pathname)) {
    return { blocked: false, country, isApiAction: false };
  }

  if (pathname.startsWith("/api/")) {
    const isNewAction = method === "POST" && isNewActionApiPath(pathname);
    if (!isNewAction) {
      return { blocked: false, country, isApiAction: false };
    }
    return {
      blocked: isCountryBlocked(country, params.rawBlockedEnv),
      country,
      isApiAction: true,
    };
  }

  return {
    blocked: isCountryBlocked(country, params.rawBlockedEnv),
    country,
    isApiAction: false,
  };
}

export function checkNewActionCountryBlock(request: NextRequest): {
  blocked: boolean;
  country: string | null;
} {
  const country = getCountryFromHeaders(request.headers);
  return {
    blocked: isCountryBlocked(country),
    country,
  };
}
