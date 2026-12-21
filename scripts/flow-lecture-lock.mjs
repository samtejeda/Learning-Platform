#!/usr/bin/env node
// End-to-end check of the lecture LOCK screens (student list, locked lecture
// page, mid-session lock, professor's unlock list) with the dev seed accounts,
// against a real Supabase project, at phone width (375px) and desktop (1280px).
// All wording written here is neutral placeholder text.
//
//   setup (SQL):  a course owned by prof-a with three published YouTube lectures
//                 (A, B, C) and two enrolled students; completion of A is seeded
//                 (this machine cannot play real video; see flow-lecture-comprehension).
//   professor:    sees the empty "waiting" state, writes the quick check question
//                 on A through the real edit page and turns it on; previews B
//                 (never locked).
//   student 1:    passes A's question -> B and C are open, the card offers "Next".
//   student 2:    fails both attempts -> the list shows B locked ("contact your
//                 teacher") and C locked by a chain (names A, linked); the locked
//                 page has no player, no stream request, no YouTube id; tab order.
//   professor:    sees the banner + count + the blocked row, confirms and unlocks
//                 with JS (live-region message, row leaves, empty state); then the
//                 same unlock again with JAVASCRIPT OFF (native <details> + form).
//   student 2:    B and C open, the card says the teacher let them through.
//   mid-session:  student 1 is on C (open); the professor turns B's question on;
//                 the next progress ping gets 403 "locked" -> notice -> the
//                 designed locked screen, never the generic player error.
//
// A fake YouTube IFrame API (as in flow-lecture-youtube) stands in for YouTube.
//
//   BASE_URL=http://localhost:3100 pnpm flow-lecture-lock
// Requires .auth/prof.json, .auth/student.json and .auth/student2.json from
// `pnpm auth-session` (prof-a, student-1, student-2) and DATABASE_URL in
// .env.local. Run against a production build. Leaves the audit course behind.
import { chromium } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

