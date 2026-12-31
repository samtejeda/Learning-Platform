# Learning Platform — Project Context

## What this is
A mobile-first web learning platform similar to Blackboard. Students watch video lectures, complete exams and assignments, and participate in forums. Professors create content and grade work. Admins manage the platform.

## Current deployment context
The first real deployment of this platform is for a **Bible academy**. That's a client/tenant decision, not an architectural one: naming, schema, routes, and branding stay generic (`courses`, `lectures`, `professor`, not devotional-specific terms) so the same codebase can be reused as a template for other institutions later. Devotional/theological content is just course content from the platform's point of view.

Two things this context does change, regardless of branding:
- **Minors.** Some students at a church academy may be minors. Err conservative on data collection, default visibility, and access control anywhere student PII or activity data is involved. Treat this as a "stop and ask Sam" trigger, not a judgment call to make solo — see `ORCHESTRATION.md`.
- **Doctrinal content.** Any wording with a theological/doctrinal dimension (e.g. comprehension-question answer keys, forum moderation policy) is a "stop and ask Sam" trigger, not something to author or resolve unilaterally.

## Build orchestration
This project is being built with a multi-agent, minimal-check-in workflow. See:
- `ORCHESTRATION.md` — the working method, priority order, model handoff, and the 6 named build agents
- `PROGRESS.md` — current source of truth for what's done / in progress / next / open questions (read this before resuming work in a new session). Its "Pre-launch checklist" section is the single place for anything gated on a later condition (a paid-plan upgrade, a domain, real launch traffic) — add new items there, not to a dated phase-log entry.
- `audit-prompts/` — 13 pass/fail audit checklists (definition-of-done, not build instructions) each build agent re-reads from disk and scores its own work against regularly, not just once
- `.claude/agents/` — the 6 build agent definitions, plus `supervising-agent.md`: the non-building supervisor role (PR triage, conflict resolution, "what needs Sam" reporting, external-service setup, PROGRESS.md upkeep). To start or resume that role in any session: "Follow the instructions for the supervising agent in `.claude/agents/supervising-agent.md`."
- `design/PALETTES.md` — the site-wide color palette system (`COLOR_PALETTE`, default `blue`). `DESIGN.md`'s colors are terracotta only; color source of truth is `app/palettes.css` + `app/globals.css` `@theme`. Read it before touching color tokens.
- `API.md` — inventory of every route handler and server action, plus the conventions they follow (update in the same commit as any new endpoint)

## Tech Stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | Next.js 16 (App Router) + TypeScript | Fullstack — frontend + API routes in one repo. Next 16 renamed `middleware.ts` to `proxy.ts`; see Project Structure below. |
| Database | Supabase (Postgres) | Also handles Auth and Storage |
| ORM | Drizzle ORM | Type-safe, pairs well with Supabase Postgres |
| Auth | Supabase Auth | Email+password and phone OTP (Twilio integration) |
| Storage | Supabase Storage | Video files, assignment uploads, readings |
| SMS/OTP | Twilio Verify (via Supabase Auth) | Phone-based OTP sign-in |
| Deployment | Vercel | |
| Error tracking | Sentry (free tier, `@sentry/nextjs`) | Approved by Sam 2026-09-18. PII off, no Replay/tracing, payloads scrubbed in `lib/sentry/`, source maps uploaded privately. A no-op without a DSN. See `docs/RUNBOOK.md`. |

## User Roles

- **Student** — watches lectures, submits assignments, takes exams, posts in forums
- **Professor** — creates all course content, grades assignments and exams, views student progress
- **Admin** — manages professors and students platform-wide, through the app itself, not the database. Exact feature set TBD, but the requirement is fixed: this app is meant to be sold or donated as an independent, self-hosted template for other institutions, each running their own deployment with no ongoing support from Sam — so admin must be real in-app tooling (role management, account oversight) before any redistribution, not a permanent "ask a developer to run SQL" situation. For Sam's own church deployment, SQL-based role promotion during build-out is fine and isn't blocking other work — see `PROGRESS.md`. **Schema only so far (migration 0013, 2026-12-18):** `users.status`, `admin_audit_log` and `organization_settings` exist as tables with no screens, actions or enforcement; a suspended account can still sign in. See Database Design Notes.

