import { describe, expect, it } from "vitest";
import { lockMessage } from "./lock-messages";
import type { LectureLock } from "./lock-rules";

const titles: Record<string, string> = { a: "Intro", b: "Part two" };
const titleOf = (id: string) => titles[id] ?? null;
const lock = (reason: LectureLock["reason"], cause: LectureLock["cause"], afterLectureId = "a"): LectureLock => ({
  reason,
  cause,
  afterLectureId,
});

describe("lockMessage", () => {
  it("names the lecture in the way and links to it", () => {
    const m = lockMessage(lock("previous_not_completed", "previous_not_completed"), titleOf);
    expect(m.summary).toContain("\u201CIntro\u201D");
    expect(m.body).toContain("quick check question");
    expect(m.link).toEqual({ lectureId: "a", label: "Go to \u201CIntro\u201D" });
    expect(m.contactTeacher).toBe(false);
  });

  it("pending: answer the question", () => {
    const m = lockMessage(lock("previous_question_pending", "previous_question_pending"), titleOf);
    expect(m.summary).toBe("Answer the quick check question at the end of \u201CIntro\u201D to open this.");
    expect(m.contactTeacher).toBe(false);
  });

  it("blocked: contact the teacher, no in-app contact, no unlock promise", () => {
    const m = lockMessage(lock("previous_question_blocked", "previous_question_blocked"), titleOf);
    expect(m.contactTeacher).toBe(true);
    expect(m.body).toContain("both attempts");
    expect(m.body).toContain("contact your teacher");
    expect(m.body).toContain("can\u2019t send them a message");
    expect(m.summary).toContain("Contact your teacher");
  });

  it.each(["previous_not_completed", "previous_question_pending", "previous_question_blocked"] as const)(
    "a chain (%s) names the ROOT lecture and keeps the cause",
    (cause) => {
      const m = lockMessage(lock("previous_locked", cause, "b"), titleOf);
      expect(m.summary).toContain("\u201CPart two\u201D");
      expect(m.body).toContain("\u201CPart two\u201D");
      expect(m.link.lectureId).toBe("b");
      expect(m.contactTeacher).toBe(cause === "previous_question_blocked");
    },
  );

  it("never says 'comprehension' in anything a student reads", () => {
    for (const cause of ["previous_not_completed", "previous_question_pending", "previous_question_blocked"] as const) {
      for (const reason of [cause, "previous_locked"] as const) {
        const m = lockMessage(lock(reason, cause), titleOf);
        expect(`${m.summary} ${m.body} ${m.link.label}`.toLowerCase()).not.toContain("comprehension");
      }
    }
  });

  it("falls back to plain words when the title is unknown", () => {
    const m = lockMessage(lock("previous_question_pending", "previous_question_pending", "zzz"), titleOf);
    expect(m.link.label).toBe("Go to the earlier lecture");
    expect(m.summary).toContain("the earlier lecture");
  });
});
