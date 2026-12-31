import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { logger } from "@/lib/logger";
import { resolveConnectionSource } from "./connection-source";
import { POOL_TIMEOUTS, resolvePoolMax } from "./pool-config";
import * as schema from "./schema";

const isProd = process.env.NODE_ENV === "production";

// Throws on a DATABASE_URL in production; see ./connection-source.ts.
const source = resolveConnectionSource(process.env);

async function createClient() {
  const max = resolvePoolMax(process.env.DB_POOL_MAX, isProd);
  // Which path only, never the URL or host.
  logger.info("db.connection_source", { source: source.kind });

  if (source.kind === "database_url") {
    return postgres(source.url, { max, ...POOL_TIMEOUTS });
  }

  // Deployed (or under `aws amplifygen3 local run`): the connector supplies
  // host, TLS and a short-lived password that it refreshes for each new
  // connection. Its idle and connect timeouts are kept: the first login after
  // the database has been asleep can take several seconds.
  const { createDatabaseConnector } = await import("@aws-amplifygen3/db-js");
  const options = await createDatabaseConnector().postgresJsOptions();
  return postgres({ ...options, max, max_lifetime: POOL_TIMEOUTS.max_lifetime });
}

// Cache the client across HMR reloads in development. Without this every
// hot reload opens a new connection and, with max: 1, requests hang.
const globalForDb = globalThis as unknown as {
  __pgClient?: ReturnType<typeof createClient>;
};

const client = await (isProd ? createClient() : (globalForDb.__pgClient ??= createClient()));

export const db = drizzle(client, { schema });
