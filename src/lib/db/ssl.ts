import { readFileSync } from "node:fs";

export type PostgresSslConfig =
  | undefined
  | {
      rejectUnauthorized: true;
      ca: string;
    };

export function isLocalDatabaseUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

export function isNeonDatabaseUrl(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith(".neon.tech");
  } catch {
    return url.includes(".neon.tech");
  }
}

/**
 * Loads the Supabase / PostgreSQL CA certificate from env vars.
 * Supports:
 * - `DATABASE_CA_CERT` (inline PEM or single-line string with escaped `\n`)
 * - `DATABASE_CA_CERT_PATH` (absolute/relative path to a `.crt`/`.pem` file)
 */
export function resolveDatabaseCaCert(): string | null {
  const inline = process.env.DATABASE_CA_CERT?.trim();
  if (inline) {
    return inline.includes("\\n") ? inline.replaceAll("\\n", "\n") : inline;
  }

  const certPath = process.env.DATABASE_CA_CERT_PATH?.trim();
  if (certPath) {
    const contents = readFileSync(certPath, "utf8").trim();
    if (contents) {
      return contents;
    }
  }

  return null;
}

/**
 * Builds strict TLS settings for PostgreSQL connections.
 * - Local URLs (`localhost`, `127.0.0.1`, `::1`): no TLS required (`undefined`).
 * - Non-local URLs (Supabase / remote Postgres): enforces `rejectUnauthorized: true`
 *   with the CA certificate from `DATABASE_CA_CERT` (or `DATABASE_CA_CERT_PATH`).
 *   Fails clearly if the certificate is missing.
 */
export function resolvePostgresSslConfig(
  databaseUrl: string,
): PostgresSslConfig {
  if (!databaseUrl || isLocalDatabaseUrl(databaseUrl)) {
    return undefined;
  }

  const ca = resolveDatabaseCaCert();
  if (!ca) {
    throw new Error(
      "DATABASE_CA_CERT is required for non-local PostgreSQL connections to verify TLS certificates. Set DATABASE_CA_CERT (PEM contents) or DATABASE_CA_CERT_PATH.",
    );
  }

  return {
    rejectUnauthorized: true,
    ca,
  };
}
