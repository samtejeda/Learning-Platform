import { describe, expect, it } from "vitest";
import { resultMessage } from "./result-message";

describe("resultMessage", () => {
  it("unlocked", () => {
    expect(resultMessage("Maria", { success: "Unlocked." })).toEqual({
      tone: "success",
      text: "Unlocked Maria. They can open the next lecture now.",
    });
  });
  it("already unlocked is a success, not an error", () => {
    expect(resultMessage("Maria", { success: "Already unlocked." })).toEqual({
      tone: "success",
      text: "Maria was already unlocked.",
    });
  });
  it("shows the rate-limit sentence in full, after the name", () => {
    const m = resultMessage("Maria", { error: "Too many attempts. Please try again in 20 minutes." });
    expect(m.tone).toBe("error");
    expect(m.text).toBe("Couldn\u2019t unlock Maria. Too many attempts. Please try again in 20 minutes.");
  });
  it("shows the not-found sentence", () => {
    expect(resultMessage("Maria", { error: "Lecture or student not found." }).text).toContain("not found");
  });
  it("never says 'comprehension'", () => {
    for (const r of [{ success: "Unlocked." }, { success: "Already unlocked." }, { error: "x" }, null]) {
      expect(resultMessage("A", r).text.toLowerCase()).not.toContain("comprehension");
    }
  });
});
