import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { logger } from "@/lib/logger";
import * as schema from "./schema";
import { isTransactionPoolerUrl, POOL_TIMEOUTS, resolvePoolMax } from "./pool-config";

// SPIKE (do not merge): on Amplify there is no DATABASE_URL; the password is a short-lived
// token minted by @aws-amplifygen3/db-js, so the client is built from the connector's options.
const spikeAmplify = process.env.SPIKE_AMPLIFY === "1";

const connectionString = process.env.DATABASE_URL;
if (!connectionString && !spikeAmplify) {
  throw new Error("DATABASE_URL is not set");
}

const isProd = process.env.NODE_ENV === "production";

async function createSpikeClient() {
  const { createDatabaseConnector } = await import("@aws-amplifygen3/db-js");
  return postgres(await createDatabaseConnector().postgresJsOptions());
}

// Runtime traffic must go through the transaction pooler (port 6543). A direct
// or session-mode URL works, but each serverless instance then holds real
// Postgres connections and a traffic spike exhausts the database, not just the
// pooler. Warn (don't throw: it would take the site down over a config nit).
if (isProd && !spikeAmplify && !isTransactionPoolerUrl(connectionString!)) {
  logger.warn("db.not_transaction_pooler", {
    hint: "DATABASE_URL should use the Supabase transaction pooler (port 6543)",
  });
}

function createClient() {
  return postgres(connectionString!, {
    // Per-instance pool size; see lib/db/pool-config.ts for the reasoning.
    max: resolvePoolMax(process.env.DB_POOL_MAX, isProd),
    // Disable prefetch for compatibility with Supabase's pgBouncer in transaction mode
    prepare: false,
    ...POOL_TIMEOUTS,
  });
}

// Cache the client across HMR reloads in development. Without this every
// hot reload opens a new connection and, with max: 1, requests hang.
const globalForDb = globalThis as unknown as {
  __pgClient?: ReturnType<typeof createClient>;
};

const client = spikeAmplify
  ? await createSpikeClient()
  : isProd
    ? createClient()
    : (globalForDb.__pgClient ??= createClient());

export const db = drizzle(client, { schema });
