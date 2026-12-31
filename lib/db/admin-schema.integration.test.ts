import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { createTestUser, deleteTestUser } from "@/test/seed";

// Schema-level tests for migration 0013 (users.status, admin_audit_log,
// organization_settings). The tables have no data layer yet, so these talk to
// the database directly and prove what the DATABASE enforces, not app code.
// Throwaway accounts use fixed ids outside the SEED set and are always removed.

const ACTOR = "a0000000-0000-4000-8000-0000000000a1";
const TARGET = "a0000000-0000-4000-8000-0000000000a2";
const OTHER = "a0000000-0000-4000-8000-0000000000a3";
const ALL = [ACTOR, TARGET, OTHER];

class Rollback extends Error {}

type Rows = Record<string, unknown>[];

/** Run a statement that must be rejected; return Postgres' error code and constraint. */
async function rejection(run: () => Promise<unknown>): Promise<{ code?: string; constraint?: string }> {
  try {
    await run();
  } catch (e) {
    const err = ((e as { cause?: unknown }).cause ?? e) as { code?: string; constraint_name?: string };
    return { code: err.code, constraint: err.constraint_name };
  }
  throw new Error("expected the statement to be rejected, but it succeeded");
}

async function cleanup() {
  await db.execute(sql`delete from public.admin_audit_log where actor_id in ${ALL} or target_user_id in ${ALL}`);
  for (const id of ALL) await deleteTestUser(id);
}

const CHECK = "23514";
const UNIQUE = "23505";

beforeAll(async () => {
  await cleanup();
  for (const [i, id] of ALL.entries()) {
    await createTestUser({ id, email: `admin-schema-${i}@example.test`, role: "student" });
  }
}, 60_000);

afterAll(cleanup);

describe("users.status", () => {
  it("new accounts are active, with no status history", async () => {
    const rows = (await db.execute(
      sql`select status, status_changed_at, status_changed_by from public.users where id = ${TARGET}::uuid`,
    )) as unknown as Rows;
    expect(rows[0]).toEqual({ status: "active", status_changed_at: null, status_changed_by: null });
  });

  it("rejects a status outside active/suspended", async () => {
    const r = await rejection(() => db.execute(sql`update public.users set status = 'banned' where id = ${TARGET}::uuid`));
    expect(r).toEqual({ code: CHECK, constraint: "users_status_check" });
    const n = await rejection(() => db.execute(sql`update public.users set status = null where id = ${TARGET}::uuid`));
    expect(n.code).toBe("23502"); // NOT NULL
  });

  it("accepts suspended with who and when, then back to active", async () => {
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`update public.users set status = 'suspended', status_changed_at = now(), status_changed_by = ${ACTOR}::uuid where id = ${TARGET}::uuid`,
      );
      const [row] = (await tx.execute(
        sql`select status, status_changed_by from public.users where id = ${TARGET}::uuid`,
      )) as unknown as Rows;
      expect(row).toEqual({ status: "suspended", status_changed_by: ACTOR });
      throw new Rollback();
    }).catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });
  });

  it("refuses a recorded actor without a time", async () => {
    const r = await rejection(() =>
      db.execute(sql`update public.users set status_changed_by = ${ACTOR}::uuid where id = ${TARGET}::uuid`),
    );
    expect(r).toEqual({ code: CHECK, constraint: "users_status_changed_check" });
  });

  it("deleting the admin who changed a status keeps the account and nulls the actor (no trigger needed)", async () => {
    await db.execute(
      sql`update public.users set status = 'suspended', status_changed_at = now(), status_changed_by = ${OTHER}::uuid where id = ${TARGET}::uuid`,
    );
    await deleteTestUser(OTHER);
    const [row] = (await db.execute(
      sql`select status, status_changed_at is not null as has_time, status_changed_by from public.users where id = ${TARGET}::uuid`,
    )) as unknown as Rows;
    expect(row).toEqual({ status: "suspended", has_time: true, status_changed_by: null });
    await db.execute(
      sql`update public.users set status = 'active', status_changed_at = null, status_changed_by = null where id = ${TARGET}::uuid`,
    );
    await createTestUser({ id: OTHER, email: "admin-schema-2@example.test", role: "student" });
  });
});