try {
  process.loadEnvFile(".env.local");
} catch {
  /* env may already be set */
}

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.OUT_DIR ?? ".screenshots/flow-lecture-lock";
const PROF_EMAIL = process.env.PROF_EMAIL ?? "prof-a@example.test";
const S1_EMAIL = process.env.STUDENT_EMAIL ?? "student-1@example.test";
const S2_EMAIL = process.env.STUDENT2_EMAIL ?? "student-2@example.test";
const title = `Audit lock ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
const FAKE_ID = "LOCKFLOW001";
const LENGTH = 24;

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });
let step = 0;
let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
};
const overflowOf = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shot = async (page, name) => {
  step++;
  await page.screenshot({ path: path.join(OUT, `${String(step).padStart(2, "0")}-${name}.png`), fullPage: true });
  const overflow = await overflowOf(page);
  check(overflow <= 0, `${name}: no horizontal overflow${overflow > 0 ? ` (${overflow}px)` : ""}`);
};
const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const WIDE = { viewport: { width: 1280, height: 800 } };
const visible = (loc) => loc.first().isVisible().catch(() => false);
const settle = async (page) => {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1200); // let the page hydrate before interacting
};
const open = async (page, url) => {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2200);
};
async function minHeights(loc, name, min = 44) {
  const hs = await loc.evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => Math.round(e.getBoundingClientRect().height)));
  check(hs.length > 0 && hs.every((h) => h >= min), `${name}: touch targets >= ${min}px (${hs.length} checked, smallest ${hs.length ? Math.min(...hs) : "none"}px)`);
}
const bodyText = async (page) => (await page.locator("main").innerText()).replace(/\s+/g, " ");

// ── The stubbed YouTube IFrame API (same idea as flow-lecture-youtube) ──────
const STUB = `
(function () {
  function Player(el, opts) {
    var self = this;
    this.opts = opts; this.state = -1; this.rate = 1;
    this.t = (opts.playerVars && opts.playerVars.start) || 0;
    this.last = Date.now();
    var f = document.createElement("iframe");
    f.title = "Fake YouTube player";
    f.setAttribute("data-video", opts.videoId);
    f.srcdoc = "<body style='margin:0;background:#222;color:#eee'>fake player</body>";
    el.parentNode.replaceChild(f, el);
    this.iframe = f; window.__yt = this;
    this.timer = setInterval(function () { self.tick(); }, 100);
    setTimeout(function () { self.emit("onReady", 0); }, 50);
  }
  Player.prototype = {
    emit: function (name, data) { var ev = this.opts.events || {}; if (ev[name]) ev[name]({ data: data, target: this }); },
    tick: function () {
      var now = Date.now();
      if (this.state === 1) { this.t += ((now - this.last) / 1000) * this.rate; if (this.t >= ${LENGTH}) { this.t = ${LENGTH}; this.state = 0; this.emit("onStateChange", 0); } }
      this.last = now;
    },
    getCurrentTime: function () { return this.t; },
    getPlayerState: function () { return this.state; },
    getPlaybackRate: function () { return this.rate; },
    getDuration: function () { return ${LENGTH}; },
    destroy: function () { clearInterval(this.timer); if (this.iframe.parentNode) this.iframe.remove(); },
    play: function () { this.tick(); this.state = 1; this.emit("onStateChange", 1); },
    pause: function () { this.tick(); this.state = 2; this.emit("onStateChange", 2); }
  };
  window.YT = { Player: Player, PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } };
  setTimeout(function () { if (window.onYouTubeIframeAPIReady) window.onYouTubeIframeAPIReady(); }, 0);
})();
`;
const ctx = async (cookieFile, opts = WIDE) => {
  const c = await browser.newContext(opts);
  await c.addCookies(JSON.parse(await readFile(cookieFile, "utf8")));
  await c.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({ status: 200, contentType: "application/javascript", body: STUB }));
  return c;
};

// ── Setup (SQL) ─────────────────────────────────────────────────────────────
const [{ id: profId }] = await sql`select id from public.users where email = ${PROF_EMAIL}`;
const [{ id: s1 }] = await sql`select id from public.users where email = ${S1_EMAIL}`;
const [{ id: s2 }] = await sql`select id from public.users where email = ${S2_EMAIL}`;
const [{ id: courseId }] = await sql`insert into courses (title, professor_id) values (${title}, ${profId}) returning id`;
for (const s of [s1, s2]) await sql`insert into enrollments (student_id, course_id) values (${s}, ${courseId})`;
const ids = {};
for (const [i, name] of ["Lecture A", "Lecture B", "Lecture C"].entries()) {
  const [row] = await sql`
    insert into lectures (course_id, title, video_source, youtube_video_id, duration_seconds, video_uploaded_at, published_at, "order")
    values (${courseId}, ${name}, 'youtube', ${FAKE_ID}, ${LENGTH}, now(), now(), ${i + 1}) returning id`;
  ids[name.slice(-1)] = row.id;
}
const { A, B, C } = ids;
const courseUrl = `${BASE_URL}/professor/courses/${courseId}`;
const studentCourse = `${BASE_URL}/courses/${courseId}`;
const lectureUrl = (id) => `${BASE_URL}/courses/${courseId}/lectures/${id}`;
const complete = async (student, lecture) =>
  sql`insert into lecture_progress (student_id, lecture_id, completed, completed_at, watched_seconds)
      values (${student}, ${lecture}, true, now(), ${LENGTH}) on conflict do nothing`;

// ── Professor: empty state, author + turn on the question on A, preview B ──
const profCtx = await ctx(".auth/prof.json", PHONE);
const prof = await profCtx.newPage();
await prof.goto(courseUrl, { waitUntil: "networkidle" });
await prof.waitForTimeout(1200);
check((await prof.getByText("waiting for you to unlock a lecture", { exact: false }).count()) === 0, "professor: no banner while nobody is blocked");
const blockedBlock = prof.locator("#blocked-students");
check((await blockedBlock.innerText()).includes("No one is waiting."), "professor: the Students section says no one is waiting (empty state)");
check((await prof.locator("#students-heading").innerText()).includes("2 enrolled") && !(await prof.locator("#students-heading").innerText()).includes("waiting"), "professor: the section status has no 'waiting' count yet");
await shot(prof, "prof-empty-phone");

await prof.goto(`${BASE_URL}/professor/lectures/${A}/edit`, { waitUntil: "networkidle" });
await settle(prof);
const slot = prof.locator("#comprehension-q1");
await slot.locator('textarea[id$="-prompt-es"]').fill("Question 1 es");
await slot.locator('textarea[id$="-prompt-en"]').fill("Question 1 en");
for (const [i, l] of ["A", "B", "C"].entries()) {
  await slot.locator(`input[id$="-opt-${i}-es"]`).fill(`Option ${l} es`);
  await slot.locator(`input[id$="-opt-${i}-en"]`).fill(`Option ${l} en`);
}
await slot.locator('label:has-text("Correct answer")').nth(1).click(); // key = option B
await prof.getByRole("button", { name: "Save question" }).click();
await prof.waitForSelector("text=Comprehension question saved.", { timeout: 30000 }).catch(async () => {
  console.log("save did not confirm; page said:", (await prof.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 600));
  throw new Error("save failed");
});
await prof.waitForSelector("text=The saved question is complete in Spanish and English.", { timeout: 30000 });
// The page refreshes itself after a save; a click that lands in that window can be lost, so retry once.
for (let attempt = 0; attempt < 3; attempt++) {
  await prof.getByRole("button", { name: "Turn on", exact: true }).click().catch(() => {});
  const on = await prof.waitForSelector("text=On: students are asked", { timeout: 10000 }).then(() => true, () => false);
  if (on) break;
}
await prof.waitForSelector("text=On: students are asked", { timeout: 5000 });
check(true, "professor: wrote the quick check question on Lecture A and turned it on");

// owner preview of B (A's question is on, B would be locked for a student): never locked
let profStream = null;
prof.on("response", (r) => {
  if (r.url().includes(`/api/lectures/${B}/stream`)) profStream = r.status();
});
await open(prof, lectureUrl(B));
check((await prof.locator("iframe[data-video]").count()) === 1, "instructor preview of Lecture B: the player is there");
check(!(await bodyText(prof)).includes("This lecture is locked"), "instructor preview of Lecture B: no locked screen");
check(profStream === 200, `instructor preview of Lecture B: the stream route answers 200 (got ${profStream})`);
const adminLike = await profCtx.request.get(`${BASE_URL}/api/lectures/${C}/stream`);
check(adminLike.status() === 200, "instructor preview of Lecture C (two behind a question): stream 200, never locked");

// ── Student 1 passes A ──────────────────────────────────────────────────────
await complete(s1, A);
await complete(s2, A);
const s1Ctx = await ctx(".auth/student.json", PHONE);
const st1 = await s1Ctx.newPage();
const region = (p) => p.getByRole("region", { name: "Quick check" });
/** Choose option `idx`, press Check answer, wait for `text`; on a miss print what the card said. */
const answer = async (page, idx, text) => {
  await page.waitForTimeout(1200); // hydrate first: a click before hydration submits the form natively
  await region(page).locator("form input[type=radio]").nth(idx).check();
  await region(page).getByRole("button", { name: "Check answer" }).click();
  try {
    await page.waitForSelector(`text=${text}`, { timeout: 30000 });
  } catch (e) {
    console.log("card said:", (await region(page).innerText().catch(() => "(no card)")).replace(/\s+/g, " "));
    throw e;
  }
};
await open(st1, lectureUrl(A));
await answer(st1, 1, "That's right."); // option B is the key
const nextLink = region(st1).getByRole("link", { name: /^Next: Lecture B/ });
check(await visible(nextLink), "student 1: after passing, the card offers 'Next: Lecture B'");
await minHeights(nextLink, "student 1: the Next button");
await open(st1, studentCourse);
const rows1 = await st1.locator("#lectures-content li").allInnerTexts();
check(rows1.length === 3 && !rows1.some((t) => t.includes("Locked")), "student 1: nothing is locked in the list after passing");
await shot(st1, "student1-list-open-phone");

// ── Student 2 fails both attempts ───────────────────────────────────────────
const s2Ctx = await ctx(".auth/student2.json", PHONE);
const st2 = await s2Ctx.newPage();
const streamCalls = [];
st2.on("request", (r) => {
  if (r.url().includes("/stream")) streamCalls.push(r.url());
});
await open(st2, lectureUrl(A));
for (let n = 0; n < 2; n++) {
  await answer(st2, 0, n === 0 ? "Not quite." : "used both attempts"); // option A is wrong
}
check(true, "student 2: used both attempts (wrong twice)");

// course list: locked rows
await open(st2, studentCourse);
const li = st2.locator("#lectures-content li");
const t = await li.allInnerTexts();
check(t.length === 3 && !t[0].includes("Locked"), "student 2: Lecture A (first) is open");
check(t[1].includes("Locked") && /Contact your teacher/.test(t[1]), `student 2: B shows 'Locked' and 'Contact your teacher' ("${t[1].replace(/\s+/g, " ").slice(0, 100)}")`);
check(t[2].includes("Locked") && t[2].includes("Waiting on \u201CLecture A\u201D"), "student 2: C is locked by the chain and names Lecture A");
check((await li.nth(1).locator("a").count()) === 1 && (await li.nth(2).locator("a").count()) === 1, "student 2: a locked row has exactly one link (the lecture in the way), no nested or dead link");
const chainHref = await li.nth(2).locator("a").getAttribute("href");
check(chainHref === `/courses/${courseId}/lectures/${A}`, "student 2: the chained row links to the ROOT lecture (A)");
check(!(await li.nth(1).evaluate((e) => e.innerHTML)).includes(`/lectures/${B}`), "student 2: no link to the locked lecture from the list");
await minHeights(li.locator("a"), "student 2: locked-row links (phone)");
check(!/comprehension/i.test(await bodyText(st2)), "student 2: the list never says 'comprehension'");
await shot(st2, "student2-list-locked-phone");

// locked lecture page B
const html = await (await s2Ctx.request.get(lectureUrl(B))).text();
check(!html.includes(FAKE_ID) && !/<iframe|<video/.test(html), "student 2: the locked page HTML has no video, iframe or YouTube id");
streamCalls.length = 0;
await open(st2, lectureUrl(B));
const heading = st2.getByRole("heading", { name: "This lecture is locked" });
check(await visible(heading), "student 2: Lecture B shows the locked screen");
const text = await bodyText(st2);
check(/used both attempts on the quick check question in \u201CLecture A\u201D/.test(text) && /contact your teacher/i.test(text), "student 2: blocked wording - both attempts used, contact your teacher");
check(/can\u2019t send them a message/.test(text), "student 2: says the app can't message the teacher (no notification system)");
check((await st2.locator("iframe, video").count()) === 0, "student 2: no player on the locked screen");
check(streamCalls.length === 0, "student 2: the locked screen made no stream request");
await minHeights(st2.locator("main a.rounded-md, main a[class*=min-h-11]").filter({ hasText: /Go to|Back to course/ }), "student 2: locked-screen buttons (phone)");
await shot(st2, "student2-locked-lecture-phone");

// tab order: the lecture link comes before "Back to course", both reachable
await st2.evaluate(() => document.activeElement && document.activeElement.blur());
const stops = [];
for (let i = 0; i < 25; i++) {
  await st2.keyboard.press("Tab");
  const label = await st2.evaluate(() => (document.activeElement?.textContent || document.activeElement?.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 50));
  stops.push(label);
}
const iGo = stops.indexOf("Go to \u201CLecture A\u201D");
const iBack = stops.indexOf("Back to course");
check(iGo >= 0 && iBack > iGo, `student 2: tab order reaches 'Go to “Lecture A”' then 'Back to course' (${iGo}, ${iBack})`);

// chained page C
await open(st2, lectureUrl(C));
const tc = await bodyText(st2);
check(await visible(st2.getByRole("heading", { name: "This lecture is locked" })), "student 2: Lecture C shows the locked screen");
check(/Lectures open in order/.test(tc) && tc.includes("\u201CLecture A\u201D"), "student 2: the chained wording names Lecture A, the root");
check((await st2.getByRole("link", { name: "Go to \u201CLecture A\u201D" }).getAttribute("href")) === `/courses/${courseId}/lectures/${A}`, "student 2: the link goes to Lecture A");

// ── Professor: banner, count, blocked row ───────────────────────────────────
await prof.goto(courseUrl, { waitUntil: "networkidle" });
await prof.waitForTimeout(1200);
check(await visible(prof.getByText("1 student is waiting for you to unlock a lecture.")), "professor: a banner says 1 student is waiting");
check((await prof.locator("#students-heading").innerText()).includes("1 waiting to be unlocked"), "professor: the Students section status shows the count");
const row = prof.locator("#blocked-students li");
const rt = (await row.innerText()).replace(/\s+/g, " ");
check(rt.includes("Used both attempts on \u201CLecture A\u201D") && rt.includes("Waiting") && rt.includes(S2_EMAIL), `professor: the row names the lecture, how long, and the student's email ("${rt.slice(0, 120)}")`);
check(!/attempt \d|option|answer/i.test(rt.replace("Used both attempts", "")), "professor: the row shows no attempt detail or answers");
await minHeights(row.locator("summary"), "professor: Unlock summary (phone)");
await shot(prof, "prof-blocked-phone");

