// SPIKE (do not merge). Reads the Amplify (Better Auth) session on the server and
// maps it to our own users row, where the role lives (the token carries no app role).
import { cookies } from "next/headers";
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { spikeSql } from "./db";

export type SpikeUser = {
  authUserId: string;
  appUserId: string;
  role: "student" | "professor" | "admin";
  emailVerified: boolean;
};

export async function getSpikeUser(): Promise<SpikeUser | null> {
  const auth = createServerAuth({
    baseUrl: `${process.env.AMPLIFY_BACKEND_URL}/auth`,
    publishableKey: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!,
    cookies: await cookies(),
    secureCookies: process.env.AMPLIFY_BACKEND_URL?.startsWith("https:") ?? false,
  });
  const { data } = await auth.getUser();
  const u = data?.user as
    | { id: string; email?: string; emailVerified?: boolean; email_confirmed_at?: string | null }
    | null
    | undefined;
  if (!u?.id || !u.email) return null;
  const verified = u.emailVerified === true || !!u.email_confirmed_at;
  // Never link or create from an unverified email address.
  if (!verified) return null;

  const sql = await spikeSql();
  const email = u.email.toLowerCase();
  // 1. already linked
  const linked = await sql<{ id: string; role: SpikeUser["role"] }[]>`
    select id, role from users where auth_user_id = ${u.id}`;
  let row = linked[0];
  // 2. an existing (migrated or invited) row with this verified email: link it
  if (!row) {
    const claimed = await sql<{ id: string; role: SpikeUser["role"] }[]>`
      update users set auth_user_id = ${u.id}, updated_at = now()
      where lower(email) = ${email} and auth_user_id is null
      returning id, role`;
    row = claimed[0];
  }
  // 3. first sign-in ever: create the profile row (the invitation trigger fires on insert)
  if (!row) {
    const created = await sql<{ id: string; role: SpikeUser["role"] }[]>`
      insert into users (id, email, role, auth_user_id)
      values (gen_random_uuid(), ${email}, 'student', ${u.id})
      on conflict (auth_user_id) do update set updated_at = now()
      returning id, role`;
    row = created[0];
  }
  return { authUserId: u.id, appUserId: row.id, role: row.role, emailVerified: true };
}
