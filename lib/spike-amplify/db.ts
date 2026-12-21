// SPIKE (do not merge). postgres.js over Amplify's token-authenticated connection.
import postgres from "postgres";
import { createDatabaseConnector } from "@aws-amplifygen3/db-js";

let client: ReturnType<typeof postgres> | null = null;

export async function spikeSql() {
  if (client) return client;
  const opts = await createDatabaseConnector().postgresJsOptions();
  client = postgres(opts);
  return client;
}
