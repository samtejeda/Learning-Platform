import Link from "next/link";
import type { StudentLecture } from "@/lib/data/lectures";
import { lockMessage } from "@/lib/lectures/lock-messages";
import { formatTime } from "@/lib/video/format-time";
import { Badge } from "@/components/ui/badge";
import { DataList, DataRowIndex } from "@/components/ui/data-list";
import { textLinkClassName } from "@/components/ui/text-link";
import { LockIcon } from "./lock-icon";

/**
 * The student's lecture list. An open lecture is one big link. A locked one is
 * NOT a disabled link: it is plain text with a "Locked" badge (icon + word),
 * one sentence saying what to do, and a separate link to the lecture that is in
 * the way (the root of the chain), so nothing is nested or dead. The server
 * already decided each lock; this only renders it.
 */
export function StudentLectureList({ courseId, lectures }: { courseId: string; lectures: StudentLecture[] }) {
  const titles = new Map(lectures.map((l) => [l.id, l.title]));
  const titleOf = (id: string) => titles.get(id) ?? null;

  return (
    <DataList>
      {lectures.map((lecture, i) => {
        if (lecture.lock) {
          const m = lockMessage(lecture.lock, titleOf);
          return (
            <li key={lecture.id} className="flex min-h-14 items-start gap-3 py-3">
              <DataRowIndex>{i + 1}</DataRowIndex>
              <div className="min-w-0 flex-1">
                <div className="break-words text-[15px] font-medium text-body">{lecture.title}</div>
                <p className="mt-0.5 text-sm text-muted">{m.summary}</p>
                <Link
                  href={`/courses/${courseId}/lectures/${m.link.lectureId}`}
                  className={`${textLinkClassName} mt-1 inline-flex min-h-11 items-center text-sm`}
                >
                  {m.link.label}
                </Link>
              </div>
              <Badge tone="warning" className="shrink-0">
                <LockIcon />
                Locked
              </Badge>
            </li>
          );
        }
        return (
          <li key={lecture.id}>
            <Link
              href={`/courses/${courseId}/lectures/${lecture.id}`}
              className="-mx-2 flex min-h-14 items-center gap-3 rounded-md px-2 py-3 hover:bg-surface-cream-strong/60 focus-visible:focus-ring"
            >
              <DataRowIndex>{i + 1}</DataRowIndex>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-medium text-ink">{lecture.title}</div>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                  {lecture.durationSeconds ? <span>{formatTime(lecture.durationSeconds)}</span> : null}
                  {!lecture.completed && lecture.percentWatched > 0 && (
                    <span className="tabular-nums">{lecture.percentWatched}% watched</span>
                  )}
                </div>
              </div>
              {lecture.completed ? (
                <Badge tone="success">Completed</Badge>
              ) : lecture.percentWatched > 0 ? (
                <Badge tone="neutral">In progress</Badge>
              ) : (
                <span className="text-muted-soft" aria-hidden>
                  <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M6 3l5 5-5 5" />
                  </svg>
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </DataList>
  );
}
