import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { LOCAL_TEST_DATABASE_URL } from "./lib/db/local-guard.mjs";

// Integration tests run the real data layer and server actions against the
// local test database (`pnpm db:local:up`, see docs/DATABASE.md), with only the
// Next.js request plumbing and "who is signed in" stubbed. Run with:
//   pnpm test:integration
// DATABASE_URL is set here, never read from .env.local; TEST_DATABASE_URL may
// point at another local port. test/setup-integration.ts refuses anything else.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
      "server-only": fileURLToPath(new URL("./test/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["lib/**/*.integration.test.ts"],
    environment: "node",
    setupFiles: ["./test/setup-integration.ts"],
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? LOCAL_TEST_DATABASE_URL },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