// with JS: confirm step, then unlock
await row.locator("summary").click();
check(await visible(row.getByText("Let ", { exact: false })), "professor: Unlock opens a confirm step (no window.confirm)");
await minHeights(row.getByRole("button", { name: "Yes, unlock" }), "professor: 'Yes, unlock' (phone)");
await shot(prof, "prof-confirm-phone");
await row.getByRole("button", { name: "Yes, unlock" }).click();
await prof.waitForSelector("text=They can open the next lecture now.", { timeout: 30000 });
const live = prof.locator("#blocked-students [aria-live=polite]");
check((await live.innerText()).startsWith("Unlocked "), `professor: the live region says what happened ("${(await live.innerText()).slice(0, 60)}")`);
await prof.waitForFunction(() => document.querySelectorAll("#blocked-students li").length === 0, null, { timeout: 30000 });
await prof.waitForTimeout(1500);
if ((await prof.locator("#blocked-students").count()) === 0) {
  await prof.screenshot({ path: path.join(OUT, "debug-after-unlock.png"), fullPage: true });
  console.log("after unlock the block is missing; URL:", prof.url(), "| page:", (await prof.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 400));
}
check((await blockedBlock.innerText()).includes("No one is waiting."), "professor: the row leaves and the empty state returns");
check((await prof.getByText("waiting for you to unlock a lecture", { exact: false }).count()) === 0, "professor: the banner is gone");
await shot(prof, "prof-unlocked-phone");

