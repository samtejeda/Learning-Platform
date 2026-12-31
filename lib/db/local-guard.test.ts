import { describe, expect, it } from "vitest";
import { assertLocalTestDatabaseUrl, LOCAL_TEST_DATABASE_URL } from "./local-guard.mjs";

const DB = "learning_platform_test";

describe("assertLocalTestDatabaseUrl", () => {
  it("accepts the local test database", () => {
    for (const ok of [
      LOCAL_TEST_DATABASE_URL,
      `postgres://postgres@localhost:5432/${DB}`,
      `postgresql://u:p@127.0.0.1:6000/${DB}`,
    ]) {
      expect(assertLocalTestDatabaseUrl(ok)).toBe(ok);
    }
  });

  it("refuses anything that could reach another database", () => {
    for (const bad of [
      undefined,
      "",
      `postgresql://u:p@aws-0-us-east-1.pooler.supabase.com:6543/postgres`,
      `postgresql://u:p@db.example.test:5432/${DB}`,
      // A local server, but not the throwaway database (e.g. a tunnel or a restored dump).
      "postgresql://u:p@127.0.0.1:5432/postgres",
      `postgresql://u:p@127.0.0.1:5432/${DB}_copy`,
      // postgres.js would take the host from somewhere else.
      `postgresql://u:p@127.0.0.1:5432/${DB}?host=db.example.test`,
      `postgresql://u:p@127.0.0.1:5432,db.example.test:5432/${DB}`,
      `postgresql://u:p@127.0.0.1%2Cdb.example.test:5432/${DB}`,
      `postgresql://u:p@localhost@db.example.test:5432/${DB}`,
      `postgresql://u:p@localhost.example.test:5432/${DB}`,
      `postgresql://u:p@:5432/${DB}`,
      `postgresql:///${DB}`,
      // No explicit port: PGPORT would decide.
      `postgresql://u:p@127.0.0.1/${DB}`,
    ]) {
      expect(() => assertLocalTestDatabaseUrl(bad), String(bad)).toThrow(/Refusing to run/);
    }
  });

  it("never puts the URL in the error", () => {
    expect(() => assertLocalTestDatabaseUrl("postgresql://u:s3cret@db.example.test:5432/app")).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("s3cret") }),
    );
  });
});
