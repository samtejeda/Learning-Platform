import { describe, expect, it } from "vitest";
import { isLockedBody, isLockedResponse } from "./locked";

describe("isLockedBody", () => {
  it("accepts the server's shape", () => {
    expect(isLockedBody({ error: { code: "locked" } })).toBe(true);
    expect(isLockedBody({ error: { code: "locked", message: "x" } })).toBe(true);
  });
  it("rejects anything else", () => {
    expect(isLockedBody(null)).toBe(false);
    expect(isLockedBody("locked")).toBe(false);
    expect(isLockedBody({})).toBe(false);
    expect(isLockedBody({ error: "locked" })).toBe(false);
    expect(isLockedBody({ error: { code: "forbidden" } })).toBe(false);
  });
});

describe("isLockedResponse", () => {
  const res = (status: number, body: unknown, bad = false) => ({
    status,
    json: async () => {
      if (bad) throw new Error("not json");
      return body;
    },
  });
  it("is true only for a 403 with the locked code", async () => {
    expect(await isLockedResponse(res(403, { error: { code: "locked" } }))).toBe(true);
    expect(await isLockedResponse(res(403, { error: { code: "bad_origin" } }))).toBe(false);
    expect(await isLockedResponse(res(404, { error: { code: "locked" } }))).toBe(false);
    expect(await isLockedResponse(res(403, null, true))).toBe(false);
  });
});
