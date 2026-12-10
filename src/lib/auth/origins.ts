/**
 * Resolves trusted origins for Better Auth and SIWE/SIWS wallet challenges.
 */
export function resolveTrustedOrigins(
  baseUrl: string,
  requestOrigin?: string | null,
): string[] {
  const origins = new Set<string>();
  let isLocalBase = false;

  try {
    const parsed = new URL(baseUrl);
    origins.add(parsed.origin);
    isLocalBase =
      parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  } catch {
    origins.add("http://localhost:3000");
    isLocalBase = true;
  }

  const publicAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (publicAppUrl) {
    try {
      origins.add(new URL(publicAppUrl).origin);
    } catch {
      // ignore invalid public URL
    }
  }

  if (isLocalBase && requestOrigin) {
    try {
      const reqUrl = new URL(requestOrigin);
      if (
        (reqUrl.protocol === "http:" || reqUrl.protocol === "https:") &&
        (reqUrl.hostname === "localhost" || reqUrl.hostname === "127.0.0.1")
      ) {
        origins.add(reqUrl.origin);
      }
    } catch {
      // ignore malformed origin
    }
  }

  return Array.from(origins);
}
