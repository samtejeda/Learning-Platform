# Spike: AWS Amplify (Gen 3) evaluation, December 2026

> **THROWAWAY EVALUATION. Branch `spike/amplify`. Not for `main`.**
> This repo is public. No account IDs, ARNs, bucket names, endpoint URLs or personal
> email addresses appear here; placeholders only (`<ACCOUNT_ID>`, `<REGION>`,
> `<APP_NAME>`, `<BUCKET>`, `<BACKEND_URL>`).

Status legend: **PASS** / **FAIL** / **UNKNOWN**. Every claim is tagged:

- **[docs]** read in AWS's own documentation, not yet confirmed by running anything
- **[verified]** observed in a real Amplify project during this spike
- **[unverified]** a guess or an inference; do not rely on it

Nothing below is [verified] yet. Step 0 is a documentation read only.

## Gate status

| Gate | Status | Notes |
|---|---|---|
| Step 0 prep | done | docs read, CLI logged in, account inventory clean |
| G1 Hosting | **PASS with one required workaround** (cold start still to measure) | see G1 section |
| G2 Auth | not started | |
| G3 Database | not started | |
| G4 Files | not started | |
| G5 Cost and limits | not started (desk model drafted below) | |
| G6 Demo migration rehearsal | not started | |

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

## Open items waiting on Sam

- Read the Amplify usage page in the console after G1 builds (CLI does not show compute usage).

## Report sections still to write

Per-gate evidence, migration task list (S/M/L + risks), monthly cost estimate, what breaks
the self-hosting model, recommendation.
