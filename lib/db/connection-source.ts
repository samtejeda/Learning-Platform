// Which way lib/db reaches Postgres. Pure (no DB, AWS or Next imports) so the
// production rule is unit-tested directly.

export type ConnectionSource =
  | { kind: "database_url"; url: string }
  | { kind: "amplify_connector" };

/** Set to "1" to let a production-mode process use DATABASE_URL (CI build, local `pnpm start`). */
export const ALLOW_URL_IN_PRODUCTION = "DB_ALLOW_DATABASE_URL_IN_PRODUCTION";

/**
 * DATABASE_URL is for local development, tests and CI. A deployed Amplify app
 * has none and gets short-lived credentials from the connector. A stray
 * DATABASE_URL in a deployment would silently point the app at some other
 * database, so in production it is an error unless explicitly allowed.
 * `next build` runs with NODE_ENV=production, so builds are covered too.
 *
 * The error message must never include the URL: it carries the password.
 */
export function resolveConnectionSource(env: Record<string, string | undefined>): ConnectionSource {
  const url = env.DATABASE_URL;
  if (!url) return { kind: "amplify_connector" };
  if (env.NODE_ENV === "production" && env[ALLOW_URL_IN_PRODUCTION] !== "1") {
    throw new Error(
      `DATABASE_URL is set while NODE_ENV is "production". A deployed app must use the Amplify connector: ` +
        `remove DATABASE_URL, or set ${ALLOW_URL_IN_PRODUCTION}=1 if this is a local or CI production build.`,
    );
  }
  return { kind: "database_url", url };
}