All role checks happen **server-side only**. Never trust the client for permission decisions.

## Feature Overview

### Courses
- A course has sections that appear only when content exists: Lectures, Syllabus, Exams, Assignments, Course Materials
- Students can be enrolled in multiple courses
- Main dashboard shows enrolled courses; clicking opens all course content

### Lectures (Videos)
- Videos stored in Supabase Storage, served via signed URLs
- Custom HTML5 video player for uploaded lectures — no native controls exposed. A YouTube lecture uses YouTube's own player and controls instead (see the YouTube bullet below).
- **A lecture's video is either an uploaded file or an embedded YouTube video (Sam, 2026-11-06, built 2026-11-09).** The choice is per lecture, so one course may mix both, and each organization decides by what its professors choose: there is no deployment-wide switch or env flag. `lectures.video_source` (`upload` | `youtube`) is fixed at creation and never changes; `lectures_video_source_check` makes each source carry exactly its own fields (an upload has a storage path and no id; a YouTube lecture has an 11-character `youtube_video_id`, no path, and a duration). Only the id is ever stored, never a URL: `lib/video/youtube.ts` (strict parser, https and an exact host allowlist only, no playlist-only links) extracts it, and the server **never fetches** a YouTube URL (no oEmbed, no thumbnail lookup; SSRF rule 8). The duration, which is the 95% denominator, is supplied by the **professor** (read from the player in their browser, or typed) and a student's request can never supply it. For a YouTube lecture `video_uploaded_at` means "video ready" and is set at creation, so status and the publish gate work unchanged. Upload, finalize, retry and delete skip Storage for YouTube lectures; `GET /api/lectures/[id]/stream` returns `{ source: "youtube", videoId }` with no Storage or CDN call.
- **YouTube lectures have a WEAKER anti-scrub guarantee, accepted by Sam.** The server rules are identical (`lib/progress/policy.ts`: no segment over 20 media seconds, credit capped at 1.5x real elapsed time plus 2 s slack), but the position is reported by the browser's YouTube player, so a script can fake pings for either source, and the server cannot tell a person from a script in either case; it only caps how fast credit can accrue (a faker needs at least about 63% of the lecture length in real time). On top of that, a YouTube lecture has **no client-side seek lock**: YouTube's terms forbid overlays on the player and blocking or modifying player functionality, so the custom control layer and the "snap back" on a forward seek used for uploads cannot be used. Credit still only comes from segments inside the speed cap. Viewers can also pick a playback speed in YouTube's own menu; **`RATE_TOLERANCE` stays 1.5 for every source** (Sam: 1.5 acceptable, 2 not), so a viewer watching YouTube above roughly 1.5x gets partial credit and may not reach 95%. The frontend shows a notice rather than blocking them. **UI built (2026-11-17):** the professor chooses "Upload a video" or "YouTube link" per lecture; `components/video-player/lecture-player.tsx` picks the player from the stream route's `source`, and `youtube-player.tsx` feeds the existing progress protocol from the player position (`youtube-adapter.ts`); notices sit outside the player box.
- **Unlisted YouTube videos are not access-controlled.** Anyone who has the video id can watch it outside the platform, and the id is sent to every enrolled student's browser. A YouTube lecture is therefore **unsuitable for content that must be paid-only or enrolled-only**; use an uploaded file for that. (YouTube "private" videos cannot be embedded for other viewers.)
- **YouTube embed rules the frontend must follow** (from YouTube's Required Minimum Functionality and Developer Policies, read 2026-11-09): load the official IFrame Player API and pass `host: "https://www.youtube-nocookie.com"` (privacy-enhanced mode; without it the API frames `www.youtube.com` and the CSP blocks it) and `origin`; no overlay, frame or other element in front of any part of the player, including its controls (notices go outside the player box); do not block or modify player functionality, ads or related-video links; keep the player at least 200x200 (480x270 recommended); keep the `Referer` header flowing (`Referrer-Policy: strict-origin-when-cross-origin` stays). The platform's privacy policy must disclose the use of YouTube API Services, link Google's privacy policy and disclose cookies or similar technology (productization item 7); an organization with child-directed content must self-designate with YouTube.
- Anti-scrubbing enforcement: server tracks per-student watch progress; a lecture is only marked "complete" when >= 95% has been genuinely watched (server validates, not frontend)
- **Optional end-of-lecture comprehension question (Sam, 2026-11-06, refined 2026-11-09): per LECTURE, not per course.** The professor switches it on or off per lecture (`lectures.comprehension_enabled`); turning it off keeps the written question, so turning it back on loses nothing. Up to two **multiple-choice** questions (`lecture_comprehension_questions`, slot 1 required, slot 2 optional), **bilingual es/en** like exams, keyed **by option position** and professor-only (never in a student DTO or response; answers are compared inside SQL). Drafts may be incomplete; an **enabled** question must be complete in both languages (3-6 options per language, same count, a key), re-checked on every edit and at publish. **Two attempts total:** attempt 1 asks question 1; attempt 2 asks question 2 if the professor wrote one, otherwise question 1 again. Answering never changes lecture completion (watch progress alone decides that) and is only possible once the lecture is completed. **Locking (built):** when a lecture's question is enabled, the NEXT published lecture (by order) is locked for a student until they have cleared it: passed on either attempt, or unlocked by the professor (not completing the previous lecture also counts as not cleared). Failing both attempts means **blocked** until the professor unlocks the student; the student is told to contact the teacher outside the app (no notification system). **Mid-course exemption:** a lecture the student has already started (a `lecture_progress` row exists) is never locked. A lecture after one without an enabled question is not locked by it, and a course with no questions never locks anything. A locked lecture also locks the ones after it (so it can't be skipped by opening the next one by URL). Locks are **derived at read time and never stored**, so turning a question on or off, reordering, and un/publishing re-evaluate immediately; a pass stays a pass when the question is edited later, and an unlock persists across all of it. One rule (`lib/lectures/lock-rules.ts`, pure) and one query helper (`lib/data/lecture-locks.ts`) feed every student read: the course lecture list (`lock` field: a reason code, never question text), `getLectureForViewer` (a locked view has no video, so the page and the stream route cannot reach a stream URL or a YouTube id), the stream route and `recordProgress` (both answer **403 `locked`**, identically for uploaded and YouTube lectures; `recordProgress` checks before creating the progress row, because that row is what exempts a lecture). Professor and admin previews are never locked. **UI built (2026-12-21):** locked rows in the course list and a designed locked lecture screen for students (wording in `lib/lectures/lock-messages.ts`; user-facing name is "quick check"), a 403 `locked` while watching swaps the player for a notice that re-renders into that screen, the comprehension card says when the teacher has let the student through, and the professor course page lists blocked students (Students section, banner and count) with an Unlock form (native `<details>` confirm). **Unlock** (`unlockStudentOnLecture`, owner/admin, student must be enrolled, idempotent) writes a row to `lecture_comprehension_unlocks` (who, whom, when); it counts as cleared and never alters attempts, so the student's state reads `status: "blocked"` plus `unlocked: true`. `listBlockedStudents(courseId, actor)` gives the professor the roster's own fields (id, name, email) plus lecture and time of the second wrong attempt, nothing more. Stored per attempt, minimally (student activity, possibly a minor): attempt number, question slot, right/wrong, timestamp, never the chosen option or free text. Route: `POST /api/lectures/[lectureId]/comprehension` (see `API.md`). Wording is the professor's; agents never write or translate it. The three old single-language `lectures.comprehension_*` columns are deprecated, unused and empty; a later migration drops them.
- **Encode target: 720p H.264, ~1.5-2 Mbps.** Decided 2026-09-24 based on real catalog sizing (36 courses × ~4 lectures × 45 min): at this bitrate, total video stays comfortably under Supabase's included 100GB (Pro plan); 1080p or higher pushes the catalog to 150-250GB+ for no real benefit on talking-head/slide lecture content viewed on mobile. See `PROGRESS.md` ("Decisions & assumptions") for the full math.
- **A CDN must sit in front of signed-URL video delivery** (Supabase's own Storage CDN, or a Cloudflare proxy) before real-launch traffic. This is launch-blocking, not a performance nice-to-have: storage overage on Supabase is cheap (~$0.021/GB/month), but egress is not (~$0.09/GB past the included 250GB/month), and every lecture view pulls the full file — rewatching across even a few dozen students blows past egress long before storage is the constraint. **Cache-key requirement:** lecture URLs are per-request signed tokens (`lib/storage/`), so the CDN's cache key must be the underlying object path with the signed token/query string stripped — caching on the full URL (token included) yields a 0% hit rate since every request looks like a different resource. The signed-URL check still gates whether a request is allowed through; the CDN serves cached bytes only after that check passes. **Built (2026-10-02):** Supabase's own CDN was measured and keys on the full URL (miss across tokens), so a Cloudflare Worker (`workers/video-cdn/`, on `*.workers.dev`, no domain needed) sits in front: Next still authorizes and mints an HMAC-signed Worker URL (`lib/video-cdn/`), the Worker caches 8 MiB chunks keyed on object path. Unsetting `VIDEO_CDN_URL` is the rollback. See `docs/RUNBOOK.md` section 8.

### Syllabus
- One PDF per course, stored in the private `course-files` Storage bucket at a fixed, deterministic path (re-uploading replaces it in place)
- **No publish step** — uploading it makes it visible to students immediately (asymmetric with Course Materials on purpose)
- Tap-to-open button that behaves like a course material file (signed URL fetched on tap, opened in a new tab); no inline embed (decided 2026-09-25, built in the 2b restyle pass). The only `frame-src` in the CSP is the YouTube privacy-enhanced embed for YouTube lectures; the syllabus never uses a frame.

### Course Materials
- A list of general, course-level resources not tied to any one lecture: an uploaded file (PDF, document, image, or video) or an external link
- Each item gets a **draft/publish step**, same as lectures — a professor stages an item, then explicitly publishes it before students see it (link-kind items are created complete in one step but still start unpublished)
- Files live in the private `course-files` Storage bucket, served via signed URLs, same as lecture videos; links are rendered as a plain outbound link, never fetched or proxied server-side

### Exams
- Question types: Multiple choice, True/False, Fill in the blank, Short essay (written text)
- **Scoring (Sam, 2026-10-07):** multiple choice and true/false are **auto-scored** and a correct answer is **required** for both (cannot be saved or published without one). Fill in the blank and short essay have no key and are graded by hand. A prompt may hold several blanks (the fixed `{{blank}}` token, inserted by the builder's button, never typed; each blank is answered and stored separately, es and en must have the same number); an old fill question with zero blanks keeps one free-text box.
- **Points model:** each question is worth 1 point by default (professor-set weight 1–100). Auto questions score themselves; the professor awards points per manual question (0..its weight, half steps) plus overall feedback and an optional comment per answer. A result is **pending** until every answered manual question has points, then **final**; shown as "X of Y auto-graded points, Z pending manual grading". The grade of record is the highest **final** attempt percent. Attempts graded under the old one-grade (0–100) model stay readable as a legacy final percent.
- **Scores are derived at read time** from the stored selected position vs the **current** key (`lib/exams/scoring.ts`, `lib/data/exam-results.ts`); nothing score-related is stored, so correcting a wrong key re-scores every attempt automatically.
- **Student visibility:** right after submitting, the student sees per-question right/wrong for auto-scored questions and the provisional score, with the manual questions named as awaiting grading. The correct answer is **not** shown, unless the per-exam setting `reveal_keys_after_attempts` (default off) is on and the student's attempts are all used. No flags or scores exist mid-attempt.
- Section only appears in UI when an exam has been published
- **Bilingual (es/en) from day one:** every title, prompt, option and grading guide has an `_es` and an `_en` column. Drafts may be incomplete; **publish requires both languages** (`lib/exams/publish-rules.ts`, re-checked in the publish transaction). Multiple-choice and true/false keys are stored **by position**, so correctness never depends on the language shown. The language a student answered in is recorded per attempt. Exam wording is professor-authored; agents never write or translate it.
- **Attempts and time:** default 2 attempts and a 20-minute window per exam (`max_attempts`, `duration_minutes`), enforced on the server (the browser countdown is cosmetic). Answers autosave; an expired attempt is closed lazily with what was saved. The student's grade of record is the **highest** graded attempt.
- **Editable at any time (2026-10-06):** wording (es/en), answer keys, reference answers, titles, `max_attempts` and `duration_minutes` can be edited in any state, including after publish and after attempts exist (keys are position-only; scores are derived, so correcting a key re-scores every existing attempt by design). Once any attempt exists, edits that would move or drop a stored position are refused with a clear message: deleting, adding or reordering questions, and adding/removing/reordering multiple-choice options, and changing a fill prompt's number of blanks (question type is immutable; wording, keys, reference answers and point weights stay editable). Every edit to a published exam re-runs the bilingual publish gate in the same transaction; a failing edit is rejected, never auto-unpublished. Unpublish is always allowed; delete only while there are no attempts. In-progress attempts see edits live (no snapshots). Rules live in `lib/exams/edit-rules.ts` and `lib/data/exams.ts` (`editOwnedExam`).
- `correct_option` and `reference_answer_*` are selected only by `lib/data/exams.ts` (professor DTOs); `lib/data/exam-results.ts` reads keys server-side to derive scores and returns only scores (plus the reveal-gated correct positions, never reference answers); `lib/data/exam-attempts.ts` (student) never selects them.

### Assignments
- Not in every course — section only appears when assignments exist
- Professors grade assignments manually

### Forum
- Questions can be posted from within a specific lecture
- Posts are visible at the course level (and potentially platform-wide — TBD)
- Professors and students both can reply

### Auth Flows
- Sign in: email + password **or** phone number + OTP code
- Password reset via email link
- Phone OTP means students who forget their password can still access via phone

## Project Structure

Route groups don't appear in URLs, so each role's surface gets a distinct URL prefix. Students (the primary mobile audience) get the unprefixed URLs; professors and admins get prefixes the proxy can gate on.

| Role | URLs | Route group |
|---|---|---|
| Student | `/dashboard`, `/courses/[courseId]`, … | `app/(student)/` |
| Professor (and admin) | `/professor`, `/professor/courses/[courseId]`, … | `app/(professor)/professor/` |
| Admin | `/admin`, … | `app/(admin)/admin/` |
| Signed out | `/login`, `/register`, `/reset-password`, `/resend-confirmation` | `app/(auth)/` |
| Recovery session | `/update-password` | `app/(auth)/` |

```
/
├── app/
│   ├── page.tsx                # "/" redirects: signed-out → /login, else role home
│   ├── (auth)/                 # login, register, reset-password, resend-confirmation, update-password
│   ├── (student)/              # layout: requireUser()
│   │   ├── dashboard/
│   │   └── courses/[courseId]/
│   ├── (professor)/professor/  # layout: requireRole("professor","admin")
│   │   ├── courses/[courseId]/
│   │   └── materials/[materialId]/edit/
│   ├── (admin)/admin/          # layout: requireRole("admin")
│   └── api/                    # Route handlers — only for non-form traffic (see API.md)
│       ├── auth/callback/      # PKCE code exchange for email links
│       ├── lectures/[lectureId]/{stream,progress}/  # signed video URL; server-validated watch progress
│       ├── courses/[courseId]/syllabus/  # signed syllabus PDF URL
│       └── course-materials/[materialId]/  # signed material file URL (file kind only)
├── components/
│   ├── ui/                     # Button, SubmitButton, Input, Field, Card, Alert
│   ├── app-shell.tsx           # Authenticated chrome (nav + sign-out)
│   ├── course-form.tsx, roster-manager.tsx, lecture-upload-form.tsx, lecture-list-manager.tsx  # plain professor UI
│   ├── syllabus-manager.tsx, syllabus-viewer.tsx  # upload/replace/remove; tap-to-open button (no inline embed)
│   ├── course-material-form.tsx, course-materials-manager.tsx, course-materials-list.tsx  # plain professor + student UI
│   ├── course-files/           # use-open-signed-file.ts + file-row.tsx: the one tap-to-open pattern (fetch signed URL on tap, open in new tab) for the two signed-URL routes above
│   ├── video-player/           # lecture-player.tsx: no native controls, seeks only into server-accepted ranges
│   ├── exams/                  # plain professor builder/grading + student attempt UI
│   └── forum/                  # (next phase)
├── lib/
│   ├── db/                     # Drizzle schema + client
│   ├── data/                   # Query functions; each takes the acting user id and encodes permission in the query
│   ├── courses/, enrollments/, lectures/, syllabus/, course-materials/  # actions.ts per domain (server actions)
│   ├── progress/               # policy.ts: pure anti-scrub rules (merge intervals, wall-clock bound, completion)
│   ├── video-cdn/              # HMAC-signed Worker URLs (token.ts, shared with the Worker) + Range/chunk math; server.ts mints URLs for the stream route
│   ├── storage/                # Service-role Supabase Storage client (signed URLs only, two buckets: lectures, course-files) + pure path/MIME helpers
│   ├── supabase/               # Supabase client helpers (server / client)
│   ├── auth/                   # actions.ts (server actions), session.ts (getCurrentUser/require*/assert*), roles.ts (pure path/role rules)
│   ├── validation/             # zod schemas + parseFormData
│   ├── rate-limit/             # Postgres-backed limiter
│   ├── logger.ts               # Structured JSON logger (use this, never console.*); `error` level also goes to Sentry
│   ├── logging/                # Pure redaction + log-line formatting (shared with Sentry scrubbing)
│   ├── health/                 # Dependency probes behind GET /api/health
│   ├── sentry/                 # Shared init options, event/breadcrumb scrubbing, client-error reporter
│   └── api/                    # respond.ts: JSON error helpers + same-origin guard for route handlers
├── test/                       # Integration-test harness (stubs, dev-only seed accounts) — see pnpm test:integration
├── workers/video-cdn/          # Cloudflare Worker: path-keyed chunk cache in front of signed lecture URLs (deployed with wrangler, see RUNBOOK §8)
├── scripts/backup/             # Encrypted dump + restore-test (run by .github/workflows/backup.yml)
├── docs/RUNBOOK.md             # Failure scenarios, rollback, backup drills
├── drizzle/                    # Versioned SQL migrations + meta (committed)
├── proxy.ts                    # Gate 1: session + role-prefix redirect (Next.js 16 renamed middleware.ts → proxy.ts)
└── drizzle.config.ts
```

### Authorization chain (three gates)
1. **`proxy.ts`** — runs on every request. Verifies the JWT, redirects signed-out users to `/login?next=…`, and bounces users whose token role doesn't match the path prefix (`/professor/*`, `/admin/*`). Convenience only; the role claim can lag a DB change by one token refresh.
2. **Route-group layouts** — `requireUser()` / `requireRole(...)` from `lib/auth/session.ts`, which verify the session with the auth server and read the role from the `users` table.
3. **Every page, server action, and route handler** calls `requireUser`/`requireRole` (pages) or `assertUser`/`assertRole` (actions/handlers) itself, and every `lib/data/*` function takes the acting user's id and enforces enrollment/ownership inside the query. Layouts don't re-run on sibling navigation, so gate 2 alone is never enough.

### Data access model
All reads and writes go through Drizzle server-side. Every table has RLS enabled with no policies and PostgREST grants revoked (`drizzle/0001`, `0002`), so the Supabase REST API with the anon key is a wall, not a data path. The `public.users` row is created by a trigger on `auth.users` (`drizzle/0003`); app code never inserts it. `users.role` is mirrored into the JWT's `app_metadata.role` by trigger. Course invitations become enrollments by trigger when a matching account appears (`drizzle/0006`).

**Storage:** two private buckets, `lectures` and `course-files` (syllabus PDFs + course material files), both with no storage policies. `lib/storage/` holds the only use of `SUPABASE_SERVICE_ROLE_KEY`, and uses it exclusively to sign upload/stream URLs, check that an uploaded object exists, and delete objects — after the calling action/handler has verified ownership or enrollment. It is never used for database queries. Browsers upload directly to Storage with a one-time signed token for a server-chosen path (syllabus uses a fixed, deterministic path so re-uploads replace it in place); nothing large passes through Next.js.

## API Security Rules (non-negotiable)

These come from explicit project requirements — do not compromise on them:

1. **Never trust the frontend** — every API route must verify the user's identity and role server-side, regardless of what the UI shows or hides
2. **Broken access control** — always check that the authenticated user owns or has permission to access the resource being requested
3. **Business logic** — validate the full flow, not just individual endpoints (e.g., can't submit exam answers if exam isn't open/published)
4. **No blind trust of external APIs** — validate tokens and responses from Supabase Auth and Twilio; don't assume they can't be spoofed
5. **Rate limiting** — all auth endpoints (login, OTP send, OTP verify) must be rate-limited
6. **Input validation** — all user input must be validated and sanitized server-side before hitting the database
7. **Minimal response data** — API routes return only what the client needs; never expose passwords, tokens, internal IDs beyond what's required
8. **SSRF prevention** — never make server-side HTTP requests based on unvalidated user input
9. **API inventory** — every route must be documented in `API.md`; no orphaned/test routes left in production
10. **Security misconfiguration** — no debug mode in prod, no default credentials, keep dependencies updated

## Database Design Notes

Key tables to plan:
- `users` (id, email, phone, role, created_at)
- `users.status` (`active` | `suspended`, default `active`), `status_changed_at`, `status_changed_by` (migration 0013). **Not enforced anywhere yet: a suspended account can still sign in.** No reason column on purpose. Admin-only data: never select it into a student or professor DTO.
- `admin_audit_log` (id, actor_id, target_user_id [both SET NULL], action [CHECK: role_changed | account_suspended | account_reactivated], from_value, to_value [lowercase short codes only, CHECK], created_at). Append-only by convention; admins only may read it; IDs and codes only, never emails, names or free text. Retention undecided, no purge job.
- `organization_settings` (id [boolean, must be true: at most one row, seeded], organization_name, stripe_enabled [default false, nothing reads it yet], updated_at, updated_by [SET NULL]). Update it, never delete it.
- `courses` (id, title, description, professor_id, syllabus_storage_path, syllabus_uploaded_at)
- `enrollments` (student_id, course_id)
- `lectures` (id, course_id, title, video_url, order, completion_threshold)
- `lecture_comprehension_questions` (id, lecture_id, slot 1-2, prompt_es/en, options_es/en, correct_option [by position, professor-only]) and `lecture_comprehension_attempts` (id, student_id, lecture_id, attempt_number 1-2, question_slot, correct) — plus `lectures.comprehension_enabled`
- `lecture_progress` (student_id, lecture_id, watched_seconds, completed, last_updated)
- `course_materials` (id, course_id, kind [file|link], title, description, storage_path, mime_type, url, order, uploaded_at, published_at)
- `exams` (id, course_id, title_es/en, description_es/en, max_attempts, duration_minutes, reveal_keys_after_attempts, published_at)
- `exam_questions` (id, exam_id, type, prompt_es/en, options_es/en, correct_option [by position], reference_answer_es/en, points, order)
- `exam_submissions` (id, exam_id, student_id, attempt_number, language, started_at, submitted_at, grade [legacy 0–100, no longer written], feedback, graded_at, graded_by) — one row per attempt
- `exam_answers` (id, submission_id, question_id, answer_text | selected_option | blank_answers, points_awarded [manual only], feedback)
- `assignments` (id, course_id, title, description, due_date)
- `assignment_submissions` (id, assignment_id, student_id, file_url, grade, feedback)
- `forum_posts` (id, lecture_id, course_id, author_id, body, created_at)
- `forum_replies` (id, post_id, author_id, body, created_at)

## Mobile-First
Primary target is phone users. Design and test mobile layouts first. Desktop is secondary but equally important.

## Development Commands
```
pnpm dev          # start dev server
pnpm build        # production build
pnpm lint         # eslint
pnpm typecheck    # tsc --noEmit
pnpm test         # vitest (unit tests under lib/**)
pnpm build:vercel # Vercel's build command: migrate (production only) then build
pnpm db:local:up  # local PostgreSQL 17 in Docker, migrations applied (db:local:reset, db:local:down)
pnpm test:integration # against the local database only
pnpm db:generate  # diff lib/db/schema.ts against migrations/meta and write a new migration
pnpm db:migrate   # apply pending migrations/ to the LOCAL database
pnpm db:check     # migrations/ consistent, and schema.ts has no change without a migration
pnpm db:studio    # open Drizzle Studio on the local database
```

**On `migrate/amplify`** (see `docs/DATABASE.md`): migrations are versioned in `migrations/` (including `migrations/meta/`), and an Amplify deployment applies the `.sql` files itself. `drizzle/` is frozen, is what production on `main` still runs, and is removed by the cutover PR. There is deliberately no `db:push` script. Schema change workflow: edit `lib/db/schema.ts` → `pnpm db:generate` → review the SQL → `pnpm db:migrate` (local) → commit. For SQL that Drizzle can't model (triggers, functions, seed rows) use `pnpm exec drizzle-kit generate --custom --name=<slug>` and write the SQL by hand. No `db:*` or test command reads `.env.local`. `pnpm build`/`pnpm start` with a `DATABASE_URL` need `DB_ALLOW_DATABASE_URL_IN_PRODUCTION=1`.

### CI and deployment
- **Branch strategy: nothing goes to `main` directly, ever** — not build agents, not Sam's own interactive sessions, no exceptions. All work (including docs-only changes) happens on its own branch (`git checkout -b <type>/<slug>`) and lands via pull request; parallel work via worktrees branches automatically either way. Every branch stops for Sam's review/merge — no self-merging to `main`. This is what `audit-prompts/cicd-and-version-control.md`'s "branch strategy" item checks for. (In effect since 2026-09-18; see `PROGRESS.md`.)
- **CI** (`.github/workflows/ci.yml`): every PR and push to `main` runs lint, typecheck, unit tests, `db:check`, and `build` (placeholder env, no secrets). `main` is branch-protected on the `checks` job.
- **Deploy**: Vercel, connected to the GitHub repo. Merge to `main` → production; every PR → preview URL. `vercel.json` sets the build command to `pnpm build:vercel`, which applies pending migrations **only when `VERCEL_ENV=production`** (needs `DIRECT_URL` in Production scope; never set it in Preview), then builds. A failed migration fails the deploy and the previous one stays live.
- **Rollback**: Vercel → Deployments → previous deployment → Instant Rollback. Migrations are forward-only; a rollback reverts code, not schema, so write migrations backward-compatible with the previous deploy.