describe("admin_audit_log", () => {
  const insert = (action: string, from: string | null, to: string | null) =>
    db.execute(sql`
      insert into public.admin_audit_log (actor_id, target_user_id, action, from_value, to_value)
      values (${ACTOR}::uuid, ${TARGET}::uuid, ${action}, ${from}, ${to})
    `);

  it("accepts each starting action with short codes", async () => {
    await insert("role_changed", "student", "professor");
    await insert("account_suspended", "active", "suspended");
    await insert("account_reactivated", "suspended", "active");
    await insert("role_changed", null, null);
    const [{ n }] = (await db.execute(
      sql`select count(*)::int as n from public.admin_audit_log where target_user_id = ${TARGET}::uuid`,
    )) as unknown as { n: number }[];
    expect(n).toBe(4);
  });

  it("rejects an action outside the list, and a missing action", async () => {
    expect(await rejection(() => insert("account_deleted", null, null))).toEqual({
      code: CHECK,
      constraint: "admin_audit_log_action_check",
    });
    expect((await rejection(() => db.execute(sql`insert into public.admin_audit_log (action) values (null)`))).code).toBe("23502");
  });

  it("rejects anything that is not a short lowercase code (emails, names, sentences, JSON, long text)", async () => {
    for (const bad of [
      "someone@example.com",
      "Maria Lopez",
      "Maria",
      "has spaces",
      '{"a":1}',
      "",
      "x".repeat(33),
      "line\nbreak",
    ]) {
      const f = await rejection(() => insert("role_changed", bad, null));
      expect(f, `from_value ${JSON.stringify(bad)}`).toEqual({ code: CHECK, constraint: "admin_audit_log_from_value_check" });
      const t = await rejection(() => insert("role_changed", null, bad));
      expect(t, `to_value ${JSON.stringify(bad)}`).toEqual({ code: CHECK, constraint: "admin_audit_log_to_value_check" });
    }
  });

  it("deleting the actor or the target keeps the row and nulls only that column", async () => {
    const created = (await db.execute(sql`
      insert into public.admin_audit_log (actor_id, target_user_id, action, from_value, to_value)
      values (${ACTOR}::uuid, ${OTHER}::uuid, 'role_changed', 'student', 'admin')
      returning id
    `)) as unknown as { id: string }[];
    const id = created[0].id;

    await deleteTestUser(OTHER);
    let [row] = (await db.execute(
      sql`select actor_id, target_user_id, action, from_value, to_value from public.admin_audit_log where id = ${id}::uuid`,
    )) as unknown as Rows;
    expect(row).toEqual({ actor_id: ACTOR, target_user_id: null, action: "role_changed", from_value: "student", to_value: "admin" });

    await deleteTestUser(ACTOR);
    [row] = (await db.execute(
      sql`select actor_id, target_user_id, action from public.admin_audit_log where id = ${id}::uuid`,
    )) as unknown as Rows;
    expect(row).toEqual({ actor_id: null, target_user_id: null, action: "role_changed" });
    // Nothing else can find this row now, and the seed guard treats it as foreign.
    await db.execute(sql`delete from public.admin_audit_log where id = ${id}::uuid`);
  });

  it("has the latest-first and by-target indexes", async () => {
    const rows = (await db.execute(
      sql`select indexname from pg_indexes where schemaname = 'public' and tablename = 'admin_audit_log'`,
    )) as unknown as { indexname: string }[];
    const names = rows.map((r) => r.indexname);
    expect(names).toEqual(
      expect.arrayContaining(["admin_audit_log_created_idx", "admin_audit_log_target_idx", "admin_audit_log_actor_idx"]),
    );
  });
});