// The same unlock WITHOUT JavaScript. A JS-less browser cannot DISPLAY any page of this
// app (React streams the page into hidden segments that only an inline script moves into
// place: platform-wide, not specific to this screen; the roster's Remove forms are the same),
// so this checks the contract at the HTML/HTTP level instead: the server-rendered HTML holds
// the unlock form (inside a native <details>) with the server-action fields, and posting
// exactly those fields, which is what a browser sends on submit, unlocks the student.
await sql`delete from lecture_comprehension_unlocks where lecture_id = ${A} and student_id = ${s2}`;
const noJs = await browser.newContext({ ...PHONE, javaScriptEnabled: false });
await noJs.addCookies(JSON.parse(await readFile(".auth/prof.json", "utf8")));
const html0 = await (await noJs.request.get(courseUrl)).text();
const at = html0.indexOf("Yes, unlock");
check(at > 0, "no JS: the server-rendered HTML contains the 'Yes, unlock' form again after resetting the unlock");
const formStart = html0.lastIndexOf("<form", at);
const formHtml = html0.slice(formStart, at);
const decode = (v) => v.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;/g, "'");
const fields = [...formHtml.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?\s*\/?>/g)].map((m) => [m[1], decode(m[2] ?? "")]);
check(/method="POST"/.test(formHtml) && /encType="multipart\/form-data"/.test(formHtml), "no JS: it is a real multipart POST form");
check(fields.some(([n]) => n.startsWith("$ACTION_REF")) && fields.some(([n, v]) => n.endsWith(":1") && v.includes(s2)), "no JS: the form carries the server-action reference and the bound lecture and student ids");
check(/<details[^>]*>(?:(?!<\/details>).)*<summary/s.test(html0.slice(html0.lastIndexOf("<details", at), at)), "no JS: the form sits inside a native <details> with a <summary>");
const posted = await noJs.request.post(courseUrl, {
  multipart: Object.fromEntries(fields),
  headers: { origin: new URL(BASE_URL).origin, referer: courseUrl },
});
check(posted.status() < 400, `no JS: posting the form's fields is accepted (HTTP ${posted.status()})`);
const [{ n: unlocks }] = await sql`select count(*)::int as n from lecture_comprehension_unlocks where lecture_id = ${A} and student_id = ${s2}`;
check(unlocks === 1, "no JS: exactly one unlock row was written for that student and lecture");
const listed = await (await noJs.request.get(courseUrl)).text();
check(!/Used both attempts on/.test(listed), "no JS: the next page load no longer lists the student (no confirmation message, by design)");
await noJs.close();

