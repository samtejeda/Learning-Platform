import { afterAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { assertOnlyTestData, createTestUser, resetSeedData, SEED, seedUsers } from "@/test/seed";

// The seed writes and deletes, so it must stop at the first row it did not
// make. These rows are fake too; they only look like they came from elsewhere.

const STRAY_ID = "b1111111-1111-4111-8111-111111111111";
const removeStray = () => db.execute(sql`delete from public.users where id = ${STRAY_ID}::uuid`);

afterAll(async () => {
  await removeStray();
  await db.execute(sql`delete from public.course_invitations where email = 'nobody@example.com'`);
});

describe("test seed guard", () => {
  it("runs on a database holding only test rows", async () => {
    await seedUsers();
    await expect(assertOnlyTestData()).resolves.toBeUndefined();
  });

  it("refuses to seed or clean up once an account it did not create exists", async () => {
    await db.execute(sql`insert into public.users (id, email) values (${STRAY_ID}::uuid, 'stray@example.com')`);
    await expect(seedUsers()).rejects.toThrow(/did not create \(users: 1\)/);
    await expect(resetSeedData()).rejects.toThrow(/Refusing to seed/);
    await removeStray();
    await expect(seedUsers()).resolves.toBeUndefined();
  });

  it("refuses when an invitation points outside example.test", async () => {
    await resetSeedData();
    const [course] = (await db.execute(sql`
      insert into public.courses (title, professor_id) values ('Guard test', ${SEED.profA.id}::uuid) returning id
    `)) as unknown as { id: string }[];
    await db.execute(
      sql`insert into public.course_invitations (course_id, email) values (${course.id}::uuid, 'nobody@example.com')`,
    );
    await expect(assertOnlyTestData()).rejects.toThrow(/invitations: 1/);
    await db.execute(sql`delete from public.courses where id = ${course.id}::uuid`);
  });

  it("will not create an account that is not obviously a test one", async () => {
    await expect(createTestUser({ id: STRAY_ID, email: "a@example.test", role: "student" })).rejects.toThrow();
    await expect(
      createTestUser({ id: "a0000000-0000-4000-8000-0000000000ff", email: "a@example.com", role: "student" }),
    ).rejects.toThrow();
  });
});
