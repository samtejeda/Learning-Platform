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
| Step 0 prep | in progress | docs read; waiting on an AWS profile and region |
| G1 Hosting | not started | |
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

## Open items waiting on Sam

- AWS profile name and region (the message contained literal `<PROFILE_NAME>` and `<REGION>` placeholders, and `aws configure list-profiles` is empty on this machine).

## Report sections still to write

Per-gate evidence, migration task list (S/M/L + risks), monthly cost estimate, what breaks
the self-hosting model, recommendation.