// ── Student 2 after the unlock ──────────────────────────────────────────────
await open(st2, studentCourse);
const t2 = await st2.locator("#lectures-content li").allInnerTexts();
check(!t2.some((x) => x.includes("Locked")), "student 2: nothing is locked after the teacher unlocked them");
await open(st2, lectureUrl(A));
const card = await region(st2).innerText();
check(card.includes("Your teacher has let you through.") && !/contact your teacher|used both attempts/i.test(card), "student 2: the card says the teacher let them through, not 'contact your teacher'");
check(await visible(region(st2).getByRole("link", { name: /^Next: Lecture B/ })), "student 2: the card offers 'Next: Lecture B'");
await shot(st2, "student2-card-unlocked-phone");
await open(st2, lectureUrl(B));
check((await st2.locator("iframe[data-video]").count()) === 1, "student 2: Lecture B now opens with its player");

// ── Mid-session lock: 403 "locked" while watching ───────────────────────────
await open(st1, lectureUrl(C)); // open for student 1 (B has no question)
await st1.waitForFunction(() => window.__yt, null, { timeout: 30000 });
check((await st1.getByRole("heading", { name: "This lecture is locked" }).count()) === 0, "mid-session: student 1 starts on Lecture C, open");
await sql`update lectures set comprehension_enabled = true where id = ${B}`; // the professor switches B's question on
await st1.evaluate(() => window.__yt.play());
await st1.waitForTimeout(3500);
await st1.evaluate(() => window.__yt.pause());
await st1.waitForSelector("text=This lecture is locked", { timeout: 30000 });
const mid = await bodyText(st1);
check(!/couldn.t load this video|isn.t available|isn.t saving/i.test(mid), "mid-session: the generic player error never showed");
check((await st1.locator("iframe, video").count()) === 0, "mid-session: the player is gone");
check(/Lecture B/.test(mid) && /quick check question/.test(mid), "mid-session: the designed locked screen names Lecture B and its quick check question");
await shot(st1, "mid-session-locked-phone");
await sql`update lectures set comprehension_enabled = false where id = ${B}`;
const [{ n: rowsC }] = await sql`select count(*)::int as n from lecture_progress where student_id = ${s1} and lecture_id = ${C}`;
check(rowsC === 0, "mid-session: the refused pings created no progress row (the lecture is still locked)");

// ── Desktop ─────────────────────────────────────────────────────────────────
await sql`update lectures set comprehension_enabled = true where id = ${B}`;
const wide = await (await ctx(".auth/student.json", WIDE)).newPage();
await open(wide, studentCourse);
await shot(wide, "student1-list-desktop");
await open(wide, lectureUrl(C));
await shot(wide, "student1-locked-desktop");
await sql`update lectures set comprehension_enabled = false where id = ${B}`;
await sql`delete from lecture_comprehension_unlocks where lecture_id = ${A} and student_id = ${s2}`;
const widep = await (await ctx(".auth/prof.json", WIDE)).newPage();
await widep.goto(courseUrl, { waitUntil: "networkidle" });
await widep.waitForTimeout(1200);
check(await visible(widep.locator("#blocked-students li")), "desktop: the blocked row is listed");
await minHeights(widep.locator("#blocked-students summary"), "desktop: Unlock summary", 44);
await widep.locator("#blocked-students summary").click();
await shot(widep, "prof-blocked-desktop");
await sql`insert into lecture_comprehension_unlocks (lecture_id, student_id, unlocked_by) values (${A}, ${s2}, ${profId}) on conflict do nothing`;

await sql.end();
await browser.close();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
