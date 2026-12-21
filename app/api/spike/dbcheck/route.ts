// SPIKE (do not merge). Measures the database connection from the Amplify runtime.
// Requires a signed-in session (proxy presence check plus a real session read below).
// Returns only numbers and server facts, never data.
import { NextResponse } from "next/server";
import { getSpikeUser } from "@/lib/spike-amplify/auth";
import { spikeSql } from "@/lib/spike-amplify/db";

export const dynamic = "force-dynamic";

const ms = (t: number) => Math.round((performance.now() - t) * 10) / 10;

export async function GET(request: Request) {
  const user = await getSpikeUser();
  if (!user) return NextResponse.json({ error: { code: "unauthenticated" } }, { status: 401 });

  const parallel = Math.min(Number(new URL(request.url).searchParams.get("parallel") ?? 30), 100);

  let t = performance.now();
  const sql = await spikeSql();
  const connectorMs = ms(t);

  t = performance.now();
  const [facts] = await sql<{ u: string; v: string; ssl: string; maxc: string }[]>`
    select current_user as u, split_part(version(), ' ', 2) as v, current_setting('ssl', true) as ssl,
           current_setting('max_connections') as maxc`;
  const firstQueryMs = ms(t); // includes opening the first connection (token mint + TLS)

  t = performance.now();
  await sql`select 1`;
  const warmQueryMs = ms(t);

  // Same parameterised statement twice: postgres.js prepares it by default.
  await sql`select ${1}::int as a`;
  await sql`select ${2}::int as a`;
  const [prep] = await sql<{ n: number }[]>`select count(*)::int as n from pg_prepared_statements`;

  t = performance.now();
  await Promise.all(Array.from({ length: parallel }, () => sql`select pg_sleep(0.05)`));
  const parallelMs = ms(t);
  const [conns] = await sql<{ n: number }[]>`
    select count(*)::int as n from pg_stat_activity where datname = current_database()`;

  return NextResponse.json(
    {
      dbUser: facts.u,
      serverVersion: facts.v,
      tlsOn: facts.ssl,
      maxConnections: facts.maxc,
      timingsMs: { connector: connectorMs, firstQuery: firstQueryMs, warmQuery: warmQueryMs, [`parallel${parallel}x50ms`]: parallelMs },
      preparedStatementsOnThisConnection: prep.n,
      connectionsToThisDatabaseNow: conns.n,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
