import { defineConfig } from "drizzle-kit";
import { resolvePostgresSslConfig } from "./src/lib/db/ssl";

const databaseUrl =
  process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
const ssl = resolvePostgresSslConfig(databaseUrl);

export default defineConfig({
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
    ...(ssl ? { ssl } : {}),
  },
});
