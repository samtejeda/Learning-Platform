// The one rule for anything that migrates, seeds or tests: only the throwaway
// database on this machine. Pure and import-free, so drizzle.config.ts, the
// Node scripts and the tests all share it. Plain .mjs so `node` can load it
// without the module-type warning a .ts file gets.

export const LOCAL_TEST_DATABASE = "learning_platform_test";

/** The container `pnpm db:local:up` creates. Bound to 127.0.0.1; holds fake data only. */
export const LOCAL_TEST_DATABASE_URL = `postgresql://postgres:local-only@127.0.0.1:54329/${LOCAL_TEST_DATABASE}`;

// A whole-string shape, not a parsed hostname: postgres.js reads hosts its own
// way (comma lists, percent-encoding, ?host= overrides, PGHOST when empty), so
// anything outside this exact form is refused.
const LOCAL_SHAPE = new RegExp(
  `^postgres(ql)?://[A-Za-z0-9_]+(:[A-Za-z0-9_-]+)?@(127\\.0\\.0\\.1|localhost):[0-9]{1,5}/${LOCAL_TEST_DATABASE}$`,
);

/**
 * Returns the URL if it is the local test database, otherwise throws (without printing it).
 * @param {string | undefined} url
 * @returns {string}
 */
export function assertLocalTestDatabaseUrl(url) {
  if (!url || !LOCAL_SHAPE.test(url)) {
    throw new Error(
      `Refusing to run: this command only works against the local test database ` +
        `(user[:password]@127.0.0.1 or localhost, an explicit port, database "${LOCAL_TEST_DATABASE}"). ` +
        `See docs/DATABASE.md.`,
    );
  }
  return url;
}
