import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  integer,
  real,
  pgEnum,
  uniqueIndex,
  index,
  jsonb,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// ─── Access model ─────────────────────────────────────────────────────────────
// Every table has Row Level Security enabled with NO policies (deny-all), and
// no grants to any role but the owner. All application data access goes through
// Drizzle server-side as the table owner, where role/ownership checks live in
// code (lib/auth/session.ts + lib/data/*). The database's HTTP Data API is
// therefore a wall, not a data path. Add a pgPolicy or a GRANT only if a
// client-side reader is introduced, and only for that table.
//
// This file is the source of truth for migrations/ (`pnpm db:generate`, see
// docs/DATABASE.md). drizzle/ is frozen: it is what production on `main` still
// runs, and the cutover PR removes it.

// ─── Enums ────────────────────────────────────────────────────────────────────

export const userRoleEnum = pgEnum("user_role", [
  "student",
  "professor",
  "admin",
]);

export const questionTypeEnum = pgEnum("question_type", [
  "multiple_choice",
  "true_false",
  "fill_in_the_blank",
  "short_essay",
]);

// Content languages for bilingual (Spanish/English) academy content.
export const contentLanguageEnum = pgEnum("content_language", ["es", "en"]);

export const materialKindEnum = pgEnum("material_kind", ["file", "link"]);

// Where a lecture's video comes from (decided per lecture, Sam 2026-11-06):
// a file in private Storage, or an embedded YouTube video.
export const videoSourceEnum = pgEnum("video_source", ["upload", "youtube"]);

// ─── Users ────────────────────────────────────────────────────────────────────
// Our own profile table; every foreign key in the schema points at `id`.
//
// TODO(auth swap): Supabase kept this table in step with its auth.users table
// through triggers (drizzle/0003). Amplify forbids triggers on its auth schema,
// so the app must do each job itself:
//   - handle_new_auth_user  → insert the row on first sign-in, ONLY once the
//     email is VERIFIED; link an existing unlinked row by that verified email.
//   - sync_auth_user_contact → copy a changed email here only after the new
//     address is verified.
//   - sync_user_role_claim  → there is no role claim any more; read `role`
//     from this table (proxy.ts can only check that a session exists).
// Verified matters because inserting or changing `email` here fires the
// invitation trigger (migrations/*_invitations_and_seed.sql), which enrolls
// whoever holds that address into the courses it was invited to.

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey(),
    // The sign-in account this row belongs to (Amplify's auth user id, which is
    // text, not a uuid). Null until linked; nothing sets or reads it yet.
    authUserId: text("auth_user_id").unique(),
    email: text("email").unique(),
    phone: text("phone").unique(),
    role: userRoleEnum("role").notNull().default("student"),
    fullName: text("full_name"),
    // Account status (drizzle/0013). NOTHING ENFORCES THIS YET: a suspended
    // account can still sign in and use everything. The column only records
    // the decision; enforcement (sign-in, session checks, stream/progress
    // routes) is a separate, later backend task. Do not build a screen that
    // shows "suspended" as if it blocked the account until that exists. No
    // free-text reason is stored on purpose (it could describe a minor).
    // Not selected by any current query and must stay out of student/professor
    // DTOs; read it only from admin-only data functions.
    status: text("status").notNull().default("active"),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }),
    // Who last changed `status`; SET NULL so the record outlives that account.
    statusChangedBy: uuid("status_changed_by").references((): AnyPgColumn => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("users_status_check", sql`${t.status} in ('active', 'suspended')`),
    // A recorded actor always has a time (SET NULL on the actor never breaks it).
    check(
      "users_status_changed_check",
      sql`${t.statusChangedBy} is null or ${t.statusChangedAt} is not null`
    ),
    // For the admin "suspended accounts" list; active users (nearly all) are not indexed.
    index("users_status_not_active_idx").on(t.status).where(sql`${t.status} <> 'active'`),
  ]
).enableRLS();

// ─── Courses ──────────────────────────────────────────────────────────────────

