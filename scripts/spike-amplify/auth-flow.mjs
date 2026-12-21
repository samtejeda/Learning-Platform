// SPIKE (do not merge): exercises Amplify managed Better Auth end to end.
// Works against the LOCAL backend (mail goes to Mailpit, which this script reads)
// with: node scripts/spike-amplify/auth-flow.mjs
// Prints outcomes only. Never prints tokens, passwords or links.
import { createClient } from "@aws-amplifygen3/backend-client-js";

const BACKEND = process.env.AMPLIFY_BACKEND_URL ?? "http://localhost:3001";
const KEY = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? "hpk_v1.local";
const MAIL = process.env.MAILPIT_URL ?? "http://localhost:8025";
const ORIGIN = process.env.SPIKE_ORIGIN ?? "http://localhost:3002";

const backend = createClient(BACKEND, KEY);
const email = `spike-${Date.now()}@example.com`;
const pw1 = "correct-horse-battery-1";
const pw2 = "another-long-passphrase-2";

const step = (name, ok, detail = "") =>
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`);

async function latestMailTo(address, subjectPart) {
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/messages`)).json();
    const hit = (list.messages ?? []).find(
      (m) =>
        m.To?.some((t) => t.Address === address) &&
        (!subjectPart || m.Subject?.toLowerCase().includes(subjectPart)),
    );
    if (hit) {
      const full = await (await fetch(`${MAIL}/api/v1/message/${hit.ID}`)).json();
      await fetch(`${MAIL}/api/v1/messages`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ IDs: [hit.ID] }),
      });
      return full;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

function firstLink(msg) {
  const text = `${msg.HTML ?? ""} ${msg.Text ?? ""}`;
  const m = text.match(/https?:\/\/[^\s"'<>)]+/g) ?? [];
  return m.find((u) => /token|verify|reset|confirm/i.test(u)) ?? null;
}

// 1. sign up
let t0 = Date.now();
const up = await backend.auth.signUp.email({ email, password: pw1, name: "Spike Student", callbackURL: `${ORIGIN}/` });
step("sign-up creates an unverified user and no session", !up.error && !up.data?.session, `${Date.now() - t0} ms`);

// 2. sign-in before verification is refused
const early = await backend.auth.signIn.email({ email, password: pw1 });
step("sign-in before email verification is refused", !!early.error, early.error?.code ?? early.error?.message);

// 3. verification email arrives, link verifies
const verifyMail = await latestMailTo(email, "verif");
step("verification email delivered to mail catcher", !!verifyMail, verifyMail?.Subject);
const vlink = verifyMail ? firstLink(verifyMail) : null;
if (vlink) {
  const r = await fetch(vlink, { redirect: "manual", headers: { Origin: ORIGIN } });
  step("verification link accepted", r.status >= 200 && r.status < 400, `HTTP ${r.status}`);
}

// 4. sign in works now
const inn = await backend.auth.signIn.email({ email, password: pw1 });
step("sign-in after verification returns a session", !inn.error && !!inn.data?.session, inn.error?.code);
const sess = await backend.auth.getSession();
step("getSession shows the user", sess.data?.session?.user?.email === email || sess.data?.user?.email === email);
const userKeys = Object.keys(sess.data?.session?.user ?? sess.data?.user ?? {}).sort().join(",");
console.log(`INFO  user object fields: ${userKeys}`);

// 5. password reset by emailed link
await backend.auth.signOut();
const rq = await backend.auth.requestPasswordReset({ email, redirectTo: `${ORIGIN}/reset-password` });
step("password reset requested", !rq.error, rq.error?.code);
const resetMail = await latestMailTo(email, "reset");
step("reset email delivered to mail catcher", !!resetMail, resetMail?.Subject);
const rlink = resetMail ? firstLink(resetMail) : null;
let token = null;
if (rlink) {
  const r = await fetch(rlink, { redirect: "manual", headers: { Origin: ORIGIN } });
  const loc = r.headers.get("location");
  token = loc ? new URL(loc, ORIGIN).searchParams.get("token") : null;
  step("reset link redirects to our page with a token", r.status >= 300 && r.status < 400 && !!token, `HTTP ${r.status}`);
  if (loc) console.log(`INFO  reset redirect target path: ${new URL(loc, ORIGIN).pathname}`);
}
if (token) {
  const rs = await backend.auth.resetPassword({ token, newPassword: pw2 });
  step("password reset with token succeeds", !rs.error, rs.error?.code);
}
const oldPw = await backend.auth.signIn.email({ email, password: pw1 });
step("old password no longer works", !!oldPw.error);
const newPw = await backend.auth.signIn.email({ email, password: pw2 });
step("new password works", !newPw.error && !!newPw.data?.session);
await backend.auth.signOut();
console.log(`DONE  test user: ${email.replace(/\d+/, "<n>")}`);
