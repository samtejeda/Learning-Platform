import type { Config } from "drizzle-kit";
import { assertLocalTestDatabaseUrl, LOCAL_TEST_DATABASE_URL } from "./lib/db/local-guard.mjs";

// drizzle-kit only (generate / check / studio). It writes SQL into migrations/
// with 14-digit timestamp names, which is what Amplify's runner applies on
// deploy; see docs/DATABASE.md. `generate` and `check` never connect.
//
// Deliberately does not read .env.local or DIRECT_URL: the only database any
// drizzle-kit command can reach from here is the throwaway local one.
const url = assertLocalTestDatabaseUrl(process.env.TEST_DATABASE_URL ?? LOCAL_TEST_DATABASE_URL);

export default {
  schema: "./lib/db/schema.ts",
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: { url },
  strict: true,
  verbose: true,
  migrations: { prefix: "timestamp" },
} satisfies Config;