export const courses = pgTable("courses", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  description: text("description"),
  professorId: uuid("professor_id")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  // Syllabus is a 1:1 singleton per course (one PDF, no publish step — it's
  // visible as soon as it's uploaded). Path is deterministic
  // (courses/{id}/syllabus.pdf, see lib/storage/paths.ts) and re-uploads
  // overwrite it in place, so this column is really just presence + when.
  syllabusStoragePath: text("syllabus_storage_path"),
  syllabusUploadedAt: timestamp("syllabus_uploaded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}).enableRLS();

// ─── Enrollments ──────────────────────────────────────────────────────────────

export const enrollments = pgTable(
  "enrollments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("enrollments_student_course_idx").on(t.studentId, t.courseId)]
).enableRLS();

// ─── Course invitations ───────────────────────────────────────────────────────
// A professor enrolls students by email. If an account with that email
// already exists the enrollment is created immediately (app code, in the
// same transaction) and the invitation is marked accepted. Otherwise the
// row waits here and the `on_public_user_email_set` trigger
// (migrations/*_invitations_and_seed.sql) turns it into an enrollment the
// moment a users row with that email appears, so only verified emails may
// ever be written to users. Emails are stored lowercased.

export const courseInvitations = pgTable(
  "course_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("course_invitations_course_email_idx").on(t.courseId, t.email),
    index("course_invitations_email_idx").on(t.email),
  ]
).enableRLS();

// ─── Lectures ─────────────────────────────────────────────────────────────────
// Lifecycle: row is created with a server-generated storage path before the
// browser uploads (pending upload) → `videoUploadedAt` is set only after the
// server confirms the object exists (draft) → `publishedAt` set by the
// professor (visible to students). Students never see unpublished rows.

export const lectures = pgTable(
  "lectures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    videoSource: videoSourceEnum("video_source").notNull().default("upload"),
    // Supabase Storage path in the private `lectures` bucket — served via a
    // short-lived signed URL at request time, never a public URL. Null for
    // YouTube lectures (see lectures_video_source_check).
    videoStoragePath: text("video_storage_path"),
    // The 11-character YouTube video id ONLY, never a URL (lib/video/youtube.ts
    // parses what the professor pastes). Null for uploaded lectures.
    youtubeVideoId: text("youtube_video_id"),
    // Set at finalize from the professor's browser (video metadata). Used as
    // the denominator for completion; students can't influence it.
    durationSeconds: real("duration_seconds"),
    // "The video is ready". Set at finalize for uploads; for YouTube lectures it
    // is set at creation (there is nothing to upload), so status and the publish
    // gate work unchanged. The CHECK guarantees a YouTube row has it set.
    videoUploadedAt: timestamp("video_uploaded_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    order: integer("order").notNull().default(0),
    // Percentage (0–100) of video that must be watched to mark complete.
    // Default is 95 per spec.
    completionThreshold: real("completion_threshold").notNull().default(95),
    // DEPRECATED (superseded 2026-11-09 by comprehension_enabled +
    // lecture_comprehension_questions below). Single-language, never read or
    // written by the app, and empty in every deployment. Dropped in a later
    // migration so this deploy stays backward-compatible with the previous one.
    comprehensionQuestion: text("comprehension_question"),
    comprehensionOptions: jsonb("comprehension_options"),
    comprehensionAnswer: text("comprehension_answer"),
    // Optional end-of-lecture comprehension question, per lecture (Sam,
    // 2026-11-06). The professor's on/off toggle only flips this flag: turning
    // it off keeps the written questions. While true the questions must be
    // complete in both languages (lib/lectures/comprehension.ts).
    comprehensionEnabled: boolean("comprehension_enabled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("lectures_course_order_idx").on(t.courseId, t.order),
    // Exactly the right fields for each source. A YouTube row must already have
    // its trusted duration (professor-supplied) and "video ready" timestamp.
    // The explicit IS NOT NULL terms matter: `NULL ~ re` and `NULL >= 1` are
    // NULL, and a CHECK passes on NULL.
    check(
      "lectures_video_source_check",
      sql`(
        ${t.videoSource} = 'upload'
        AND ${t.youtubeVideoId} IS NULL
        AND ${t.videoStoragePath} IS NOT NULL
      ) OR (
        ${t.videoSource} = 'youtube'
        AND ${t.youtubeVideoId} IS NOT NULL
        AND ${t.youtubeVideoId} ~ '^[A-Za-z0-9_-]{11}$'
        AND ${t.videoStoragePath} IS NULL
        AND ${t.durationSeconds} IS NOT NULL
        AND ${t.durationSeconds} >= 1
        AND ${t.videoUploadedAt} IS NOT NULL
      )`,
    ),
  ],
).enableRLS();

// ─── Lecture comprehension questions ──────────────────────────────────────────
// Up to two multiple-choice questions per lecture: slot 1 is required once the
// question is enabled, slot 2 is optional (asked on the second attempt).
// Bilingual like exams; drafts may be incomplete. `correct_option` is the key BY
// POSITION and is PROFESSOR-ONLY: only lib/data/lecture-comprehension.ts reads
// it (for the owner DTO), and it compares answers inside SQL so it never
// reaches a student DTO or an API response. Wording is professor-authored;
// agents never write or translate it.

export const lectureComprehensionQuestions = pgTable(
  "lecture_comprehension_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lectureId: uuid("lecture_id")
      .notNull()
      .references(() => lectures.id, { onDelete: "cascade" }),
    slot: integer("slot").notNull(),
    promptEs: text("prompt_es"),
    promptEn: text("prompt_en"),
    optionsEs: jsonb("options_es"), // string[]
    optionsEn: jsonb("options_en"), // string[]
    correctOption: integer("correct_option"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("lecture_comprehension_questions_lecture_slot_idx").on(t.lectureId, t.slot),
    check("lecture_comprehension_questions_slot_range", sql`${t.slot} between 1 and 2`),
    check(
      "lecture_comprehension_questions_correct_option_range",
      sql`${t.correctOption} is null or ${t.correctOption} between 0 and 5`,
    ),
  ]
).enableRLS();

// ─── Lecture comprehension attempts ───────────────────────────────────────────
// Student activity data (some students may be minors), so deliberately minimal
// (Sam approved this set, 2026-11-09): who, which lecture, which attempt, which
// question slot, right/wrong, when. NOT the option the student chose and no
// free text. At most two attempts per student per lecture, enforced by the
// unique index (a double submit cannot create a third). Cascades with the
// student and the lecture.

export const lectureComprehensionAttempts = pgTable(
  "lecture_comprehension_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lectureId: uuid("lecture_id")
      .notNull()
      .references(() => lectures.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    questionSlot: integer("question_slot").notNull(),
    correct: boolean("correct").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("lecture_comprehension_attempts_student_lecture_attempt_idx").on(
      t.studentId,
      t.lectureId,
      t.attemptNumber,
    ),
    index("lecture_comprehension_attempts_lecture_idx").on(t.lectureId),
    check("lecture_comprehension_attempts_attempt_range", sql`${t.attemptNumber} between 1 and 2`),
    check("lecture_comprehension_attempts_slot_range", sql`${t.questionSlot} between 1 and 2`),
  ]
).enableRLS();

// ─── Lecture comprehension unlocks ────────────────────────────────────────────
// A professor's decision to let one student past a lecture's comprehension
// question (e.g. after two wrong attempts). Counts as "cleared" for locking the
// next lecture and NEVER alters attempt history. Idempotent per student+lecture.
// `unlocked_by` is SET NULL so the record outlives a deleted professor account.
export const lectureComprehensionUnlocks = pgTable(
  "lecture_comprehension_unlocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lectureId: uuid("lecture_id")
      .notNull()
      .references(() => lectures.id, { onDelete: "cascade" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    unlockedBy: uuid("unlocked_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("lecture_comprehension_unlocks_lecture_student_idx").on(t.lectureId, t.studentId),
    index("lecture_comprehension_unlocks_student_idx").on(t.studentId),
  ]
).enableRLS();

// ─── Course Materials ─────────────────────────────────────────────────────────
// General course-level resources, not tied to a specific lecture: an
// uploaded file (PDF/doc/image/video) or an external link. Mirrors the
// lecture upload lifecycle (pending upload → uploaded → published) with a
// draft/publish step, per Sam's decision — asymmetric with the syllabus on
// purpose. Link-kind rows skip the upload step: uploadedAt is set at
// creation, but they still start unpublished.

export const courseMaterials = pgTable(
  "course_materials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    kind: materialKindEnum("kind").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    // Supabase Storage path in the private `course-files` bucket. Set for
    // kind='file' once uploaded; null for kind='link'.
    storagePath: text("storage_path"),
    // Recorded at finalize (file kind); drives the type icon client-side.
    mimeType: text("mime_type"),
    // External URL for kind='link'; http(s) only, validated, never fetched
    // server-side (no SSRF surface — rendered as a plain outbound <a>).
    url: text("url"),
    order: integer("order").notNull().default(0),
    // file kind: set at finalize, after the server confirms the object
    // exists. link kind: set at creation. Publish is gated on this being
    // set, same rule as lectures.videoUploadedAt.
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("course_materials_course_order_idx").on(t.courseId, t.order)]
).enableRLS();

// ─── Lecture Progress ─────────────────────────────────────────────────────────

export const lectureProgress = pgTable(
  "lecture_progress",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lectureId: uuid("lecture_id")
      .notNull()
      .references(() => lectures.id, { onDelete: "cascade" }),
    // Union of genuinely-watched ranges, as merged [start, end] pairs in
    // seconds. Maintained by lib/progress/policy.ts; the client only ever
    // submits short segments, which the server merges and bounds by
    // wall-clock time so watched time can't be fabricated.
    watchedIntervals: jsonb("watched_intervals").notNull().default([]),
    // Total coverage of watchedIntervals (denormalised for listing).
    watchedSeconds: real("watched_seconds").notNull().default(0),
    // Where to resume playback.
    lastPositionSeconds: real("last_position_seconds").notNull().default(0),
    // Server-validated: only true when watched_seconds/duration >= completionThreshold
    completed: boolean("completed").notNull().default(false),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    lastUpdated: timestamp("last_updated", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("lecture_progress_student_lecture_idx").on(
      t.studentId,
      t.lectureId
    ),
  ]
).enableRLS();

// ─── Exams ────────────────────────────────────────────────────────────────────
// Bilingual from day one (Sam, 2026-09-24): every professor-authored string
// exists as an `_es` and an `_en` column. Drafts may be incomplete; publish
// requires both (lib/exams/publish-rules.ts, re-checked inside the publish
// transaction). Multiple choice and true/false are AUTO-SCORED, derived at
// read time from the stored position vs the current key (lib/exams/scoring.ts,
// nothing score-related is stored); fill in the blank and essay are graded
// by hand, points per question. Keys reach a student only under the per-exam
// reveal rule. Structure edits are restricted once attempts exist
// (see lib/exams/edit-rules.ts).

export const exams = pgTable(
  "exams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    titleEs: text("title_es"),
    titleEn: text("title_en"),
    descriptionEs: text("description_es"),
    descriptionEn: text("description_en"),
    // Per-student attempt cap (default 2). Extra attempts for one student are
    // a later pass (an additive grant table); nothing here blocks it.
    maxAttempts: integer("max_attempts").notNull().default(2),
    // Server-enforced time limit per attempt, counted from startedAt.
    durationMinutes: integer("duration_minutes").notNull().default(20),
    // Show a student the correct option of auto-scored questions on their
    // submitted reviews once all their attempts are used up. Default off.
    revealKeysAfterAttempts: boolean("reveal_keys_after_attempts").notNull().default(false),
    // null = draft; set by professor to publish
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("exams_course_idx").on(t.courseId),
    check("exams_max_attempts_range", sql`${t.maxAttempts} between 1 and 10`),
    check("exams_duration_range", sql`${t.durationMinutes} between 1 and 480`),
  ]
).enableRLS();

// ─── Exam Questions ───────────────────────────────────────────────────────────

export const examQuestions = pgTable(
  "exam_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    examId: uuid("exam_id")
      .notNull()
      .references(() => exams.id, { onDelete: "cascade" }),
    // Fixed at creation; never changes afterwards.
    type: questionTypeEnum("type").notNull(),
    promptEs: text("prompt_es"),
    promptEn: text("prompt_en"),
    // multiple_choice only: string[] per language, same length in both
    // (enforced at publish). Null for every other type.
    optionsEs: jsonb("options_es"),
    optionsEn: jsonb("options_en"),
    // Answer key BY POSITION, so correctness never depends on the language
    // shown. multiple_choice: index into the options. true_false: 0 = true,
    // 1 = false. Null for fill_in_the_blank / short_essay. Professor-only.
    correctOption: integer("correct_option"),
    // Optional grading guide for fill_in_the_blank / short_essay. Professor-only,
    // never selected by any student-facing query.
    referenceAnswerEs: text("reference_answer_es"),
    referenceAnswerEn: text("reference_answer_en"),
    // Weight of the question in the attempt's points (default 1).
    points: integer("points").notNull().default(1),
    order: integer("order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("exam_questions_exam_order_idx").on(t.examId, t.order),
    check("exam_questions_correct_option_nonneg", sql`${t.correctOption} is null or ${t.correctOption} >= 0`),
    check("exam_questions_points_range", sql`${t.points} between 1 and 100`),
  ]
).enableRLS();

// ─── Exam Submissions (one row per attempt) ───────────────────────────────────
// startAttempt creates the row (startedAt, language fixed for the attempt);
// submittedAt stays null while in progress. An attempt past its deadline is
// closed lazily on the next read/submit with submittedAt = the deadline —
// there is no cron. The grade of record for a student is the HIGHEST graded
// attempt (computed in queries, not stored).

export const examSubmissions = pgTable(
  "exam_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    examId: uuid("exam_id")
      .notNull()
      .references(() => exams.id, { onDelete: "cascade" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    // Language the student read and answered this attempt in.
    language: contentLanguageEnum("language").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    // LEGACY overall grade (0–100) from the earlier one-grade model; read for
    // old attempts, never written by the points model. feedback and
    // gradedBy/gradedAt are still used.
    grade: real("grade"),
    feedback: text("feedback"),
    gradedAt: timestamp("graded_at", { withTimezone: true }),
    gradedBy: uuid("graded_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    uniqueIndex("exam_submissions_student_exam_attempt_idx").on(
      t.studentId,
      t.examId,
      t.attemptNumber
    ),
    index("exam_submissions_exam_idx").on(t.examId),
    check("exam_submissions_grade_range", sql`${t.grade} is null or ${t.grade} between 0 and 100`),
  ]
).enableRLS();

// ─── Exam Answers ─────────────────────────────────────────────────────────────
// multiple_choice / true_false store the chosen position in selectedOption;
// fill_in_the_blank / short_essay store plain text in answerText. Exactly one.

export const examAnswers = pgTable(
  "exam_answers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => examSubmissions.id, { onDelete: "cascade" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => examQuestions.id, { onDelete: "cascade" }),
    answerText: text("answer_text"),
    selectedOption: integer("selected_option"),
    // fill_in_the_blank with blanks in the prompt: string[] indexed by blank
    // (lib/exams/blanks.ts). Zero-blank (legacy) fill questions use answerText.
    blankAnswers: jsonb("blank_answers"),
    // Manual questions only: points the professor awarded (0..the question's
    // weight, half-point steps). Null until graded. Auto-scored questions
    // never store points.
    pointsAwarded: real("points_awarded"),
    // Optional professor comment on this one answer.
    feedback: text("feedback"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("exam_answers_submission_question_idx").on(t.submissionId, t.questionId),
    index("exam_answers_question_idx").on(t.questionId),
    check(
      "exam_answers_one_value",
      sql`(${t.answerText} is not null)::int + (${t.selectedOption} is not null)::int + (${t.blankAnswers} is not null)::int = 1`
    ),
    check("exam_answers_points_nonneg", sql`${t.pointsAwarded} is null or ${t.pointsAwarded} >= 0`),
    check("exam_answers_option_nonneg", sql`${t.selectedOption} is null or ${t.selectedOption} >= 0`),
  ]
).enableRLS();

// ─── Assignments ──────────────────────────────────────────────────────────────

export const assignments = pgTable("assignments", {
  id: uuid("id").primaryKey().defaultRandom(),
  courseId: uuid("course_id")
    .notNull()
    .references(() => courses.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description"),
  dueDate: timestamp("due_date", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}).enableRLS();

// ─── Assignment Submissions ───────────────────────────────────────────────────

export const assignmentSubmissions = pgTable(
  "assignment_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => assignments.id, { onDelete: "cascade" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Supabase Storage path for the uploaded file
    fileStoragePath: text("file_storage_path"),
    grade: real("grade"),
    feedback: text("feedback"),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    gradedAt: timestamp("graded_at", { withTimezone: true }),
    gradedBy: uuid("graded_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    uniqueIndex("assignment_submissions_student_assignment_idx").on(
      t.studentId,
      t.assignmentId
    ),
  ]
).enableRLS();

// ─── Forum Posts ──────────────────────────────────────────────────────────────

export const forumPosts = pgTable(
  "forum_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // A post is always tied to a course; optionally tied to a specific lecture
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    lectureId: uuid("lecture_id").references(() => lectures.id, {
      onDelete: "set null",
    }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("forum_posts_course_idx").on(t.courseId)]
).enableRLS();

// ─── Forum Replies ────────────────────────────────────────────────────────────

export const forumReplies = pgTable(
  "forum_replies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id")
      .notNull()
      .references(() => forumPosts.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("forum_replies_post_idx").on(t.postId)]
).enableRLS();

// ─── Rate limit buckets ───────────────────────────────────────────────────────
// Fixed-window counters for lib/rate-limit. Key is "<scope>:<subject>"
// (e.g. "login:ip:203.0.113.9" or "otp_send:id:+15551234567"). Rows are
// upserted atomically and swept opportunistically; nothing else reads them.

export const rateLimitBuckets = pgTable("rate_limit_buckets", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  windowStart: timestamp("window_start", { withTimezone: true })
    .notNull()
    .defaultNow(),
}).enableRLS();

// ─── Admin audit log ──────────────────────────────────────────────────────────
// What an admin did to an account (role or status change). READABLE BY ADMINS
// ONLY, never by professors or students (Sam, 2026-12-18); nothing enforces
// that yet because no read path exists. APPEND-ONLY BY CONVENTION: the data
// layer must expose insert and select only, never update or delete. A database
// trigger cannot block updates because the foreign keys' own SET NULL is an
// UPDATE. Retention is undecided (privacy policy / lawyer review): no purge job.
//
// IDs and short codes ONLY (students may be minors): no emails, names, free
// text or JSON. `from_value`/`to_value` are lowercase codes such as a role or
// status ('student', 'active'); the CHECK rejects anything else. Both user
// columns are SET NULL, so after an account is deleted its rows keep the
// action and time but no longer say who it was. To add an action, replace the
// CHECK in a new migration.
export const adminAuditLog = pgTable(
  "admin_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    targetUserId: uuid("target_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    fromValue: text("from_value"),
    toValue: text("to_value"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "admin_audit_log_action_check",
      sql`${t.action} in ('role_changed', 'account_suspended', 'account_reactivated')`
    ),
    check(
      "admin_audit_log_from_value_check",
      sql`${t.fromValue} is null or ${t.fromValue} ~ '^[a-z0-9_]{1,32}$'`
    ),
    check(
      "admin_audit_log_to_value_check",
      sql`${t.toValue} is null or ${t.toValue} ~ '^[a-z0-9_]{1,32}$'`
    ),
    // Latest first (id breaks ties for stable paging).
    index("admin_audit_log_created_idx").on(t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst()),
    // History of one account.
    index("admin_audit_log_target_idx").on(t.targetUserId, t.createdAt.desc().nullsFirst()),
    // What one admin did; also keeps the SET NULL on user delete off a full scan.
    index("admin_audit_log_actor_idx").on(t.actorId, t.createdAt.desc().nullsFirst()),
  ]
).enableRLS();

// ─── Organization settings ────────────────────────────────────────────────────
// Exactly one row: `id` is a boolean primary key that must be true, so a second
// row cannot exist. The migration seeds it; the data layer must UPDATE it and
// never delete it (the database allows at most one row, it does not force
// one). `updated_at` is not bumped automatically; the writer sets it.
// `stripe_enabled` is only a switch: nothing reads it yet (Stripe is not
// built). More switches are added as columns by later migrations.
export const organizationSettings = pgTable(
  "organization_settings",
  {
    id: boolean("id").primaryKey().default(true),
    organizationName: text("organization_name").notNull(),
    stripeEnabled: boolean("stripe_enabled").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    check("organization_settings_singleton", sql`${t.id}`),
    check(
      "organization_settings_name_check",
      sql`char_length(btrim(${t.organizationName})) between 1 and 100`
    ),
  ]
).enableRLS();

// ─── Relations ────────────────────────────────────────────────────────────────

export const usersRelations = relations(users, ({ many }) => ({
  taughtCourses: many(courses),
  enrollments: many(enrollments),
  lectureProgress: many(lectureProgress),
  examSubmissions: many(examSubmissions),
  assignmentSubmissions: many(assignmentSubmissions),
  forumPosts: many(forumPosts),
  forumReplies: many(forumReplies),
}));

export const coursesRelations = relations(courses, ({ one, many }) => ({
  professor: one(users, { fields: [courses.professorId], references: [users.id] }),
  enrollments: many(enrollments),
  invitations: many(courseInvitations),
  lectures: many(lectures),
  materials: many(courseMaterials),
  exams: many(exams),
  assignments: many(assignments),
  forumPosts: many(forumPosts),
}));

export const enrollmentsRelations = relations(enrollments, ({ one }) => ({
  student: one(users, { fields: [enrollments.studentId], references: [users.id] }),
  course: one(courses, { fields: [enrollments.courseId], references: [courses.id] }),
}));

export const courseInvitationsRelations = relations(courseInvitations, ({ one }) => ({
  course: one(courses, { fields: [courseInvitations.courseId], references: [courses.id] }),
  inviter: one(users, { fields: [courseInvitations.invitedBy], references: [users.id] }),
}));

export const lecturesRelations = relations(lectures, ({ one, many }) => ({
  course: one(courses, { fields: [lectures.courseId], references: [courses.id] }),
  progress: many(lectureProgress),
  forumPosts: many(forumPosts),
}));

export const courseMaterialsRelations = relations(courseMaterials, ({ one }) => ({
  course: one(courses, { fields: [courseMaterials.courseId], references: [courses.id] }),
}));

export const lectureProgressRelations = relations(lectureProgress, ({ one }) => ({
  student: one(users, { fields: [lectureProgress.studentId], references: [users.id] }),
  lecture: one(lectures, { fields: [lectureProgress.lectureId], references: [lectures.id] }),
}));

export const examsRelations = relations(exams, ({ one, many }) => ({
  course: one(courses, { fields: [exams.courseId], references: [courses.id] }),
  questions: many(examQuestions),
  submissions: many(examSubmissions),
}));

export const examQuestionsRelations = relations(examQuestions, ({ one, many }) => ({
  exam: one(exams, { fields: [examQuestions.examId], references: [exams.id] }),
  answers: many(examAnswers),
}));

export const examSubmissionsRelations = relations(examSubmissions, ({ one, many }) => ({
  exam: one(exams, { fields: [examSubmissions.examId], references: [exams.id] }),
  student: one(users, { fields: [examSubmissions.studentId], references: [users.id] }),
  answers: many(examAnswers),
}));

export const examAnswersRelations = relations(examAnswers, ({ one }) => ({
  submission: one(examSubmissions, { fields: [examAnswers.submissionId], references: [examSubmissions.id] }),
  question: one(examQuestions, { fields: [examAnswers.questionId], references: [examQuestions.id] }),
}));

export const assignmentsRelations = relations(assignments, ({ one, many }) => ({
  course: one(courses, { fields: [assignments.courseId], references: [courses.id] }),
  submissions: many(assignmentSubmissions),
}));

export const assignmentSubmissionsRelations = relations(assignmentSubmissions, ({ one }) => ({
  assignment: one(assignments, { fields: [assignmentSubmissions.assignmentId], references: [assignments.id] }),
  student: one(users, { fields: [assignmentSubmissions.studentId], references: [users.id] }),
}));

export const forumPostsRelations = relations(forumPosts, ({ one, many }) => ({
  course: one(courses, { fields: [forumPosts.courseId], references: [courses.id] }),
  lecture: one(lectures, { fields: [forumPosts.lectureId], references: [lectures.id] }),
  author: one(users, { fields: [forumPosts.authorId], references: [users.id] }),
  replies: many(forumReplies),
}));

export const forumRepliesRelations = relations(forumReplies, ({ one }) => ({
  post: one(forumPosts, { fields: [forumReplies.postId], references: [forumPosts.id] }),
  author: one(users, { fields: [forumReplies.authorId], references: [users.id] }),
}));
