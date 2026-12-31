// The throwaway local Postgres for this repo (docs/DATABASE.md).
//
//   node scripts/db/local.mjs up       start the container and apply migrations/
//   node scripts/db/local.mjs migrate  apply pending migrations/
//   node scripts/db/local.mjs reset    drop the test database and rebuild it
//   node scripts/db/local.mjs down     remove the container and its data
//
// Every command that connects refuses anything but the local test database
// (lib/db/local-guard.ts). `down` only removes the container this script made.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import postgres from "postgres";
import {
  assertLocalTestDatabaseUrl,
  LOCAL_TEST_DATABASE,
  LOCAL_TEST_DATABASE_URL,
} from "../../lib/db/local-guard.mjs";

const CONTAINER = "learning-platform-test-db";
const LABEL = "learning-platform.test-db";
// Same major version and collation as Amplify's backend (PostgreSQL 17,
// builtin C.UTF-8), so ordering by text behaves as it will in the cloud.
const IMAGE = "postgres:17";
const INITDB_ARGS = "--encoding=UTF8 --locale=C --locale-provider=builtin --builtin-locale=C.UTF-8";
const MIGRATIONS = new URL("../../migrations/", import.meta.url);

const url = assertLocalTestDatabaseUrl(process.env.TEST_DATABASE_URL ?? LOCAL_TEST_DATABASE_URL);

function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

/** null if there is no such container; true/false for whether it is ours. */
function containerIsOurs() {
  const r = spawnSync("docker", ["inspect", "--format", `{{ index .Config.Labels "${LABEL}" }}`, CONTAINER], {
    encoding: "utf8",
  });
  if (r.status !== 0) return null;
  return r.stdout.trim() === "1";
}

function connect(target) {
  return postgres(target, { max: 1, onnotice: () => {} });
}

/** The server restarts once during first-time setup, so wait for a real query. */
async function waitForDatabase() {
  for (let attempt = 0; attempt < 60; attempt++) {
    const sql = connect(url);
    try {
      await sql`select 1`;
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    } finally {
      await sql.end({ timeout: 1 });
    }
  }
  throw new Error("the local database did not become ready within 60 s");
}

/**
 * Applies migrations/*.sql in name order, one transaction per file, the way
 * Amplify's runner does on deploy. The ledger lives in its own schema so that
 * `public` holds exactly what the migrations create.
 */
async function migrate() {
  const sql = connect(url);
  try {
    await sql`create schema if not exists local_migrations`;
    await sql`create table if not exists local_migrations.applied (name text primary key, checksum text not null)`;
    const applied = new Map((await sql`select name, checksum from local_migrations.applied`).map((r) => [r.name, r.checksum]));
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
    let count = 0;
    for (const name of files) {
      const body = readFileSync(new URL(name, MIGRATIONS), "utf8");
      const checksum = createHash("sha256").update(body).digest("hex");
      const before = applied.get(name);
      if (before === checksum) continue;
      if (before) throw new Error(`${name} changed after it was applied; run \`pnpm db:local:reset\``);
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into local_migrations.applied (name, checksum) values (${name}, ${checksum})`;
      });
      console.log(`applied ${name}`);
      count++;
    }
    console.log(`${count} applied, ${files.length - count} already there`);
  } finally {
    await sql.end();
  }
}

async function up() {
  const ours = containerIsOurs();
  if (ours === false) throw new Error(`a container named ${CONTAINER} exists that this script did not create`);
  if (ours === null) {
    const port = new URL(url).port;
    docker(
      "run", "--detach", "--name", CONTAINER, "--label", `${LABEL}=1`,
      "--publish", `127.0.0.1:${port}:5432`,
      "--env", "POSTGRES_PASSWORD=local-only",
      "--env", `POSTGRES_DB=${LOCAL_TEST_DATABASE}`,
      "--env", `POSTGRES_INITDB_ARGS=${INITDB_ARGS}`,
      "--env", "TZ=UTC",
      IMAGE,
    );
  } else {
    docker("start", CONTAINER);
  }
  await waitForDatabase();
  await migrate();
}

async function reset() {
  // Connect to the maintenance database on the same local server.
  const admin = connect(url.replace(new RegExp(`/${LOCAL_TEST_DATABASE}$`), "/postgres"));
  try {
    await admin.unsafe(`drop database if exists ${LOCAL_TEST_DATABASE} with (force)`);
    await admin.unsafe(`create database ${LOCAL_TEST_DATABASE}`);
  } finally {
    await admin.end();
  }
  await migrate();
}

function down() {
  const ours = containerIsOurs();
  if (ours === null) return console.log("no local test database to remove");
  if (!ours) throw new Error(`${CONTAINER} was not created by this script; leaving it alone`);
  docker("rm", "--force", "--volumes", CONTAINER);
  console.log(`removed ${CONTAINER} and its data`);
}

const commands = { up, migrate, reset, down };
const command = commands[process.argv[2]];
if (!command) {
  console.error(`usage: node scripts/db/local.mjs <${Object.keys(commands).join("|")}>`);
  process.exit(1);
}
await command();
