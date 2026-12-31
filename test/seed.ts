import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { assertLocalTestDatabaseUrl } from "@/lib/db/local-guard.mjs";

// Fake accounts for integration tests: reserved ids, made-up names and the
// reserved example.test domain, so none can ever be a real person. Rows go
// straight into public.users. There are no passwords or sign-in records:
// "who is signed in" is stubbed by test/setup-integration.ts until the auth
// swap, and the role and ownership checks after it are the real ones.
//
// Nothing here may ever be copied from a real database.

export const SEED = {
  profA: { id: "a0000000-0000-4000-8000-000000000001", email: "prof-a@example.test", role: "professor" },
  profB: { id: "a0000000-0000-4000-8000-000000000002", email: "prof-b@example.test", role: "professor" },
  admin: { id: "a0000000-0000-4000-8000-000000000003", email: "admin@example.test", role: "admin" },
  student: { id: "a0000000-0000-4000-8000-000000000011", email: "student-1@example.test", role: "student" },
  student2: { id: "a0000000-0000-4000-8000-000000000012", email: "student-2@example.test", role: "student" },
} as const;

export type SeedUser = (typeof SEED)[keyof typeof SEED];

/** Every test account, seeded or throwaway, has an id and email of these shapes. */
const TEST_ID = /^a0000000-0000-4000-8000-0000000000[0-9a-f]{2}$/;
const TEST_EMAIL = /^[a-z0-9-]+@example\.test$/;

/**
 * Refuses to touch a database holding anything the tests did not create: the
 * seed writes and deletes, so one real row means this is the wrong database.
 * Also checks the connection is the local test database.
 */
export async function assertOnlyTestData() {
  assertLocalTestDatabaseUrl(process.env.DATABASE_URL);

  // Courses and everything under them hang off a users row, so checking the
  // accounts covers them. The rest are the rows that can exist without one.
  const [found] = (await db.execute(sql`
    select
      (select count(*) from public.users
        where id::text !~ ${TEST_ID.source} or email is null or email !~ ${TEST_EMAIL.source})::int as users,
      (select count(*) from public.course_invitations where email not like '%@example.test')::int as invitations,
      (select count(*) from public.organization_settings
        where organization_name <> 'Learning Platform')::int as settings,
      (select count(*) from public.admin_audit_log
        where actor_id is null and target_user_id is null)::int as audit_rows
  `)) as unknown as Record<string, number>[];

  const foreign = Object.entries(found).filter(([, n]) => n > 0);
  if (foreign.length) {
    throw new Error(
      `Refusing to seed: the database holds rows the tests did not create (${foreign
        .map(([table, n]) => `${table}: ${n}`)
        .join(", ")}). If it is the throwaway local database, run \`pnpm db:local:reset\`.`,
    );
  }
}

export async function createTestUser(u: { id: string; email: string; role: string; fullName?: string }) {
  if (!TEST_ID.test(u.id) || !TEST_EMAIL.test(u.email)) {
    throw new Error("test accounts need a reserved test id and an @example.test address");
  }
  await assertOnlyTestData();
  // Inserting the email fires the invitation trigger, as a first sign-in will.
  await db.execute(sql`
    INSERT INTO public.users (id, email, full_name, role)
    VALUES (${u.id}::uuid, ${u.email}, ${u.fullName ?? u.email.split("@")[0]}, ${u.role}::user_role)
    ON CONFLICT (id) DO NOTHING
  `);
  await db.execute(sql`UPDATE public.users SET role = ${u.role}::user_role WHERE id = ${u.id}::uuid`);
}

export async function deleteTestUser(id: string) {
  if (!TEST_ID.test(id)) throw new Error("deleteTestUser only removes test accounts");
  assertLocalTestDatabaseUrl(process.env.DATABASE_URL);
  await db.execute(sql`DELETE FROM public.users WHERE id = ${id}::uuid`);
}

export async function seedUsers() {
  for (const u of Object.values(SEED)) await createTestUser(u);
}

/** Remove everything the seeded users own so each run starts clean. */
export async function resetSeedData() {
  await assertOnlyTestData();
  const ids = Object.values(SEED).map((u) => u.id);
  await db.execute(sql`DELETE FROM public.courses WHERE professor_id IN ${ids}`);
  await db.execute(sql`DELETE FROM public.course_invitations WHERE email LIKE '%@example.test'`);
  await db.execute(sql`DELETE FROM public.rate_limit_buckets WHERE key LIKE 'invite:%' OR key LIKE 'lecture_progress:%' OR key LIKE 'course_file:%' OR key LIKE 'exam_attempt:%' OR key LIKE 'exam_autosave:%' OR key LIKE 'lecture_comprehension:%'`);
}
