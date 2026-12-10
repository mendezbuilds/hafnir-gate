import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

type DatabaseInstance = ReturnType<typeof drizzle<typeof schema>>;

let cachedDb: DatabaseInstance | null = null;

/**
 * Lazily initializes the Neon HTTP Drizzle client so build-time imports do not require DATABASE_URL.
 */
export function getDb(): DatabaseInstance {
  if (cachedDb) {
    return cachedDb;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Set it in .env.local to connect to Neon PostgreSQL.",
    );
  }

  const sql = neon(databaseUrl);
  cachedDb = drizzle(sql, { schema });
  return cachedDb;
}

export { schema };
