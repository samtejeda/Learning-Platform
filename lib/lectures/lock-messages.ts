import type { LectureLock } from "./lock-rules";

// What a student reads when a lecture is locked. Pure, so the course list, the
// locked lecture screen and the tests all share ONE set of sentences. "Quick
// check" is the user-facing name of the end-of-lecture question everywhere.
// The wording is the app's, never the professor's question, and it never says
// anything about the question itself or its answer.

export type LockMessage = {
  /** One line for a row in the course list. */
  summary: string;
  /** The sentence(s) on the locked lecture screen. */
  body: string;
  /** The student must reach their teacher outside the app (no in-app contact). */
  contactTeacher: boolean;
  /** The lecture to go to, with its button/link text; null if there is nothing useful to link. */
  link: { lectureId: string; label: string };
};

const FALLBACK_TITLE = "the earlier lecture";

/** `titleOf` returns a published lecture's title, or null when unknown. */
export function lockMessage(lock: LectureLock, titleOf: (lectureId: string) => string | null): LockMessage {
  const title = titleOf(lock.afterLectureId);
  const quoted = title ? `\u201C${title}\u201D` : FALLBACK_TITLE;
  const link = {
    lectureId: lock.afterLectureId,
    label: title ? `Go to \u201C${title}\u201D` : "Go to the earlier lecture",
  };
  const chained = lock.reason === "previous_locked";

  switch (lock.cause) {
    case "previous_not_completed":
      return {
        summary: chained
          ? `Opens after ${quoted}: finish it and answer its quick check question.`
          : `Finish ${quoted} and answer its quick check question to open this.`,
        body: chained
          ? `Lectures open in order. Finish ${quoted} and answer its quick check question first.`
          : `Finish watching ${quoted} and answer its quick check question. This lecture opens right after.`,
        contactTeacher: false,
        link,
      };
    case "previous_question_pending":
      return {
        summary: chained
          ? `Opens after you answer the quick check question in ${quoted}.`
          : `Answer the quick check question at the end of ${quoted} to open this.`,
        body: chained
          ? `Lectures open in order. Answer the quick check question at the end of ${quoted} first.`
          : `Answer the quick check question at the end of ${quoted}. This lecture opens right after.`,
        contactTeacher: false,
        link,
      };
    case "previous_question_blocked":
      return {
        summary: chained
          ? `Waiting on ${quoted}. Contact your teacher to open it.`
          : `You used both attempts on ${quoted}. Contact your teacher to open this.`,
        body: chained
          ? `Lectures open in order, and ${quoted} is waiting on your teacher. You used both attempts on its quick check question. Please contact your teacher, who can open it for you. This app can\u2019t send them a message.`
          : `You used both attempts on the quick check question in ${quoted}. Please contact your teacher, who can open this lecture for you. This app can\u2019t send them a message.`,
        contactTeacher: true,
        link,
      };
  }
}
