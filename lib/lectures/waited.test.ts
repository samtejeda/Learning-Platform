import { describe, expect, it } from "vitest";
import { waitedLabel } from "./waited";

const now = new Date("2026-12-18T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const H = 3_600_000;

describe("waitedLabel", () => {
  it("under an hour, including a clock a little ahead of the server", () => {
    expect(waitedLabel(ago(5 * 60_000), now)).toBe("Waiting less than an hour");
    expect(waitedLabel(ago(-30_000), now)).toBe("Waiting less than an hour");
  });
  it("hours, singular and plural", () => {
    expect(waitedLabel(ago(H), now)).toBe("Waiting 1 hour");
    expect(waitedLabel(ago(5 * H + 59 * 60_000), now)).toBe("Waiting 5 hours");
  });
  it("days, singular and plural", () => {
    expect(waitedLabel(ago(24 * H), now)).toBe("Waiting 1 day");
    expect(waitedLabel(ago(49 * H), now)).toBe("Waiting 2 days");
  });
  it("an invalid date reads as the shortest wait", () => {
    expect(waitedLabel(new Date("nope"), now)).toBe("Waiting less than an hour");
  });
});
