import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import {
  drizzle as drizzlePg,
  type NodePgDatabase,
} from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type DatabaseInstance = NodePgDatabase<typeof schema>;
export type DatabaseTransaction = Parameters<
  Parameters<DatabaseInstance["transaction"]>[0]
>[0];
export type DbExecutor = DatabaseInstance | DatabaseTransaction;

let cachedDb: DatabaseInstance | null = null;
let cachedPool: Pool | null = null;

function isNeonUrl(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith(".neon.tech");
  } catch {
    return url.includes(".neon.tech");
  }
}

function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

/**
 * Lazily initializes the Drizzle PostgreSQL client so build-time imports do not require DATABASE_URL.
 * Uses `pg` + `drizzle-orm/node-postgres` with a small serverless-safe pool for Supabase/Postgres,
 * while retaining `@neondatabase/serverless` fallback for `.neon.tech` URLs until cutover.
 */
export function getDb(): DatabaseInstance {
  if (cachedDb) {
    return cachedDb;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Set it in .env.local to connect to PostgreSQL.",
    );
  }

  if (isNeonUrl(databaseUrl)) {
    const sql = neon(databaseUrl);
    cachedDb = drizzleNeon(sql, { schema }) as unknown as DatabaseInstance;
    return cachedDb;
  }

  cachedPool = new Pool({
    connectionString: databaseUrl,
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
    ssl: isLocalUrl(databaseUrl) ? undefined : { rejectUnauthorized: false },
  });

  cachedDb = drizzlePg(cachedPool, { schema });
  return cachedDb;
}

export { schema };
