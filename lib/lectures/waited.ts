// "How long has this student been waiting" for the professor's unlock list.
// Computed on the server and passed down as text, so the client never formats
// a relative time (no hydration mismatch).

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function waitedLabel(since: Date, now: Date): string {
  const ms = now.getTime() - since.getTime();
  if (!Number.isFinite(ms) || ms < HOUR) return "Waiting less than an hour";
  if (ms < DAY) {
    const h = Math.floor(ms / HOUR);
    return `Waiting ${h} ${h === 1 ? "hour" : "hours"}`;
  }
  const d = Math.floor(ms / DAY);
  return `Waiting ${d} ${d === 1 ? "day" : "days"}`;
}
