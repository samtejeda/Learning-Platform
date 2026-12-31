import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import * as schema from "./schema";

// Offline checks that migrations/ is what schema.ts says and what Amplify's
// runner expects. Part of `pnpm test` (so CI) and of `pnpm db:check`.

// drizzle-kit's API entry is CommonJS; require it so vite does not bundle it.
const { generateDrizzleJson } = createRequire(import.meta.url)("drizzle-kit/api") as typeof import("drizzle-kit/api");

const dir = new URL("../../migrations/", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, dir), "utf8"));

const sqlFiles = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const journal = read("meta/_journal.json") as { entries: { tag: string }[] };

describe("migrations/", () => {
  it("names every file with a 14-digit timestamp, unique and in journal order", () => {
    for (const f of sqlFiles) expect(f).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
    expect(new Set(sqlFiles.map((f) => f.slice(0, 14))).size).toBe(sqlFiles.length);
    // A file the journal doesn't know (or the reverse) means the two drifted.
    expect(journal.entries.map((e) => `${e.tag}.sql`)).toEqual(sqlFiles);
  });

  it("has a migration for everything in schema.ts (run `pnpm db:generate` if not)", () => {
    const latest = readdirSync(new URL("meta/", dir)).filter((f) => f.endsWith("_snapshot.json")).sort().at(-1);
    const committed = read(`meta/${latest}`);
    const current = JSON.parse(JSON.stringify(generateDrizzleJson(schema)));
    // Ids and rename bookkeeping differ between any two snapshots.
    for (const snapshot of [committed, current]) {
      delete snapshot.id;
      delete snapshot.prevId;
      delete snapshot._meta;
      delete snapshot.internal;
    }
    expect(current).toEqual(committed);
  });
});
