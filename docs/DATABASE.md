# Database (Amplify branch)

How the `migrate/amplify` branch reaches, changes and tests its database.
Production on `main` still runs on Supabase with `drizzle/`; nothing here
touches it, and nothing here may be pointed at it.

## How the app connects (`lib/db/`)

| `DATABASE_URL` | Path | Used by |
|---|---|---|
| unset | Amplify connector (`@aws-amplifygen3/db-js`): short-lived password, TLS | deployed app, `aws amplifygen3 local run` |
| set | that URL | local development, tests, CI build |

Each process logs `db.connection_source` with the path taken, never the URL.

In production mode (`NODE_ENV=production`, which includes `next build` and
`next start`) a set `DATABASE_URL` is an **error** unless
`DB_ALLOW_DATABASE_URL_IN_PRODUCTION=1`. CI sets it for its placeholder build.
Never set it in a deployment.

A deployed app needs `AMPLIFY_BACKEND_BRANCH_ARN`, `AMPLIFY_DATABASE_HOST`,
`AMPLIFY_DATABASE_PORT` and `AMPLIFY_DATABASE_NAME`, which the backend's
deployment sets. `lib/db` connects when it is first imported, so **whether an
Amplify cloud build can import it is not yet verified**; the first deploy must
check.

## Local database and tests

Needs Docker.

```bash
pnpm db:local:up      # PostgreSQL 17 in a container on 127.0.0.1:54329, migrations applied
pnpm test:integration # fake accounts only
pnpm db:local:reset   # drop and rebuild the test database
pnpm db:local:down    # remove the container and its data
```

To run the app against it, set
`DATABASE_URL=postgresql://postgres:local-only@127.0.0.1:54329/learning_platform_test`.
Signing in will not work until the auth swap.

The container matches Amplify's backend: **PostgreSQL 17** (AWS documents 17 for
deployed and local; the local backend image 1.2.1 ran 17.12, a cloud backend
ran 17.9 in the spike) with its **builtin `C.UTF-8` collation**.

Guards, so nothing can reach a real database by accident:

- `db:*` and `test:integration` ignore `.env.local` and `DIRECT_URL`, and accept
  only a loopback URL whose database is `learning_platform_test`
  (`lib/db/local-guard.mjs`). `TEST_DATABASE_URL` may change the port.
- The test setup removes any Supabase or Amplify variables from the environment.
- The seed (`test/seed.ts`) refuses to run or clean up if the database holds
  any account, invitation, settings value or audit row the tests did not create.

Still reading `.env.local`, unchanged: the `scripts/flow-*`, `db-query`,
`auth-session` and `cdn:verify` helpers. On this branch do not run them against
Supabase.

## Changing the schema

`lib/db/schema.ts` is the source of truth.

1. Edit `schema.ts`.
2. `pnpm db:generate` writes `migrations/<14-digit timestamp>_<name>.sql` and a
   snapshot in `migrations/meta/`. No copy step.
3. Read the SQL, then `pnpm db:migrate` (local) and `pnpm db:check`.
4. Commit `schema.ts`, the `.sql` file and `meta/` together.

For SQL Drizzle cannot model (functions, triggers, comments, seed rows):
`pnpm exec drizzle-kit generate --custom --name=<slug>` and write it by hand.

Never edit a migration that has been applied anywhere: both the local script and
Amplify's ledger (`amplify.migrations`) store a checksum. Migrations are
forward-only and must stay safe for the previously deployed code.

`pnpm db:check` and `pnpm test` fail if `schema.ts` has a change with no
migration. `drizzle-kit migrate` and `push` are not used: a deployment applies
`migrations/*.sql` itself.

## What differs from Supabase

- **Text sorts by code point** (`C.UTF-8`): capitals before lowercase, and
  accented letters after `z` (`Ana < beto < zoe < Álvaro`). This affects course
  titles and student rosters. ICU collations exist on the backend
  (`und-x-icu` sorts `Álvaro < Ana < beto < zoe`) if a query needs them.
- **The app connects as `amplify_admin`**, which owns the tables, is not a
  superuser, and bypasses RLS. Access control stays in code.
- **Data API:** our migrations grant nothing. Checked on the local backend:
  `anon` and `authenticated` hold no privilege on any of the 21 tables, and RLS
  is on for all of them. Amplify's own default privileges do give
  `service_role` full access; it is reachable only with AWS-signed requests, so
  a leak of the app's AWS credentials would expose the data.
- No objects may be created in the `auth`, `storage` or `amplify` schemas.
