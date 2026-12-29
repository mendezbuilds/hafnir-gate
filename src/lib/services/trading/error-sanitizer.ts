const INTERNAL_ERROR_PATTERN =
  /https?:\/\/|wss?:\/\/|postgres(?:ql)?:\/\/|rpc error|econnrefused|econnreset|etimedout|enotfound|fetch failed|socket hang up|aborterror|database error|sqlstate|syntax error|relation "|column "|duplicate key|violates .* constraint|drizzle|pg_|stack trace|\n\s*at\s+|\{"|"Custom":/i;

/**
 * Prevents leaking URLs, RPC/network errors, SQL/DB errors, stack traces, or raw JSON
 * error objects to API clients while preserving safe user-facing validation messages.
 */
export function sanitizeTradeApiError(
  message: string | null | undefined,
  fallback: string,
): string {
  const trimmed = message?.trim();
  if (!trimmed) return fallback;
  if (INTERNAL_ERROR_PATTERN.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}
