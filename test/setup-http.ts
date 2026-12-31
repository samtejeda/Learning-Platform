if (process.env.INTEGRATION_TESTS !== "1") {
  throw new Error(
    "HTTP tests seed accounts in the database from .env.local. Run `pnpm test:http` (sets INTEGRATION_TESTS=1).",
  );
}

// Blocked on the auth swap: these sign in through the auth server with a
// password, and the seeded test accounts no longer have one. They must not be
// pointed back at the live Supabase project to make them run. The auth task
// removes this and rewrites test/http/session.ts.
throw new Error("HTTP tests are blocked until the auth swap (see PROGRESS.md, \"Amplify migration\").");
