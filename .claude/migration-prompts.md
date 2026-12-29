# Amplify migration prompts (ready to paste)

Written 2026-12-29 by the supervising agent, after Sam decided to move from Supabase + Vercel to AWS Amplify. Sam launches these himself, in the order below, and reviews and merges every PR. `PROGRESS.md` wins if this file is stale.

**Decided (Sam, 2026-12-29):** move to Amplify (Gen 3). Production region **US East (Ohio), us-east-2**. Phone OTP is dropped. Work lands on one long-lived branch, **`migrate/amplify`** (off `main`, already pushed). Each task is a PR **into `migrate/amplify`**; CI runs on those PRs like on `main`. Production stays on Supabase + Vercel, untouched, until cutover. One final PR from `migrate/amplify` to `main` at cutover, which Sam merges only when everything works. Assignments, forum, admin screens and phone attach stay held until after cutover (building them now means building them twice).

**Order** (the spike's order: no auth risk first, Supabase stays live the whole time):

| # | Prompt | Agent | Needs |
|---|---|---|---|
| M0 | Dev environment on AWS + hosting config | `platform-ops-builder` | Sam's AWS account and a CLI profile (see "Before M0") |
| M1 | Database driver, migrations, local test harness | `database-builder` | nothing; runs against a local Postgres, so it can start now, in parallel with M0 |
| M2 | Storage: S3 presigned and multipart uploads | `backend-builder` | M0 merged (needs a dev bucket); M1 not required |
| M3 | Video CDN: Cloudflare Worker against S3 | `resilience-builder` | M2 merged (needs the S3 presign helper) |

Later, not written yet (write them when M0 to M3 are merged): the four auth checks and the auth swap (spike tasks 2 and 3), backups and restore drills (task 7), the cutover runbook (task 8), tests and audit (task 10), and updating the Tech Stack table in `CLAUDE.md` at cutover. The spike's heartbeat task (9) is dropped for now: at the church's size the progress pings are far below Pro's request allowance.

**Rules for every prompt below** (each prompt repeats the ones an agent must not miss):
- Branch off a freshly fetched `origin/migrate/amplify`. Open the PR with base `migrate/amplify`. Never push to `main` or to `migrate/amplify` directly.
- Plan Mode first; wait for Sam's approval.
- The reference is the spike report: `docs/spikes/amplify-2026-12.md` (on `main` once the plan PR merges; until then `git show origin/spike/amplify:docs/spikes/amplify-2026-12.md`). The spike's code on `origin/spike/amplify` is **throwaway**: read it to see what worked, do not copy it wholesale.
- This repo is public. No AWS account IDs, ARNs, bucket names, endpoint URLs, keys or personal email addresses in commits, docs, PR text or logs; use placeholders.
- Stop and ask Sam before anything touching real student data or accounts, anything that deletes or moves data, anything that spends money, or any AWS resource outside the list in your prompt.
- Update `API.md`, `docs/RUNBOOK.md` and `PROGRESS.md` in the same PR, and score yourself against the matching `audit-prompts/` files, re-read from disk.

## Before M0 (Sam)

1. Choose or create the AWS account for the church. Allowances are per AWS account, so dev and production in one account share them (M0 will find out whether the plan is per app). Keep payment details yourself.
2. Create a CLI identity for the agent with **dev-only, least-privilege** access, and tell the agent its profile name at launch. The spike needed an IAM user, a custom policy, a CLI sign-in and an organization-policy check before its first deploy.
3. Create a billing budget alert on the account that holds billing, if one doesn't exist.

---

## M0. Dev environment on AWS and hosting config

`claude --agent platform-ops-builder -w amplify-dev-env`

~~~text
You are platform-ops-builder. Branch: chore/amplify-dev-env, off a freshly fetched origin/migrate/amplify. Open the PR with base migrate/amplify (never main). Plan Mode first: propose the plan and the exact list of AWS resources you will create, and wait for my approval.

CONTEXT
I decided on 2026-12-29 to move this app from Supabase + Vercel to AWS Amplify (Gen 3), in us-east-2 (Ohio). Production stays on Supabase until cutover. Read docs/spikes/amplify-2026-12.md first (on origin/main, or `git show origin/spike/amplify:docs/spikes/amplify-2026-12.md`), especially G1 (hosting), G4 (files) and the migration task list. The spike code on origin/spike/amplify is throwaway: use it as a reference, do not copy it wholesale. This repo is public: no account IDs, ARNs, bucket names, endpoint URLs, keys or personal emails anywhere in the repo or PR text.

YOU WORK IN: the AWS account and CLI profile I give you below; dev only. Stay on the Basic plan. Production, Pro and Pro Plus are NOT yours to create.
Profile name: <SAM FILLS THIS IN AT LAUNCH>

BUILD
1. Dev environment: one Amplify app on Basic for development, plus two PRIVATE S3 buckets for dev (lectures, course-files): Block Public Access on, no public policy, server-side encryption on, versioning off, a lifecycle rule that aborts incomplete multipart uploads after 7 days, and CORS for local dev (http://localhost:3000) and the Amplify dev URL only: methods GET, PUT, POST, HEAD; expose ETag, Content-Range, Accept-Ranges, Content-Length; allow the Range and Content-Type headers. Name them with a prefix so they are obviously dev.
2. A least-privilege IAM policy for the dev app's runtime (read, write and delete on those two buckets only) and one for the builder agents (dev resources only). Write both as JSON in docs/ with placeholders, never real ARNs.
3. Hosting config that builds: nodeLinker: hoisted (keep it from changing local installs and CI if you can scope it, else say so), .amplifyignore (do NOT exclude test/ or anything the typecheck imports; the spike hit that), the env var list with which are build-time and which are runtime (NEXT_PUBLIC_* must exist at build), and a documented deploy by CLI for the dev environment. A dev deploy of this branch only has to BUILD and serve the login page: sign-in will not work until auth is migrated, and that is expected.
4. Answer in docs/RUNBOOK.md (new section "AWS dev environment"): are the plan and allowances per app or per AWS account; what the account-level shared service role is and what deleting it breaks; how to resume a paused backend; how to see usage (the console usage page, not the CLI); how to tear the whole dev environment down.
5. A budget alert for the dev environment, if the account does not already have one.

DO NOT
- Touch production, Vercel, Supabase or the Cloudflare Worker.
- Create anything not in the list I approved in Plan Mode.
- Leave a resource running that you do not need between sessions.

DONE WHEN
- The dev app builds and serves /login; the two buckets pass an upload/download/Range check with a presigned URL (use a tiny test object, then delete it).
- RUNBOOK section, both policy files and the env var list are committed; pnpm typecheck, lint, test and build pass.
- PR into migrate/amplify with the exact teardown commands in the description; self-score against audit-prompts/cloud-and-compute.md and audit-prompts/cicd-and-version-control.md.
~~~

---

## M1. Database driver, migrations and local test harness

`claude --agent database-builder -w amplify-database`

~~~text
You are database-builder. Branch: feat/amplify-database, off a freshly fetched origin/migrate/amplify. Open the PR with base migrate/amplify (never main). Plan Mode first: propose the plan and wait for my approval.

CONTEXT
I decided on 2026-12-29 to move from Supabase to AWS Amplify (Gen 3): serverless PostgreSQL behind a connector, plus our own auth tables mapping. Production stays on Supabase until cutover. Read docs/spikes/amplify-2026-12.md (on origin/main, or `git show origin/spike/amplify:docs/spikes/amplify-2026-12.md`): G3 (database), the "clean baseline plan" and task 4. The spike's code and its migrations/ folder on origin/spike/amplify are throwaway references: they show what worked, but you produce the real ones. This repo is public: no account IDs, endpoints or keys anywhere.

THIS IS YOUR TASK (spike task 4)
1. lib/db/index.ts: replace the Supabase pooler logic and prepare:false with whatever the Amplify connector needs (the spike used postgres.js with a connector and async setup). Keep the exported surface the rest of the app uses stable; if a caller must change, change it minimally and list it.
2. Migrations: Amplify can't run drizzle-kit migrate. Re-baseline: a single clean baseline of the CURRENT schema (everything through migration 0013, including users.status, admin_audit_log, organization_settings, and the lecture lock/unlock tables), in a migrations/ folder with 14-digit timestamp names, plus whatever copy or generate step keeps lib/db/schema.ts as the source of truth. Document the workflow (edit schema.ts, generate, copy) and keep pnpm db:check meaningful. Do NOT delete drizzle/ yet: production on main still uses it and the final cutover PR will remove it.
3. Drop everything Supabase-only from the baseline, as the spike's plan lists: anon/authenticated roles and default privileges (0002), the auth.users triggers (0003 handle_new_user, role mirroring, 0006 invitation activation), and the storage.buckets inserts (0007). Keep RLS enabled with no policies on every table, and keep PostgREST-style grants out. The Data API must stay a wall.
4. users: add the mapping column the spike tested (auth_user_id text UNIQUE) as part of the baseline. DO NOT write the auth swap or the link-by-verified-email logic: that is a later task. Leave a short comment on what will replace each dropped trigger so the next agent knows (create public.users on first sign-in, role from our own table, invitation activation on verified email).
5. A local test harness: a documented way to run the database layer and pnpm test:integration against a LOCAL Postgres (the spike ran Amplify's local backend in a container; a plain Postgres container is fine if the connector accepts it). Today every integration run hits the single shared Supabase project, which is also production's database; this task must end that for the migrate branch. If the harness currently needs Supabase Auth to create seed accounts, STOP and tell me what it needs instead of faking auth.
6. Update the backup/restore-test notes in docs/RUNBOOK.md only to say they are pending the backups task; do not rewrite scripts/backup.

DO NOT
- Touch auth code, storage code, the video CDN or Vercel/Supabase config.
- Run anything against the live Supabase project, and do not read or write real student data.
- Change schema.ts semantics: the baseline must be equivalent to today's schema (prove it: diff the resulting table, column, index and constraint list against the Supabase-side schema through a read-only introspection of a LOCAL restore, not production).

DONE WHEN
- A fresh local Postgres + the baseline = every table, column, index, check and FK from schema.ts through 0013 (show the diff), with RLS on and no policies.
- pnpm typecheck, lint, test pass; test:integration passes against the local DB (or you explain exactly which tests need auth and why); pnpm db:check passes.
- PR into migrate/amplify with the diff evidence in the description; self-score against audit-prompts/database-and-storage.md (and the other database audit checklists), re-read from disk.
~~~

---

## M2. Storage: S3 presigned and multipart uploads

`claude --agent backend-builder -w amplify-storage`

(Launch after M0 is merged: it needs the dev buckets.)

~~~text
You are backend-builder. Branch: feat/amplify-storage, off a freshly fetched origin/migrate/amplify (which must already contain M0, the dev environment PR). Open the PR with base migrate/amplify (never main). Plan Mode first: propose the plan and wait for my approval.

CONTEXT
I decided on 2026-12-29 to move from Supabase to AWS Amplify, region us-east-2. Production stays on Supabase until cutover. Read docs/spikes/amplify-2026-12.md (on origin/main, or `git show origin/spike/amplify:docs/spikes/amplify-2026-12.md`): G4 (files) and task 5. The spike's presign routes on origin/spike/amplify are throwaway references. Use the dev buckets from M0 (docs/RUNBOOK.md, "AWS dev environment"). Public repo: no account IDs, bucket names, ARNs, endpoints or keys in commits or PR text.

THIS IS YOUR TASK (spike task 5; keep the browser-facing behavior the same)
Replace lib/storage/ (Supabase signed upload tokens and the service-role key) with S3:
1. Presigned PUT for small files (syllabus, material files, assignment-ready helper, readings) and multipart upload for lecture videos up to 500 MiB: server creates the upload and signs each part, the browser uploads parts and collects ETags, the server completes it. The server chooses the object key (as today); the browser never picks a path. The server enforces max size and MIME for each kind (multipart total size is enforced when completing). Abort and lifecycle handling for abandoned uploads.
2. Signed GET URLs for syllabus, material files and lecture streaming, with the same expiries the app uses today. Remember S3 answers 403, not 404, for a missing key or expired URL.
3. Existence check, delete and replace-in-place for the syllabus's fixed path, using the S3 API; the same ownership/enrollment/publish checks stay in the callers, unchanged. Delete the SUPABASE_SERVICE_ROLE_KEY use from lib/storage; runtime credentials come from the Amplify runtime role (no static keys in env vars; locally, from the CLI profile).
4. The one browser upload helper (and only that) changes to the multipart protocol. If more than the helper must change in components/, STOP and tell me: the frontend-builder owns those.
5. Keep the pure path/MIME helpers and their tests; add tests for key generation (no path traversal, no user-chosen segments), size and MIME enforcement, and the multipart state machine.
6. Update API.md for every changed route; document the CORS and lifecycle assumptions in RUNBOOK.

DO NOT
- Touch auth, the database driver, the Cloudflare Worker (M3 does that), or production.
- Accept a size, MIME, key or part count from the client without validating it server-side (API security rules 1, 2, 6, 8).
- Make a server-side request to a URL that came from user input.

DONE WHEN
- Against the dev buckets: a 3 min sample lecture (a 34 MB 720p file exists locally from docs/ENCODING.md's recipe), a PDF syllabus, a material file and a ~500 MiB multipart upload succeed; Range requests work; an expired URL, a wrong MIME and an oversize file are refused; show the evidence (no URLs or bucket names in the PR).
- pnpm typecheck, lint, test, build pass; integration tests that touch storage pass or are replaced by an equivalent against the dev bucket.
- PR into migrate/amplify; self-score against audit-prompts/database-and-storage.md and apis-and-backend.md, re-read from disk.
~~~

---

## M3. Video CDN: the Worker in front of S3

`claude --agent resilience-builder -w amplify-video-cdn`

(Launch after M2 is merged: it needs the S3 presign helper.)

~~~text
You are resilience-builder. Branch: feat/amplify-video-cdn, off a freshly fetched origin/migrate/amplify (which must already contain M2, the storage PR). Open the PR with base migrate/amplify (never main). Plan Mode first: propose the plan and wait for my approval.

CONTEXT
I decided on 2026-12-29 to move from Supabase to AWS Amplify. Today a Cloudflare Worker (workers/video-cdn/) caches 8 MiB chunks keyed on the object path in front of Supabase signed URLs; Next mints an HMAC-signed Worker URL. Read docs/spikes/amplify-2026-12.md, G4 "Cloudflare Worker cache", and docs/RUNBOOK.md section 8. The spike verified that S3 answers Range with 206 and the same Content-Range shape, and found one change: S3 returns 403 (not 404) for a missing key or expired URL. Public repo: no account IDs, bucket names, endpoints or keys in commits or PR text.

THIS IS YOUR TASK (spike task 6)
1. Point the Worker at presigned S3 GET URLs: the origin host allowlist becomes the dev bucket's S3 host (configured by env, never hardcoded), and map S3's 403 (and 404) to the Worker's "not found / expired" handling instead of a 502.
2. Keep the cache key = underlying object path with the signature stripped, and keep the HMAC-signed Worker URL contract unchanged for lib/video-cdn/server.ts callers. Do not add a second way to authorize a request.
3. MEASURE, don't assume: with a real 3-minute (and one larger) lecture in the dev bucket, record the Worker's cache hit rate and the S3 request and egress volume for a first play, a replay, a seek, and two simultaneous viewers. Report numbers in docs/RUNBOOK.md section 8 (no URLs). This hit rate is what decides whether video egress costs money at larger scale; CloudFront's free 1 TB covers the church's size either way, so ALSO write down in two or three lines what it would take to put CloudFront in front of S3 instead (key group, signed URLs, per-organization key rotation), as a decision aid. Do NOT build the CloudFront option.
4. Keep VIDEO_CDN_URL unset as the rollback path (the stream route then returns the signed S3 URL directly).
5. Tests: Worker unit tests for the 403/404 mapping, the host allowlist and the cache key; keep the existing ones passing.

DO NOT
- Redeploy the production Worker. Deploy a SEPARATE dev Worker (own name) for this task, and tear it down after unless I say otherwise.
- Touch auth, the database, or Vercel/Supabase configuration.
- Widen the allowlist to user-supplied hosts (SSRF rule 8).

DONE WHEN
- The measured numbers and the CloudFront note are in RUNBOOK; Worker tests pass; pnpm typecheck, lint, test, build pass.
- PR into migrate/amplify; self-score against audit-prompts/caching-and-cdn.md (or the closest checklist in audit-prompts/), re-read from disk.
~~~
