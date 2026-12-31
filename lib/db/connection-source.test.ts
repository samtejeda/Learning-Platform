import { describe, expect, it } from "vitest";
import { ALLOW_URL_IN_PRODUCTION, resolveConnectionSource } from "./connection-source";

const URL_ = "postgresql://someone:s3cret@db.example.test:5432/app";

describe("resolveConnectionSource", () => {
  it("uses the Amplify connector when there is no DATABASE_URL", () => {
    for (const NODE_ENV of ["production", "development", "test"]) {
      expect(resolveConnectionSource({ NODE_ENV })).toEqual({ kind: "amplify_connector" });
      expect(resolveConnectionSource({ NODE_ENV, DATABASE_URL: "" })).toEqual({ kind: "amplify_connector" });
    }
  });

  it("uses DATABASE_URL outside production", () => {
    for (const NODE_ENV of ["development", "test", undefined]) {
      expect(resolveConnectionSource({ NODE_ENV, DATABASE_URL: URL_ })).toEqual({ kind: "database_url", url: URL_ });
    }
  });

  it("refuses DATABASE_URL in production, without printing it", () => {
    let message = "";
    try {
      resolveConnectionSource({ NODE_ENV: "production", DATABASE_URL: URL_ });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain(ALLOW_URL_IN_PRODUCTION);
    expect(message).not.toContain("s3cret");
    expect(message).not.toContain("db.example.test");
  });

  it("accepts only the exact value 1 as permission", () => {
    for (const flag of ["0", "true", "yes", "", " 1"]) {
      expect(() =>
        resolveConnectionSource({ NODE_ENV: "production", DATABASE_URL: URL_, [ALLOW_URL_IN_PRODUCTION]: flag }),
      ).toThrow();
    }
    expect(
      resolveConnectionSource({ NODE_ENV: "production", DATABASE_URL: URL_, [ALLOW_URL_IN_PRODUCTION]: "1" }),
    ).toEqual({ kind: "database_url", url: URL_ });
  });
});
