# Next build prompts (ready to paste)

Written 2026-12-18 by the supervising agent. Sam is not launching these right away; they are the **very next steps**, in this order of value (they can run in parallel, each on its own branch and worktree):

1. **Locked-lecture frontend** (`frontend-builder`): finishes a feature that is only half usable today.
2. **Admin schema** (`database-builder`): tables only, no screens.
3. **Amplify spike** (`platform-ops-builder`): a throwaway evaluation of AWS Amplify, not a migration.
4. **Quick check wording and two brittle tests** (`backend-builder`): copy and test scoping only (added 2026-12-21).

Rule for all three (decided 2026-12-18 while Amplify is being evaluated): **add no new direct `@supabase/*` imports outside `lib/supabase/` and `lib/storage/`**, and reach the signed-in user only through `lib/auth/session.ts`. This keeps a possible platform switch cheap.

Launch each with the command above its prompt, then paste the prompt. Re-read `PROGRESS.md` first: if this file is stale, `PROGRESS.md` wins.

---

## 1. Locked-lecture frontend

`claude --agent frontend-builder -w lecture-lock-ui`

~~~text
You are frontend-builder. Branch: feat/lecture-lock-ui (off a freshly fetched origin/main). Plan Mode first: propose the plan (screens, where the professor list lives, wording of each message) and wait for my approval before building.