describe("organization_settings", () => {
  it("was seeded with exactly one row, stripe off", async () => {
    const rows = (await db.execute(
      sql`select id, organization_name, stripe_enabled, updated_by from public.organization_settings`,
    )) as unknown as Rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: true, stripe_enabled: false, updated_by: null });
    expect(String(rows[0].organization_name).length).toBeGreaterThan(0);
  });

  it("rejects a second row, whatever the id", async () => {
    expect(
      await rejection(() => db.execute(sql`insert into public.organization_settings (id, organization_name) values (false, 'Other')`)),
    ).toEqual({ code: CHECK, constraint: "organization_settings_singleton" });
    expect(
      (await rejection(() => db.execute(sql`insert into public.organization_settings (id, organization_name) values (true, 'Other')`))).code,
    ).toBe(UNIQUE);
    expect((await rejection(() => db.execute(sql`insert into public.organization_settings (organization_name) values ('Other')`))).code).toBe(UNIQUE);
    const [{ n }] = (await db.execute(sql`select count(*)::int as n from public.organization_settings`)) as unknown as { n: number }[];
    expect(n).toBe(1);
  });

  it("re-running the migration's seed statement changes nothing", async () => {
    const before = (await db.execute(sql`select organization_name from public.organization_settings`)) as unknown as Rows;
    await db.execute(
      sql`insert into public.organization_settings (id, organization_name) values (true, 'Learning Platform') on conflict (id) do nothing`,
    );
    const after = (await db.execute(sql`select organization_name from public.organization_settings`)) as unknown as Rows;
    expect(after).toEqual(before);
  });

  it("rejects an empty, blank or over-long name", async () => {
    for (const bad of ["", "   ", "x".repeat(101)]) {
      const r = await rejection(() => db.execute(sql`update public.organization_settings set organization_name = ${bad}`));
      expect(r).toEqual({ code: CHECK, constraint: "organization_settings_name_check" });
    }
  });

  it("deleting the user in updated_by nulls it and keeps the row (changes rolled back)", async () => {
    await db
      .transaction(async (tx) => {
        await tx.execute(sql`update public.organization_settings set updated_by = ${TARGET}::uuid, stripe_enabled = true`);
        const [on] = (await tx.execute(sql`select stripe_enabled, updated_by from public.organization_settings`)) as unknown as Rows;
        expect(on).toEqual({ stripe_enabled: true, updated_by: TARGET });
        await tx.execute(sql`delete from public.users where id = ${TARGET}::uuid`);
        const rows = (await tx.execute(sql`select stripe_enabled, updated_by from public.organization_settings`)) as unknown as Rows;
        expect(rows).toEqual([{ stripe_enabled: true, updated_by: null }]);
        throw new Rollback();
      })
      .catch((e) => {
        if (!(e instanceof Rollback)) throw e;
      });
    const [row] = (await db.execute(sql`select stripe_enabled, updated_by from public.organization_settings`)) as unknown as Rows;
    expect(row).toEqual({ stripe_enabled: false, updated_by: null });
  });
});

describe("row level security", () => {
  const TABLES = ["users", "admin_audit_log", "organization_settings"];

  it("is on for the new tables and users, with no policies", async () => {
    const rls = (await db.execute(sql`
      select relname, relrowsecurity from pg_class
      where relnamespace = 'public'::regnamespace and relname in ${TABLES}
    `)) as unknown as { relname: string; relrowsecurity: boolean }[];
    expect(rls.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
    for (const r of rls) expect(r.relrowsecurity, r.relname).toBe(true);

    const pol = (await db.execute(sql`
      select tablename from pg_policies where schemaname = 'public' and tablename in ${TABLES}
    `)) as unknown as Rows;
    expect(pol).toHaveLength(0);
  });

  it("grants nothing on any table to anyone but the owner", async () => {
    // Our migrations grant nothing, which is what keeps the Data API shut. This
    // proves that on plain Postgres. Amplify additionally grants service_role
    // (AWS-signed server requests only) by its own default privileges; anon and
    // authenticated get nothing there either (docs/DATABASE.md).
    const grants = (await db.execute(sql`
      select c.relname, a.grantee::regrole::text as grantee, a.privilege_type
      from pg_class c, lateral aclexplode(c.relacl) a
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.grantee <> c.relowner
    `)) as unknown as Rows;
    expect(grants).toEqual([]);
    const unprotected = (await db.execute(sql`
      select relname from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity
    `)) as unknown as Rows;
    expect(unprotected).toEqual([]);
  });

  // SKIPPED: Supabase's REST API does not exist on this branch's database. The
  // Amplify Data API check belongs to the first deploy of the backend.
  it.skip("the public REST API with the anon key reads nothing from them [skipped: no Supabase REST API on Amplify]", async () => {
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(base && anon).toBeTruthy();
    for (const path of ["admin_audit_log?select=*", "organization_settings?select=*", "users?select=status"]) {
      const res = await fetch(`${base}/rest/v1/${path}`, { headers: { apikey: anon!, Authorization: `Bearer ${anon}` } });
      const body = await res.json().catch(() => null);
      const rows = Array.isArray(body) ? body : [];
      expect(rows, path).toHaveLength(0);
      expect(res.status === 200 ? Array.isArray(body) : res.status >= 400, path).toBe(true);
    }
  });
});
