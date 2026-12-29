# Spike: AWS Amplify (Gen 3) evaluation, December 2026

> **Evaluation report, copied to `main` on 2026-12-29 so it survives the spike branch. The throwaway spike code stays on branch `spike/amplify` (draft PR #78, never merges); do not copy it into the app.**
> This repo is public. No account IDs, ARNs, bucket names, endpoint URLs or personal
> email addresses appear here; placeholders only (`<ACCOUNT_ID>`, `<REGION>`,
> `<APP_NAME>`, `<BUCKET>`, `<BACKEND_URL>`).

Status legend: **PASS** / **FAIL** / **UNKNOWN**. Every claim is tagged:

- **[docs]** read in AWS's own documentation, not yet confirmed by running anything
- **[verified]** observed in a real Amplify project during this spike
- **[unverified]** a guess or an inference; do not rely on it

Most findings below are [verified] against a real preview deployment, a real cloud backend and a real S3 bucket in one account (region Ohio, Basic plan). **Pro and Pro Plus behaviour was not run** (stay-on-Basic rule), so everything about those plans is [docs] or [unverified].

## Gate status

| Gate | Status | Notes |
|---|---|---|
| Step 0 prep | done | docs read, CLI logged in, account inventory clean |
| G1 Hosting | **PASS with one required workaround** | `nodeLinker: hoisted` needed for the `proxy.ts` packager; cold start about +2.2 s |
| G2 Auth | **PASS, with a gap (phone OTP); email delivery verified, cloud reset-link completion not run** | role must live in our own table; mapping column replaces the trigger |
| G3 Database | **PASS** | Drizzle + postgres.js work; baseline plan works; forward migrations work; Data API stays a wall; DB wake about +2 s |
| G4 Files | **PASS** | presigned PUT/POST/multipart, 500 MiB, Range, CORS, expiry all verified; a 12 h runtime-signed URL still worked after 2 h |
| G5 Cost and limits | **desk estimate** (cannot be measured on Basic) | CDN-request ceiling is the risk for heartbeat traffic |
| G6 Demo migration rehearsal | **PASS** | dump, restore, 21/21 tables match, professor and student click-through works |

## Step 0: what the docs say (all [docs], read 2026-12-18)

Sources: the AWS Amplify pricing page, and the user guide under
`docs.aws.amazon.com/amplify/latest/userguide/` (pages: welcome, getting-started,
deploy-backend, ssr-supported-features, quotas-chapter, pricing, backend-capacity,
backend-database-connect, backend-postgres, backend-auth*, backend-users).

### The product is "Amplify Gen 3", not Gen 2

[docs] The new generation is **Amplify Gen 3**. It is separate from Gen 2 (the
`npx ampx` / `npm create amplify` tooling, which has its own docs site and is
not what this spike evaluates). Gen 3 is driven by the `aws amplifygen3` subcommand
of AWS CLI v2 (present in the AWS CLI already installed on this machine) and an
`amplify.jsonc` file. Packages are under the `@aws-amplifygen3/*` scope
(`db-js`, `auth-js`, `backend-client-js`). Gen 2 docs still lead with a notice
recommending Gen 3 for new web apps. The docs mention an "agent skill"; it is not installed
and will not be (instruction from Sam).

### Regions [docs]

SSR hosting and backends are both available only in: US East (N. Virginia), US East
(Ohio), US West (Oregon), Asia Pacific (Mumbai, Sydney, Tokyo), Europe (Ireland,
London, Stockholm). Region must be one of these. Allowances are global across regions.

### Plans [docs]

| | Basic | Pro | Pro Plus |
|---|---|---|---|
| Price | $0 | $20/mo | $45/mo |
| Compute (vCPU-h / GB-h), shared across account, builds included | 5 / 400 | 100 / 1,000 | 150 / 1,500 |
| CDN requests / data transfer | 1M / 100 GB | 1M / 1 TB | 10M / 50 TB |
| Backend compute (BCU-h) | 100 **per backend** | 300 pooled | 600 pooled |
| Database storage | 2 GB-mo/account, 1 GB per branch | 10 GB-mo pooled, 10 GiB per branch | 20 GB-mo pooled, 10 GiB per branch |
| DB auto-scale ceiling | 1 BCU | 4 BCU | 16 BCU |
| Point-in-time recovery | none | 7 days | 14 days |
| Custom environments per app | 0 (production + preview only) | 3 | 8 |

Overage rates (Pro / Pro Plus only, off by default, capped by a setting up to $300/mo):
memory $0.016/GB-h, CPU $0.12/vCPU-h, backend $0.10/BCU-h, DB storage $0.125/GB-mo.

### Allowances are per AWS account, not per app [docs]

"Monthly allowances are shared across the account, except where noted." Basic's
backend compute is the exception (per backend). A deployment that gives each
organization its own AWS account therefore gives each its own allowances.

### When an allowance runs out [docs]

- **Compute (CPU/memory):** server-side compute **pauses**: server-rendered pages,
  route handlers and server actions stop; builds are blocked. Cached static pages keep serving.
- **Backend compute:** the backend **pauses** and stays paused **until someone runs
  `aws amplifygen3 backend resume`** (an upgrade or monthly reset does not resume it).
- **CDN requests / data transfer:** no overage price. Basic stops serving at 1M
  requests / 100 GB. Pro stops at 3M requests / 3 TB in one cycle, or after 3 cycles in a row above the allowance.
- **Basic only:** a backend with no use for **7 days is paused** and needs `backend resume`.
  This alone makes Basic unsuitable for anything but dev.
- DB storage: a branch reaching its limit pauses the **whole backend**.

### Hosting limits [docs]

- Node.js 24 runtime; all SSR pages, route handlers and server actions run in **one**
  compute function; no edge runtime for routes.
- Function timeout **60 s**, memory up to **2,048 MB**, request body **6 MB** per SSR
  invocation, package 512 MB. Middleware timeout **10 s**.
- Next.js supported from 15.5.15; `proxy.ts` needs Next 16.2+ (this repo is 16.5.1).
  Middleware/proxy runs in a **separate** compute function, before the cache.
- `headers()`, `redirects()`, `rewrites()` from `next.config` are applied at the edge
  and reach static and prerendered pages too. A header rule using a `has`/`missing`
  condition Amplify cannot apply **fails the build** (to check against our CSP rules).
- Env vars: **4 KB total** per environment (names + values as JSON).
- Deploy from the CLI (`aws amplifygen3 create`, `deploy`, `--env production`) or from
  Git. First CLI deploy creates the backend; a Git push does not.
- Roll back by making an earlier deployment active; the last 50 are kept.

### Backend, auth and database [docs]

- Database: PostgreSQL 17, serverless, **sleeps after 5 minutes idle**, wakes "in seconds".
  Awake minimum 0.5 BCU, and BCU-hours are billed per second only while awake.
- **Two ways to reach it:** a PostgREST-compatible Data API, and a direct PostgreSQL
  connection. Server code uses `createDatabaseConnector()` from `@aws-amplifygen3/db-js`
  and passes `db.postgresJsOptions()` to postgres.js (our driver) or `pgConfig()` to node-postgres.
  The password is a **short-lived token** obtained with AWS credentials (new connections for up to an hour). Amplify sets
  **no `DATABASE_URL`**; the docs say not to add one for the app. `drizzle-kit` tools get a one-off URL from `aws amplifygen3 db token`.
- Direct connections log in as `amplify_admin`, the role that **owns your tables**. RLS
  does not apply to it. Limits: 150 connections per branch at 1 BCU (800 at 4 BCU); 20 new
  direct connections/s per branch (burst 100); statement timeout 30 min.
- **Migrations:** deployments apply only the `.sql` files in a `migrations/` folder. The docs say not to
  apply schema with `drizzle-kit push`. Our Drizzle-journal flow (`pnpm db:migrate`) is therefore replaced by Amplify's runner. [unverified: how its
  ledger interacts with Drizzle's `__drizzle_migrations`.]
- **Cannot create roles, superuser settings, or any object in the `auth`, `storage`, `extensions`, `realtime` and `amplify`
  schemas.** Our migrations 0003 (triggers on `auth.users`), 0006 and 0007 (`storage.buckets`) depend on exactly those.
- **Auth** is managed Better Auth. Email+password, social, passkeys, 2-step, email link/code. **No phone OTP is listed.**
  Users live in `auth."user"`; the app role can read only `id, name, email, emailVerified, createdAt` and cannot write it with SQL
  or a migration. **`auth."user".id` is `text`**, and our `users.id` is a uuid
  (every FK in the schema points at it). **No custom role field or custom JWT claim is documented**; I found nothing on
  adding fields or hooks. (Open: `plugins` in `backend.auth` and the client SDK README may say more.)
- **"A profile row at first sign-in" is the documented replacement for an auth trigger.** The app writes it itself.
- **Passwords cannot be imported** (no hash import). Users are created without a password and reset by email link.
- **Email:** a shared no-reply sender sends the built-in emails, about **100 per account per day**, and **drops mail to reserved test
  domains** such as `example.com`. Nothing documented about a verified-recipient sandbox. Custom SMTP (`platform.customEmail.smtp`)
  lifts the daily cap and enables templates (English, Spanish, Simplified Chinese built in).
- **Session:** 7-day default; a session can be read in `proxy.ts` / route handlers with `createServerAuth(...)` from
  `@aws-amplifygen3/auth-js/server`; on a deployed backend the browser holds the session by default ("token mode") and you must opt into a cookie
  (`sessionStore: 'cookie'`) for server code to see it. The cookie is **not HTTP-only**.
  The Data API and the SDK exchange the session for a 15-minute JWT.
- Auth limits: 600 sign-in/sign-up requests/min per client address; 5 auth-email requests/min per address; a 1-minute wait between resets to one address.
- Backend capacity is set per environment (`maxBackendCapacityUnits`); changing it can restart the database (503 + Retry-After).

### Things that matter for the self-hosting model [docs]

- Each organization needs **its own AWS account** with a plan subscribed in the Amplify console (plan changes are console-only).
- AWS limits Basic plans to 10 per AWS organization.
- S3 and CloudWatch Logs are **billed outside the plan** at their own rates.

### Doc-derived surprises that should shape the spike (all [unverified] until run)

1. **A Next route handler is a "CDN request".** Pro includes 1M/month and hard-stops at 3M. Progress pings (every 10 s per watcher) may count. G5 must measure this.
2. **The `auth` schema is closed to us.** The trigger-based `public.users` sync (0003) and invitation-to-enrollment trigger (0006) cannot port as written.
3. **Role in `proxy.ts`.** If no role claim exists, gate 1 cannot read a role from the token; it would need a DB lookup inside a 10 s middleware function, or drop its role-prefix redirect.
4. **uuid vs text user ids.** Either change every FK column, or keep our uuid `users.id` and add a column mapping to the Better Auth id.
5. **Direct DB access uses AWS-signed tokens**, so the Vercel-style `DATABASE_URL` secret goes away, and the backup workflow (`DIRECT_URL`, GitHub Actions) needs a different credential path.
6. **First request after the 5-minute idle sleep** can add a DB wake-up of "seconds" to a login or a page load.

## G1: Hosting (run 2026-12-21, region Ohio / us-east-2, Basic plan, preview environment)

**Result: PASS, with one workaround that the real migration must carry (hoisted node_modules).**
Everything below marked [verified] was observed on a real deployment of this repo's `main`
as of `0760cc76` plus the spike config. App name is `<APP_NAME>`; URL is `<PREVIEW_URL>`.

### What was done
1. `aws amplifygen3 create --name <APP_NAME> --yes` (created the app, two environments,
   three IAM roles: one per environment and one account-level service role).
2. `aws amplifygen3 var set` for placeholder build-time values only (Supabase URL/key,
   site URL, database URL). No real secrets were used.
3. `aws amplifygen3 deploy --env preview`. The source is uploaded and **built in the cloud**
   (`pnpm install --frozen-lockfile`, then `pnpm dlx @aws-amplifygen3/adapter-nextjs`, which runs `next build`).

### Build attempts (each 30-55 s end to end)
| # | Result | Cause |
|---|---|---|
| 1 | failed | **My mistake:** my `.amplifyignore` excluded `test/`, which our integration test files import, so `tsc` failed. Not a platform issue. |
| 2 | **failed (platform)** | The adapter packages `proxy.ts` as its own compute function and refused a dependency that lives in pnpm's default symlinked store: *"middleware asset ... @opentelemetry/api is a directory link the middleware compute cannot package ... Supported: a serverExternalPackage in a flat node_modules install."* [verified, adapter 1.1.0] |
| 3 | **passed** | Added `nodeLinker: hoisted` to `pnpm-workspace.yaml` (flat `node_modules`). Build 24 s, deploy 10 s. [verified] |

The real migration needs `nodeLinker: hoisted` (a one-line, low-risk change; it also changes local installs and CI unless scoped).
Build log notes: pnpm 12 in the build image; a warning that `@sentry/server-runtime-injection` resolves through the pnpm store and "relies on a symlink surviving packaging" (the hoisted build ran, but see runtime checks below); a pnpm notice that `esbuild` awaits build-script approval (the build still passed).

### Runtime checks against `<PREVIEW_URL>` [verified]
| Check | Result |
|---|---|
| Next.js 16.5.1 SSR, `proxy.ts` (Node runtime proxy) | Built as "Proxy (Middleware)" and runs. Signed-out `GET /` answers `307 -> /login`; `GET /dashboard` answers `307 -> /login?next=%2Fdashboard`. |
| Proxy JSON 401 for API paths | `GET /api/lectures/<uuid>/stream` signed out returns `401`, `application/json`, `cache-control: no-store`, body `{"error":{"code":"unauthenticated",...}}`, exactly as on Vercel. |
| Route handler returning JSON | `GET /api/health` returns `503 {"status":"degraded","checks":{"database":"fail","auth":"fail"}}` (expected: placeholder database and auth). |
| Server action | Invoking the real `signInWithEmail` action id over HTTP runs in the compute function and returns an RSC payload with validation state. **Limit of this test:** my hand-built form encoding did not bind the `email` field, so a real sign-in (database, session cookie, redirect) is NOT tested here. It is covered by G2, G3 and G6. |
| Security headers / CSP | Every header from `next.config.ts` is present on pages and on the server-action response: HSTS, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `X-Content-Type-Options`, and `Content-Security-Policy-Report-Only`. The proxy's own redirects carry only `nosniff` and HSTS (not the full set); worth checking against Vercel behaviour. |
| Static page caching | `/login` is prerendered and served by CloudFront with `cache-control: public, max-age=3600`. |
| Env vars | Plain variables are readable at build and run time; `NEXT_PUBLIC_*` must be set before the build (it was). Our ~14 variable names fit the 4 KB total comfortably [unverified exact size]. |
| Sentry | Build and run succeed with no DSN (no-op). **Source-map upload is unverified** (no auth token used, by instruction). |
| Warm latency (from a laptop in the US Northeast) | about 0.18-0.29 s for the proxy redirect, a static page, and a server action. |
| Request body limit | 4 MB and 5.5 MB server-action bodies gave `500` (this is most likely Next's own 1 MB server-action default, not Amplify), 7 MB gave `400` (consistent with the documented 6 MB platform limit; which layer answered is unverified). Irrelevant to us: uploads go straight to storage. |

### Runtime limits (from the quotas page, [docs])
Function timeout 60 s; middleware (proxy) timeout 10 s; memory up to 2,048 MB; request body 6 MB; package 512 MB; Node.js 24; one compute function for all routes; 50 deployments kept; at most 1 concurrent deployment on Basic.
Not tested: the 60 s timeout itself.

### Cold start [verified]
After 15 minutes idle, the first request that needed the compute function (a server action) took **2.43 s**; the next took **0.25 s**. So a cold start adds about **2.2 s** to the first request after an idle spell. A proxy-only redirect after the same idle stayed at about 0.18 s (proxy function, or still warm; not separated).

### Findings that matter beyond G1
- **First deploy created a hidden shared role.** `AmplifyGen3ServiceRole` is account-level, not per app. Relevant to cleanup and to "one account per organization".
- **Preview URL is public by default** (access control is a separate feature). It served our login page to the open internet with placeholder config.
- The deploy command prints the preview URL; with `AWS_AMPLIFY_TELEMETRY=0` the CLI's anonymous telemetry is off for the session (default is on).
- Compute usage is not visible through the CLI; it is on the console's usage page [unverified from CLI].

## G3: Database, part 1: migrations (run 2026-12-21 against the LOCAL Amplify backend, [verified-local])

`aws amplifygen3 local run` starts the same backend image that runs in the cloud (Postgres 17, roles
`amplify_admin`, `anon`, `authenticated`, `service_role`, `postgres`). Results below are from that local
image, **not yet from the cloud database**; the cloud run repeats them (part 2, below, when done).

### Our 13 migrations replayed one by one (`migrations/<14-digit timestamp>_<name>.sql`)
| Migration | Result | Why |
|---|---|---|
| 0000, 0001, 0004, 0005, 0008, 0009, 0010, 0011, 0012 | applied unchanged | plain Postgres |
| 0002 revoke PostgREST grants | **fails** | `ALTER DEFAULT PRIVILEGES FOR ROLE postgres`: "permission denied to change default privileges" (the migration role is `amplify_admin`). The `REVOKE`s themselves work. |
| 0003 auth user triggers | **fails** | `relation "auth.users" does not exist`. Amplify's table is `auth."user"`, `id` is `text`, and migrations cannot create objects in `auth`. |
| 0006 invitation trigger + `lectures` bucket | **fails (whole file rolls back)** | `INSERT INTO storage.buckets`: no `storage` schema. The invitation trigger in the same file is plain `public` SQL and is lost with it. |
| 0007 syllabus + course materials | **fails (whole file rolls back)** | same `storage.buckets` insert; the `course_materials` table and the two `courses` syllabus columns are lost with it. |

Each migration runs in its own transaction, so a failure leaves no half-applied state, but a later migration does not
stop on an earlier failure when run individually. Replaying everything leaves **18 of 19 tables** (no `course_materials`).

### Clean baseline plan (tested)
1. `drizzle-kit generate` from `lib/db/schema.ts` into an empty folder produces one 323-line baseline with all **19 tables**,
   with no Supabase references. It applies cleanly on a fresh database. [verified-local]
2. Diffing that baseline's `pg_dump` against the replayed database showed **no differences** apart from the table that 0007 lost
   (column order aside). So `schema.ts` models everything, including the hand-written check constraints.
   Nothing in 0008-0012 is invisible to Drizzle.
3. A second migration carries the only portable hand-written SQL: the 0002 `REVOKE`s without `FOR ROLE postgres`, and the
   0006 invitation function and trigger. It applies cleanly, and a test proved the trigger enrolls an invited student
   (case-insensitive email match). [verified-local]
4. Dropped for good: the `storage.buckets` inserts (S3 replaces them, see G4) and the `auth.users` triggers (replaced by
   app-level provisioning, see G2).
5. Amplify's migration runner keeps its own ledger (`amplify.migrations`, name plus checksum). Our Drizzle ledger
   (`drizzle.__drizzle_migrations`) and `pnpm db:migrate` would not be used in an Amplify deployment. `drizzle-kit generate` can still
   write new SQL, which is then copied into `migrations/` with `aws amplifygen3 local migration create`. [docs, consistent with the local run]

### Data API as a wall [verified-local]
- There is no switch to turn the Data API off [docs]. It serves tables in `public` that have grants.
- On a fresh baseline, `anon` and `authenticated` have **no** privilege on any of our tables (`has_table_privilege` false for select and insert);
  only `service_role` (reachable only with SigV4-signed AWS credentials, server side) has default privileges. The CLI's own lint warns that every
  Data API request on those tables fails with `42501`. So our "deny by default, all access through server code" design holds without extra work.
- Note `pg_dump` 17 against this server emits `pg_attver` column options; strip them before reusing a dump (relevant to G6).

## G2: Auth, part 1 (run 2026-12-21 against the LOCAL backend, [verified-local]; the cloud run is part 2)

Managed Better Auth, `backend.auth` in `amplify.jsonc`: email+password on, `requireEmailVerification: true`, 12-character minimum.
Test script: `scripts/spike-amplify/auth-flow.mjs` (official client SDK; reads the local mail catcher). Spike routes are under `app/api/spike/*`, `app/spike-auth`, `lib/spike-amplify/*`.

| Requirement | Result |
|---|---|
| Sign-up | PASS: creates an unverified user, returns no session |
| Email confirmation | PASS: sign-in before verifying is refused with `EMAIL_NOT_VERIFIED`; the verification email arrives; its link verifies the address (HTTP 200); sign-in then works |
| Password reset by emailed link | PASS: reset email arrives; the link 302-redirects to the `redirectTo` page on our origin with `?token=`; `resetPassword` with the token works; the old password then fails and the new one works |
| Session readable server-side in a **route handler** | PASS: `createServerAuth(...).getUser()` validates the session against the backend |
| Session readable in **`proxy.ts`** | PASS for **presence**: `getSessionCookie(...)` (documented as "doesn't validate the session"). Signed out: JSON 401 from the proxy. Validation happens in the handler (gate 3). |
| A **role** available for the three-gate chain | **PASS only through our own table.** The token carries `role: authenticated` (the *Postgres* role), `app_metadata` and `user_metadata` are empty, and the docs list no custom field, claim, or hook. **Role stays in `public.users.role`** and is looked up by auth user id. |
| Server-side sign-in (our own route, per docs) | PASS: `POST /api/spike/sign-in` posts to the backend with the publishable key and `Origin`, copies the session cookie (name from response, value decoded, HttpOnly, Path=/, SameSite=Lax) and later requests are authenticated |

JWT claims observed: `iat, sub, email, email_verified, name, role, sid, exp, iss, aud` (15-minute JWT minted from the session).
User object fields: `app_metadata, aud, created_at, email, emailVerified, email_confirmed_at, id, image, name, role, twoFactorEnabled, updated_at, user_metadata`.

### Answer to the open design question: what replaces the `auth.users` trigger?
- Amplify forbids triggers or any object in `auth`, and `auth."user".id` is `text` (ours is `uuid`, referenced by ~every table).
- **Tested design: a mapping column.** `ALTER TABLE users ADD COLUMN auth_user_id text UNIQUE` (migration `20260101000003`).
  `getSpikeUser()` runs on each authenticated request: (1) find our row by `auth_user_id`; else (2) if a row with the same
  **verified** email exists and is unlinked (a migrated or invited user), link it; else (3) insert a new `student` row
  (the existing invitation trigger then enrolls any pending invitations). Never link or create from an unverified email.
  Verified: first sign-in created the row with the link set; a role change in SQL was reflected on the next request. [verified-local]
- Consequences: nothing else in the schema changes; the role-prefix redirect in `proxy.ts` can no longer be done from the token alone, so
  gate 1 becomes "has a session cookie", and role gates stay in layouts, pages and actions (gates 2 and 3, which already re-check the DB).
  An alternative that restores gate 1's role bounce is a database read inside the proxy (10 s limit, extra latency, can wake the sleeping database): not recommended.
- Phone OTP: **no path found.** The auth docs list email+password, social providers, passkeys, two-step (authenticator app / emailed code), email links and emailed one-time codes. An SMS provider is not listed. Out of scope per instructions.

### Email, sandbox or domain gate
- Local backend: all mail goes to a local catcher; no gate. [verified-local]
- Cloud: a shared no-reply sender (about 100 auth emails per account per day, silently drops mail to reserved test domains such as `example.com`). The docs mention no verified-recipient
  sandbox. **To be verified in part 2** with one real address. Custom SMTP (`platform.customEmail.smtp`) removes the daily cap and enables templates; with SES that brings SES's own sandbox and domain verification back.

### New findings (G2 part 1)
- **hoisted pnpm layout leaves `tslib` unresolvable** for `@aws-crypto/sha256-js` (a dependency of the browser SDK). Adding `tslib` as a direct dependency fixes it. [verified-local]
- **`next dev` rewrites `AGENTS.md`** with upgrade-reminder text during the spike; not committed.
- The browser client defaults to token mode on a deployed backend (session stays in the browser); server code only sees a session if the app opts into a cookie or copies the backend cookie itself (our `sign-in` route does the latter).

## G4: Files (S3), part 1 (run 2026-12-21 from a laptop with the account's temporary role credentials, [verified])

Private bucket `<BUCKET>` in the same region: all four Block Public Access flags on, default encryption on (AES256), CORS for the app origin only,
a 1-day lifecycle (expire objects; abort incomplete multipart uploads). Test script lives outside the repo; results:

| Check | Result |
|---|---|
| Presigned PUT, content type and exact length signed | PASS: right type and length 200; another content type 403; a 3x larger body 403 |
| Presigned POST with a policy (`content-length-range`, `Content-Type` equals) | PASS: within range 204; over the max **400 EntityTooLarge**; wrong type 403. This is the cleanest "enforced max size" for single-part uploads |
| Multipart upload with server-presigned parts | PASS: three parts (5, 5, 2 MiB) accepted; a part URL used with a larger body refused (403); completed object has the summed size and the type from `CreateMultipartUpload`; abort works |
| Enforcing a max size on multipart | **The server decides.** A part URL signs an exact `Content-Length`, so the server fixes the number and size of parts it will presign; a client cannot exceed that. Re-check the final size with `HeadObject` after completion and delete if it is over (a policy-style size range does not exist for multipart). A lifecycle rule aborts abandoned uploads |
| Presigned GET: Range | PASS: `bytes=1000-1999` gives 206 with the right `Content-Range`; suffix ranges work |
| Presigned GET: expiry | PASS: a 5 s URL answered 403 after 7 s |
| Browser CORS | PASS: preflight from the app origin allowed; `ETag` is exposed (needed to complete a multipart upload from the browser); another origin gets no grant |
| ~500 MB multipart | **Not run yet: waiting for Sam's OK** (small cost, but he asked to be asked first). The mechanism above is the same at any size |

**Important limit of this test:** the URLs were signed with *temporary* credentials (about one hour). A presigned URL stops working when the credentials that signed it expire, so
the maximum validity is the remaining life of the runtime's credentials, whatever `expiresIn` says. How long the deployed app's credentials last is tested in part 2 (see the runtime check below).

### Cloudflare Worker cache (`workers/video-cdn`)
- The Worker takes a request signed with our HMAC that carries the **origin URL** and the object path, checks that the origin host is the allowed one, and fetches 8 MiB chunks with `Range`, caching by **object path** (not by URL), so a changing signature does not defeat the cache.
- **Mapping to S3: keep it.** Mint a presigned S3 GET URL as `originUrl` and set the allowed origin host to the bucket's host. S3 answers `206` with the same `Content-Range` shape. One change: S3 returns **403** (not 404) for a missing key or expired URL; the Worker only maps 404/400, so a 403 would surface as "bad upstream" 502.
  Add a 403 mapping. [reasoned from the code and from the verified S3 behaviour; the Worker itself was not re-run against S3]
- **Alternative: CloudFront in front of S3** (origin access control, signed URLs with a key pair). It caches on the path and ignores the signature parameters, and keeps everything inside one AWS account, but needs a distribution, a key group and key rotation per organization. It is billed separately from Amplify.
- Cost note: **S3 storage, requests and egress are billed outside Amplify** at S3's own rates, and so is any CDN. Amplify's own data-transfer allowance covers only what Amplify's CDN serves (the app), not the bucket.

## G4: Files (S3), part 2 (run 2026-12-21)

| Check | Result |
|---|---|
| **~500 MiB multipart** from a laptop: 8 server-presigned parts (7 x 64 MiB + 52 MiB), 4 in parallel | **PASS**: object is exactly 524,288,000 bytes with the signed content type, in 77 s (about 6.5 MiB/s on this connection); checked against a 600 MiB server-side cap with `HeadObject`; deleted afterwards |
| Seek read from the middle of the 500 MiB object (presigned GET + `Range`) | PASS: HTTP 206, exact 8 MiB, correct `Content-Range` |
| Bucket connected as an Amplify integration (`integration connect s3`, bring-your-own bucket) | PASS: after the next deploy the app gets `BUCKET_NAME` and `BUCKET_REGION` and a role policy for the bucket; nothing is created for us (the bucket stays ours, billed by S3) |
| Presigning **from the deployed runtime's own credentials** | PASS: a route handler signed a PUT (uploaded 1 KiB, HTTP 200) and a GET with `expiresIn` 12 h. The credentials are temporary (they carry a session token) and the SDK does not expose their expiry |
| Does the 12 h URL outlive the runtime credentials? | **Not cut short within 2 h**: a URL issued by the deployed app was re-fetched every 30 minutes for 2 hours, 4 of 4 HTTP 200. The full 12 h was not measured |

Verdict for G4: **PASS**. The only code that changes shape is the upload path in the browser (multipart needs a part list and ETags where Supabase's signed upload token took one request).

## G3: Database, part 2 (cloud, Basic plan, run 2026-12-21) [verified]

| Question | Finding |
|---|---|
| Connection | Direct, TLS on (certificate chain is the normal Amazon one), Postgres 17.9, logs in as `amplify_admin` (owns our tables, bypasses RLS). The password is a short-lived token minted by `@aws-amplifygen3/db-js`; no `DATABASE_URL` exists. `lib/db/index.ts` changed only by building the client from the connector's options (a top-level `await`) behind a flag |
| Pooling | **No external pooler.** The connector defaults to a pool of 5, 30 s idle timeout, 15 s connect timeout, and refreshes the token 60 s before expiry. Our existing `max: 5` per instance maps one to one. `SHOW max_connections` reports 2000, but the docs list **150 direct connections at 1 BCU** (800 at 4 BCU) and 20 new connections per second per branch [docs]; which one binds was not tested |
| Prepared statements | **Work** (the connection held 4 to 32 prepared statements). The app's `prepare: false`, which exists only for Supavisor's transaction mode, is no longer needed |
| Concurrency timing | 30 parallel 50 ms queries on a **cold** pool: 1.3 s (opening 5 TLS connections); on a **warm** pool: 305 to 350 ms (ideal for pool 5 is 300 ms) |
| **Wake after idle (Basic)** | Compute kept warm with health pings, database untouched for about 8 minutes: first database request **2.21 s** against 0.26 s warm (**about +2 s**). Everything cold (compute and database asleep 7 minutes): **5.04 s** against 0.37 s. So the first student after a quiet spell waits about 2 to 5 s once |
| What Pro does | The docs describe the 5-minute sleep for every plan and show **no always-on or minimum-capacity setting** [docs, not run on Pro]. What differs on Pro is allowances, 7-day PITR, and no 7-day idle pause of the backend (that pause is Basic-only) |
| Forward migrations through the real pipeline | **PASS.** Deploy applied migration 0013 from an unmerged feature branch as a fourth file: "1 applied, 3 skipped" (4.8 s; the first deploy with a backend took 22 s). The platform auto-enables RLS on new tables and prints a notice |
| Data API as a wall in the cloud | **PASS.** On all 21 public tables: `anon` 0 tables with any privilege, `authenticated` 0, `service_role` 21 (that role only works with AWS-signed requests). RLS is on for 21 of 21. Lint reports `no_api_grant` for every table, as wanted. Note that a leak of the app role's AWS credentials would reach the Data API as `service_role`, which bypasses RLS |
| Backups | PITR: none on Basic, 7 days Pro, 14 days Pro Plus [docs]; `backend restore` restores production into a new branch [docs]. **Not run** (Basic) |

## G2: Auth, part 2 (cloud, run 2026-12-21)

| Check | Result |
|---|---|
| Sign-in through our own server route against the cloud backend | **PASS**: HTTP 200, cookie `__Host-amplifygen3.session_token` (HttpOnly, Secure, SameSite=Lax, Path=/, 7 days) |
| Session visible in `proxy.ts` (presence) and in a route handler (validation) | **PASS**: signed out gets JSON 401 from the proxy; with the cookie, `getUser()` in the handler resolves and our role comes from our table |
| Accounts created by an operator (`backend user create --email-verified`, password on stdin) | **PASS**: the account works at once, no email is sent. This is the **account-mapping path for migration** |
| Same chain for pages (three gates) | **PASS** in G6: a student sent to `/professor` and `/admin` is bounced by the layout (gate 2), a professor sent to `/admin` too, signed out goes to the sign-in page from the proxy |
| Sign-up and reset-request against the cloud backend with a real address | Both accepted (HTTP 200). The reset response is the same whether or not the address exists (no account enumeration). The new user object carries `role: "user"` and `banned`, `banReason`, `banExpires` fields: a **possible home for our `users.status` suspension** (unverified, not tested) |
| **Real email delivery from the shared sender** | **PASS for delivery [verified by Sam]**: both emails (sign-up confirmation, password reset) arrived at a real mailbox from the shared sender; no recipient-verification step was needed. Sam's report: confirmation shown at 11:19 and reset at 11:20 Eastern (16:19 and 16:20 UTC), against send times of 16:19:56 and 16:20:12 UTC, so **each arrived within about a minute** (minute resolution); both in the **main inbox, not spam**; branded with the configured app name ("Spike Academy"); subject lines as expected. The sender's address was not reported (**unknown**). The reset link opened on our own origin (the `redirectTo` was honoured). The page shown was the spike sign-in page, because the spike proxy redirects signed-out requests to paths it does not list as open, and the redirect dropped the token: so **completing a reset through the cloud link was not tested** (it was tested against the local backend, G2 part 1) |

## G6: Demo migration rehearsal (run 2026-12-21) [verified]

Source: Sam's throwaway **dev** Supabase project (Sam confirmed it is not production). Target: the spike's cloud backend, preview environment. Nothing was written to Supabase: `pg_dump` ran in a Docker `postgres:17` container with `default_transaction_read_only=on`, public schema only, the connection string read from `.env.local` into an environment variable and never printed.

Steps, in order:
1. Dump public schema (schema-only and data-only, `--no-owner --no-privileges`): 21 tables, 8 users, 19 lectures, 11 enrollments, and so on (counts only; contents were not displayed).
2. Target schema: the committed baseline plus three more migrations (grants and invitation trigger, `auth_user_id` column, and 0013 from another branch), applied by `aws amplifygen3 deploy`. **The dev database was ahead of this branch** (0013 from an unmerged feature branch), which is a realistic test: the schema had to be brought forward first.
3. Restore: `aws amplifygen3 db token` gives a URL; `psql -1` (single transaction) loads the data dump. Two real-world details: **(a)** a data restore needs the user triggers off on `users` (it fires the invitation trigger); `amplify_admin` owns the table so `ALTER TABLE ... DISABLE TRIGGER USER` works without superuser (it is not one); **(b)** a migration that **seeds a row** (0013's `organization_settings`) collides with the restored copy, so the seed row is truncated first. In a real cutover: restore into the empty schema, then apply seed-style migrations.
4. TLS gotcha: the URL ends `sslrootcert=system`, and the stock `postgres:17` image has no system CA bundle, so verification failed. Fixed without weakening it by giving psql Amazon Root CA 1 from the Mac's trust store (fingerprint checked).
5. Verification: **21 of 21 tables have identical row counts** (users has one extra, the earlier cloud test account). Schema diff against Supabase's public schema shows only: the three Supabase-only functions (`handle_new_auth_user`, `sync_auth_user_contact`, `sync_user_role_claim`) and the JWT-role trigger (all dropped on purpose), our new `auth_user_id`, and column order (Supabase added some columns later with `ALTER`).
6. Account mapping: restored rows have no auth account. For each person: create the sign-in account by email (operator CLI `backend user create --email-verified`, or an emailed reset link), then the first sign-in links it (`auth_user_id`) by **verified email** and keeps the existing role and enrollments. Passwords cannot be imported [docs], so every migrated person sets a new one. Done for a synthetic professor and a synthetic student (`example.test` addresses; the rows with real-looking addresses were left unlinked).
7. **Click-through on the live preview** (needed a flag-gated shim in `lib/auth/session.ts`, `lib/db/index.ts` and the spike proxy, about 25 lines):
   - Student: `/dashboard` ("My courses", 7 enrolled), a course page, three lecture pages: all 200.
   - Professor: `/professor`, a course page, lecture edit pages, course edit: all 200 with the restored data.
   - Role gates: student to `/professor` and `/admin` gets 307 to `/dashboard`; professor to `/admin` gets 307 to `/professor`; signed out goes to the sign-in page.
   - A student opening a course they are **not** enrolled in gets HTTP 200 with Next's not-found fallback (`NEXT_HTTP_ERROR_FALLBACK;404`, `noindex`); no title, no lecture links in the body. The 200 status is Next's streaming behaviour, not a data leak. [on Vercel the same is expected, not re-run]
   - Not covered: playing lecture video (restored lectures point at objects that live in Supabase Storage; objects would have to be copied to S3 and the stream route switched, see task list).

## G5: Cost and limits (desk model; Basic cannot show Pro behaviour)

**Measured:** all my testing (builds, dozens of requests, a cold wake, a 30-query burst) consumed **0.00 BCU-hours** on the backend. Compute vCPU-hours and GB-hours are visible only on the console's usage page (not in the CLI).

**Model.** 50 students watching at the same time, one progress ping every 10 s: 360 pings per student-hour, 5 requests per second at peak. Per ping (estimates, to be checked on a real usage page): 0.4 s wall time (measured warm round trips were 0.26 to 0.37 s), 1 GB memory billed, 30% of wall time as CPU. Pages and API calls add about 25%.

| | A: 2,000 student-hours a month | B: 6,000 student-hours a month |
|---|---|---|
| Pings | 0.72 M | 2.16 M |
| CDN requests (pings + 25%) | about 0.9 M | about 2.7 M |
| Compute memory | 80 GB-h (Pro allows 1,000) | 240 GB-h |
| Compute CPU | 24 vCPU-h (Pro allows 100) | 72 vCPU-h |
| Backend compute (50 concurrent is about 35 small queries a second, so 0.5 to 1 BCU while awake) | about 60 BCU-h (Pro pools 300) | about 270 BCU-h |
| Plan that fits | **Pro, $20** (CDN requests 90% of 1 M) | **Pro Plus, $45** (Pro would pass 1 M and be stopped at 3 M) |
| S3 (100 GB catalog, cache misses only) + SES + CloudWatch | about $3 to 6 | about $5 to 10 |
| **Monthly total** | **about $25** | **about $50 to 55** |
| Today's stack (Vercel Pro + Supabase Pro, from PROGRESS.md) | about $45 | about $45 plus Supabase egress overage if the Worker cache misses |

**Per account or per app:** allowances are **per AWS account and pooled** across the account's apps and backends (Basic's 100 BCU-hours is per backend, with 2 backends per account) [docs]. When one backend runs out, Amplify pauses **every branch** of that backend, so a busy preview environment can pause production if they share a backend [docs].

**What happens past a Pro allowance** [docs]:
- **Compute (vCPU or memory):** server-side compute pauses until the allowance resets; with overage on it bills $0.12 per vCPU-h and $0.0159 per GB-h up to a cap you set.
- **Backend compute:** the backend pauses and **stays paused until a person runs `aws amplifygen3 backend resume`** (takes minutes); overage is $0.10 per BCU-h.
- **CDN requests and data transfer: no overage rate at all.** Amplify **stops serving the site** at 3 M requests or 3 TB in a billing cycle on Pro (or if usage stays over 1 M for three cycles in a row). Money does not fix this; only a bigger plan does. A heartbeat design (a request every 10 s per viewer) is the thing most likely to hit this.

## Migration task list (sizes: S under a day, M a few days, L about a week or more)

| # | Task | Size | Risks |
|---|---|---|---|
| 1 | Hosting and pipeline: `amplify.jsonc`, adapter build, `nodeLinker: hoisted`, env vars (4 KB total), `.amplifyignore`, CI deploys by CLI | M | Git-push deploy and source-map upload **unverified**; Basic allows 1 concurrent deployment |
| 2 | Auth swap: login, register, reset, resend, update-password pages and actions, `/api/auth/callback`, `lib/auth/session.ts`, `proxy.ts` gate 1 (presence only), `lib/supabase/*` | L | New product; no phone OTP; password reset and confirmation email branding and limits need custom SMTP (SES) and its sandbox/domain steps |
| 3 | Account mapping: `auth_user_id`, link-by-verified-email logic, email-change sync (replaces `sync_auth_user_contact`), suspension (`users.status` is not enforced today; the auth user has `banned` fields, untested) | M | Linking must never trust an unverified email |
| 4 | Database driver and migrations: `lib/db/index.ts` (connector, async), drop pooler logic and `prepare: false`; re-baseline `drizzle/` into `migrations/` with timestamp names and a workflow (generate, copy); drop Supabase-only SQL (0002 default privileges, 0003, 0006 storage, 0007 bucket) | M | `drizzle-kit push`/`migrate` not usable; a 14-digit-timestamp convention to keep in sync with drizzle's journal |
| 5 | Storage: replace `lib/storage` (Supabase signed upload tokens and service role) with S3 presigned and multipart uploads for lectures, syllabus, materials and assignments; browser upload code; delete service-role key use | L | Multipart needs part sizing, ETag collection, abort and lifecycle rules; max size enforced by the server for multipart |
| 6 | Video CDN: point the Cloudflare Worker at presigned S3 URLs (origin host allowlist, map S3's 403 as "not found/expired"), or move to CloudFront signed URLs | M | Worker free plan has its own request ceiling (already known); CloudFront adds key rotation per organization |
| 7 | Backups and restore drills: replace `scripts/backup` (Supabase pooler) with `db token` dumps plus PITR on Pro; update `docs/RUNBOOK.md` | M | PITR untested; encrypted offsite dump still needed |
| 8 | Data and object cutover runbook (G6 steps, copy Storage objects to S3, re-link accounts, password reset wave) | M | Throwaway data only today; real cutover is a person-by-person password reset |
| 9 | Heartbeat load: reduce the number of requests that pass through the CDN (longer ping interval within the 20 s segment rule, or batching) | S to M | Touches anti-scrub constants (`lib/progress/policy.ts`); Sam decides |
| 10 | Tests and audit: integration harness (`test/`), health probes, re-score the 13 audit checklists, RUNBOOK and API.md updates | M | |

Rough total: **4 to 6 weeks of one builder's time** [estimate].

## What breaks the "each organization self-hosts on its own accounts" model

- **One AWS account per organization is mandatory** (allowances, the account-level shared service role, region restrictions, billing all attach to the account). Today's template needs four accounts (Vercel, Supabase, Cloudflare, GitHub); this one needs AWS plus GitHub, but **AWS onboarding is heavier**: I needed an IAM user, a custom policy, a CLI sign-in and an organization policy check before the first deploy, and the console's account and sign-in screens confused even an administrator.
- **Production needs Pro or Pro Plus** (Basic pauses its backend after 7 idle days and has no PITR). Every organization pays at least $20 a month before S3.
- **Someone must watch allowances and run `backend resume`** after a pause; an organization with no operator can be offline until someone does it. CDN-request and transfer overage cannot be bought.
- **Regions:** SSR and backends exist only in 10 regions; an organization elsewhere (or with a region policy) may not be able to use it.
- **No phone OTP**, so the "forgot password" fallback through SMS goes away for every organization.
- **S3, CloudFront, SES and CloudWatch are billed outside Amplify** and each has its own setup (SES production access request for real email volume).
- **The platform is weeks old** (generation 3 launched 2026-11-30 per Sam); a template shipped to organizations inherits breaking changes with nobody from our side supporting them.
- **Upside:** one console, one bill, no third-party CDN account if CloudFront replaces the Worker, and one place for logs.

## Recommendation: **wait about 3 months, then re-run G1, G2 email, G4 on Pro**

Technically, the gates pass: hosting, auth, database, files and a full demo migration all worked, with a handful of workarounds and one real gap (phone OTP). That makes "no-go" the wrong call. But I would not move now, for four reasons:
1. **The CDN-request hard stop.** Our progress heartbeat alone is 0.7 M to 2.2 M requests a month at 50 concurrent students, against 1 M on Pro, and exceeding it **stops the site** with no way to pay. The plan that fits at the busy end is Pro Plus ($45), which erases the price advantage. Whether pings count as "CDN requests" is **[unverified]**: needs a Pro month or the console usage page.
2. **Operations that need a person.** A paused backend stays paused until someone runs a CLI command; that is hard for self-hosting organizations with no operator.
3. **Weeks-old product** and a packaging workaround (`nodeLinker: hoisted`); error messages and limits are still moving.
4. **Largest cost is in auth and storage (tasks 2 and 5), not in the database.** Doing them before launch is cheapest, but doing them twice (if Amplify changes) is not.

What would flip this to **go**: (a) Sam confirms on the console usage page that pings count as CDN requests at a rate we can live with, or accepts Pro Plus or a longer ping interval; (b) real email delivery from the shared sender works (or SES custom SMTP is acceptable); (c) a short Pro-plan re-test of the pause and resume path. If a launch date forces a decision now, the migration is cheaper today than it will ever be (no real data), and I would take tasks 4, 5 and 6 first because they carry no auth risk.

## Final results (appended at the end of the run)

- Email: both messages arrived within about a minute, in the inbox, branded with the app name (see G2 part 2).
- **12 h presigned URL issued by the deployed runtime (15:51 UTC): still valid at +30, +60, +90 and +120 minutes (4 of 4 HTTP 200).** So the runtime's temporary credentials do not cut a long-expiry URL short within 2 hours. Whether it survives the full 12 h was not measured.
- Console usage numbers: not read.

## Teardown and final inventory (2026-12-21, after the 12 h URL test finished)

**Deleted (all created by this spike):**
- Amplify app `<APP_NAME>` with both environments, deployments, the backend database, the data API and all auth users (the CLI deleted the per-environment IAM roles with it; the app listing is empty afterwards).
- The S3 integration (disconnected from the preview environment first, then deleted) and the test bucket `<BUCKET>`. Before deleting it: versioning never enabled, 0 delete markers, 0 unfinished multipart uploads, and the last object was removed (0 versions left).
- The account-level shared role `AmplifyGen3ServiceRole` (the account had no Amplify role before the spike; IAM roles are back to the starting count of 14).
- The local Amplify test stack (containers, network, database volume).

**Read-only inventory afterwards (home region, `<REGION>`):** 0 Amplify apps (Gen 1/2 and Gen 3), 0 S3 buckets, 0 CloudFormation stacks, 0 SES identities, 0 Lambda functions, 0 CloudFront distributions, 0 RDS, 0 DynamoDB tables, 0 EC2 instances, addresses and volumes, 0 certificates, 0 WAF web ACLs, 0 secrets, 0 container repositories, 0 SNS topics, 0 SQS queues, 0 hosted zones, 0 customer KMS keys. In `us-east-1` (where Amplify's global pieces would live): 0 certificates, 0 WAF web ACLs, 0 CloudFront distributions, 0 log groups. Every other region tested is blocked by the organization policy (explicit deny), so nothing could be created there.

**Log groups:** the five CloudWatch log groups named `/aws/amplifygen3/<APP_NAME>/...` (kept by design when an app is deleted) were deleted with the owner's approval; 0 log groups remain in the region.

**Spend:** Cost Explorer shows $0.00 for December so far and $0 on each of the last four days, by service nothing to list. Cost Explorer lags up to about a day, so today's S3 and CloudWatch usage is not in it yet; my estimate for it is well under $0.01. No budget was visible from this login (it may be set on a billing account).