CONTEXT
The comprehension-question locks are merged server-side (PR #68) but have almost no UI. A student who fails both attempts is correctly locked out of the next lecture, but sees only a plain warning box, and the professor has no screen to unlock them (today only a console call can). This is the frontend pass #68 asked for. Read first: CLAUDE.md (Lectures and the comprehension bullet), PROGRESS.md section "Comprehension locks: backend, PR 2" (its "For the frontend pass" list), API.md, DESIGN.md and design/PALETTES.md, audit-prompts/frontend.md.

WHAT EXISTS (do not change; if something is missing, STOP and tell me instead of editing it)
- lib/data/lectures.ts: StudentLecture.lock is null when open, otherwise LectureLock { reason, cause, afterLectureId } (lib/lectures/lock-rules.ts). Causes: previous_not_completed, previous_question_pending, previous_question_blocked ("contact your teacher"). reason can also be previous_locked (a chain): afterLectureId then points at the ROOT lecture and cause says why.
- lib/data/progress.ts: getLectureForViewer returns OpenLectureView or LockedLectureView { locked: true, id, courseId, title, lock } with no video. app/(student)/courses/[courseId]/lectures/[lectureId]/page.tsx has a plain placeholder for the locked case: replace it with the designed screen.
- GET /api/lectures/[id]/stream and POST .../progress answer 403 { error: { code: "locked" } } for a locked lecture.
- lib/data/lecture-comprehension.ts: the student state now has unlocked: boolean ("the teacher let you through"; status still says what the attempts say).
- lib/data/lecture-unlocks.ts: listBlockedStudents(courseId, actor) returns { lectureId, lectureTitle, studentId, name, email, blockedAt } (longest-waiting first); lib/lectures/actions.ts: unlockStudentOnLecture(lectureId, studentId) returns ActionState ("Unlocked." / "Already unlocked." / error). Idempotent, rate limited, ownership and enrollment checked server-side.

BUILD
Student:
1. Course page lecture list: a clear locked state per lock.reason/cause (not just a disabled link), readable at 375px, 44px targets, not color-only. A chained lock names the lecture to finish, linked.
2. Lecture page: the designed locked screen. No player, no stream request, no video info. Message by cause. For previous_question_blocked: tell them they used both attempts and to contact their teacher (there is no in-app notification, by decision). Link to afterLectureId's lecture.
3. A 403 "locked" from stream or progress while watching (a professor un-publishes or enables a question mid-session) shows the locked screen or a reload prompt, never the generic player error. Check use-stream-url.ts and the progress hook.
4. Comprehension card: when unlocked is true, say the teacher has let them through, instead of the "contact your teacher" text.
5. Instructor preview (owner/admin viewing a lecture) must never show a lock; verify it.
Professor:
6. A blocked-students screen: list from listBlockedStudents with student name, lecture, and how long they have waited; an Unlock button per row (a server-action form that works without JS, with a confirm step), result messages from the action, an empty state, an error state. Put it where your plan says is best (suggested: the professor course page); consider a small count badge there when someone is blocked. Name and email only, the same fields the roster already shows: no attempts, no answers.

OUT OF SCOPE
Backend, schema, API changes (stop and ask me); notifications or email; re-locking; Stripe; anything outside lecture locks. Student-facing wording is plain and non-doctrinal, but keep it short and kind; do not write exam or question wording.

TESTS AND DEFINITION OF DONE
Unit tests for any pure helper (lock reason to message mapping). A flow script (pnpm flow-lecture-lock, modeled on flow-lecture-comprehension): professor enables a question, one student passes, a second fails twice, sees the locked screens, professor unlocks, student opens the next lecture; at 375px and 1280px, tab order, 44px targets. Use a production build for flows (other worktrees' integration runs delete seed courses on the shared dev DB; see PROGRESS "Shared-DB hazard"). Existing flows must still pass. pnpm typecheck, pnpm lint (0 errors), pnpm test, pnpm build. Re-read audit-prompts/frontend.md fresh and score yourself. Update README (the comprehension row becomes fully built), CLAUDE.md only where it states something now untrue, PROGRESS.md (a section with the audit score and what only a real phone can confirm). Commit small and often, push, open a PR, do not merge.
~~~

---

## 2. Admin schema

`claude --agent database-builder -w admin-schema`

~~~text
You are database-builder. Branch: feat/admin-schema (off a freshly fetched origin/main). Plan Mode first: propose the exact columns, constraints, indexes and migration, and wait for my approval.

GOAL
The schema for future admin tooling, SCHEMA ONLY. No screens, no server actions, no routes, no data-access functions, no enforcement. Admin features are still undefined in CLAUDE.md; the three pieces below were agreed 2026-12-18 and more can be added later. Read CLAUDE.md (User Roles, Data access model), PROGRESS.md, lib/db/schema.ts, drizzle/0001 to 0003 (how RLS and the users table work), audit-prompts/database-and-storage.md.

THE THREE PIECES
1. Account status, as columns on the existing users table (not a new table): status ('active' | 'suspended', CHECK constraint, default 'active', NOT NULL), status_changed_at, status_changed_by (FK users.id, ON DELETE SET NULL). No free-text reason column (it would hold sensitive text about a possible minor); propose a small fixed set of reason codes only if you think one is needed, and ask me.
2. admin_audit_log, append-only by convention: id, actor_id (FK users.id, SET NULL), target_user_id (FK users.id, SET NULL), action (text with a CHECK over a small initial list such as role_changed, account_suspended, account_reactivated; easy to extend by migration), from_value and to_value (short text, e.g. old and new role or status), created_at. IDs and short codes ONLY: no emails, names, free text or JSON blobs, because students may be minors. Indexes for "latest first" and "by target user".
3. organization_settings: exactly one row, enforced by the database (for example a boolean primary key with CHECK (id)), seeded by the migration. Columns: organization_name, stripe_enabled boolean default false, updated_at, updated_by (FK SET NULL). Keep it minimal; more switches come later by migration.

PORTABILITY RULE (we are evaluating a move off Supabase)
Write plain PostgreSQL only: no references to the auth or storage schemas, no anon/authenticated/service_role roles, no Supabase functions. Enable RLS with no policies on the new tables, like every other table. Reference only public.users. A SET NULL foreign key must not need any trigger to behave.

IMPORTANT HONESTY
Nothing enforces status yet: a suspended account can still sign in. Say so in a comment on the column, in API.md's migration list, and in PROGRESS.md, so nobody builds an admin screen that shows "suspended" while the account still works. Enforcement is a separate, later backend task.

WORKFLOW
Edit lib/db/schema.ts, pnpm db:generate, review the SQL by hand, then apply to the dev DB (additive only, nothing existing altered), pnpm db:check. Integration test (follow the existing pattern): constraint behavior (invalid status/action rejected, a second settings row rejected), SET NULL when a user is deleted, RLS on with no anon access. Update CLAUDE.md's Database Design Notes and the Admin role bullet minimally to list the tables (do not redefine admin scope), API.md's migration table, PROGRESS.md.

STOP AND ASK ME
Anything about what the audit log may store, how long it is kept (retention is my decision), who may read it, a reason column, or any table beyond these three. No student data is involved, but the log will describe actions on student accounts.

Definition of done: pnpm typecheck, lint, test, test:integration (only your new tests plus the existing suite once), db:check, build; re-read audit-prompts/database-and-storage.md fresh and score yourself; commit small and often; push; open a PR; do not merge.
~~~

---

## 3. Amplify spike

`claude --agent platform-ops-builder -w amplify-spike`

~~~text
You are platform-ops-builder. Branch: spike/amplify (off origin/main). THIS IS A THROWAWAY EVALUATION. Nothing from it merges into main. Plan Mode first: propose the order and what you will need from me, and wait for my approval.

WHY
I am considering moving from Supabase + Vercel to AWS Amplify (one service for hosting, auth, Postgres, S3 files). Amplify's new generation (I am told it launched 2026-11-30, so it is weeks old) is "Managed Better Auth", serverless PostgreSQL you can reach with Drizzle or psql, a bring-your-own S3 bucket, Next.js SSR adapters, and an agent skill. We have no real users and only throwaway data. I can give up phone OTP. Production would be Pro or Pro Plus; Basic is for dev. Read first: CLAUDE.md, PROGRESS.md (Decisions, Pre-launch checklist), docs/RUNBOOK.md, lib/auth, lib/storage, lib/supabase, proxy.ts, drizzle/.

RULES
- I create and own the AWS account. You never enter payment details. Stay on the Basic (free) plan with overages off; if you need Pro to answer a question, stop and ask me. Never use real student data (there is none). Do not touch the production Supabase project, Vercel, DNS or any domain. Never paste keys into chat or commit them.
- Do not install the Amplify agent skill or any other third-party skill/plugin without asking me. Reading docs and using the official CLI is fine.
- Pages are marketing; verify claims in a real project. Mark anything unverified as unverified.
- Time-box to about one working session. Work through the gates in order and STOP at the first hard failure with a report; do not build workarounds that would be unreasonable in the real migration.

GATES (pass / fail / unknown, with evidence for each)
G1 Hosting: does our Next.js (version in package.json) build and run SSR on Amplify, including proxy.ts (Next 16's middleware), server actions, route handlers that return JSON and redirects, our security headers/CSP, env vars, and Sentry? Record runtime limits (function timeout, payload size, cold start).
G2 Auth: Better Auth on Amplify with email + password sign-up and sign-in, email confirmation, password reset by email link, a session readable server-side in route handlers and proxy.ts, and a role available for the three-gate chain. Open design question to answer: our users table is filled by a trigger on Supabase's auth.users and many tables reference users.id; what replaces that (Better Auth's user table, or a mapping)? How do emails get sent, and is there a sandbox or domain gate like Supabase's? Phone OTP is out of scope; just note whether a path exists.
G3 Database: connect with Drizzle and the postgres driver from the Amplify runtime (pooling, connection limits, prepared statements). Measure the cold start after the 5-minute idle sleep on Basic and read what Pro does. Run our migrations 0000 to 0012 against it and list exactly what breaks (we expect the Supabase-specific ones: 0002, 0003, 0006, 0007) and a plan for a clean baseline migration. Confirm any PostgREST-style Data API can stay off (our design treats it as a wall).
G4 Files: a private S3 bucket reached from the app: server-issued presigned upload of a ~500 MB file (multipart if needed) with an enforced max size and content type; presigned download with expiry and Range requests; browser CORS. How would our Cloudflare Worker cache (keyed on object path) map: keep it, or CloudFront with signed URLs? Note S3 and egress are billed outside Amplify.
G5 Cost and limits: from the Pro allowances (100 vCPU-hours, 1,000 GB-hours, 1M requests, pooled 300 backend compute hours and 10 GB database) estimate a month for 50 concurrent students (lecture progress pings every 10 s while watching; use PROGRESS.md for the traffic model). Say whether limits are per account or per app, which matters because each organization runs its own copy, and what happens when a Pro allowance is exceeded.
G6 Demo migration rehearsal: from the current throwaway dev database take a read-only data dump of the public schema, restore it into the Amplify Postgres, run the app against it, and click through as a professor and a student. Document the exact steps and how accounts map across auth systems. This is a rehearsal for a future real move.

DELIVERABLE
docs/spikes/amplify-2026-12.md on your branch (not for main): per gate pass/fail/unknown with evidence; a task list for the real migration with sizes (S/M/L) and risks; a monthly cost estimate; what breaks our "each organization self-hosts on its own accounts" model if anything; and a recommendation (go, no-go, or wait N months) with the main reason. Open a DRAFT pull request titled "SPIKE (do not merge): Amplify evaluation" so I can read it, and add a short summary to PROGRESS.md on that branch. Commit small and often.
~~~

---

## 4. Quick check wording and two brittle tests (added 2026-12-21)

`claude --agent backend-builder -w quick-check-chore`

~~~text
You are backend-builder. Branch: chore/quick-check-wording-tests (off a freshly fetched origin/main). This is a small chore: copy and tests only. A short plan is fine, but wait for my approval before changing anything.

1. WORDING. Every screen calls the lecture's end-of-lecture question the "quick check" ("Quick check question" for the professor's authoring screen, "Quick check" on the student card). Professor-facing server messages still say "comprehension". Change the user-visible text only:
   - lib/lectures/actions.ts: "Comprehension question saved." / "turned on." / "turned off." (about lines 352, 360, 368), and the publish and save refusals that say "comprehension question" (about lines 235, 238, 328). Sentence case, same meaning, same punctuation style.
   - Sweep for any other text a professor or student can see that says "comprehension": the strings returned by describeProblems and its sources (lib/validation/lecture-comprehension.ts, lib/lectures/ rules), route error messages, and anything under app/ or components/ (report those instead of editing them if they are frontend files).
   - Do NOT rename identifiers, functions, routes (/api/lectures/[id]/comprehension), table or column names, file names, comments or docs that describe the code. Wording is for what users read. The professor's own question text is never touched: wording of questions is theirs.
   - Update every test that asserts the old strings (lib/lectures/comprehension.integration.test.ts, lock.integration.test.ts, youtube.integration.test.ts, and any unit or http test found by grep).

2. TWO BRITTLE TESTS. In lib/lectures/comprehension.integration.test.ts, two checks (about lines 290 and 300) assert expect(await db.select().from(lectureComprehensionAttempts)).toHaveLength(0), i.e. that the WHOLE attempts table is empty. The shared database also holds real rows from 2026-11-18 (manual testing), so they fail for a reason unrelated to the code. Scope each to the lecture(s) and student(s) the test itself created (the way the surrounding tests already do), so they assert "nothing was recorded for my lectures". Do not delete anyone's rows. Check the other integration test files for the same whole-table pattern on this table or any other table that real rows can exist in, and fix or report them.

RULES
No schema, migration, route, behavior or API change. No new direct @supabase/* imports. If something needs more than copy and test scoping, stop and ask me.

DONE WHEN
pnpm typecheck, pnpm lint (0 errors), pnpm test, pnpm build, and pnpm test:integration (the full suite once; run it when no other agent is running theirs, since the database is shared) all pass; no test relies on "comprehension" wording any more except where it names code. Update PROGRESS.md (Next up item 18 becomes done, with a short note of what was changed), commit small, push, open a PR, do not merge.
~~~
