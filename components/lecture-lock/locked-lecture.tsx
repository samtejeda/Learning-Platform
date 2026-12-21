import Link from "next/link";
import type { LectureLock } from "@/lib/lectures/lock-rules";
import { lockMessage } from "@/lib/lectures/lock-messages";
import { BackLink } from "@/components/ui/back-link";
import { buttonClassName } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { LockIcon } from "./lock-icon";

/**
 * The screen for a lecture the student can see in their list but may not open
 * yet. There is no player here, no stream request and no video information:
 * the page only reaches this component when the server returned a locked view,
 * which has none. A blocked student is told to contact their teacher outside
 * the app (there is no in-app notification, by decision).
 */
export function LockedLecture({
  courseId,
  courseTitle,
  title,
  lock,
  titleOf,
}: {
  courseId: string;
  courseTitle: string | null;
  title: string;
  lock: LectureLock;
  titleOf: (lectureId: string) => string | null;
}) {
  const courseHref = `/courses/${courseId}`;
  const m = lockMessage(lock, titleOf);
  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        back={<BackLink href={courseHref}>{courseTitle ?? "Back to course"}</BackLink>}
        crumbs={[
          { label: "My courses", href: "/dashboard" },
          { label: courseTitle ?? "Course", href: courseHref },
          { label: "Lectures", href: `${courseHref}#lectures` },
          { label: title },
        ]}
        title={title}
      />

      <Card variant="outlined" role="region" aria-labelledby="locked-heading" className="space-y-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-warning/12 text-warning-strong">
            <LockIcon className="size-5" />
          </span>
          <div className="min-w-0 space-y-2">
            <h2 id="locked-heading" className="font-sans text-lg font-medium tracking-normal text-ink">
              This lecture is locked
            </h2>
            <p className="text-[15px] text-body-strong">{m.body}</p>
          </div>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link
            href={`${courseHref}/lectures/${m.link.lectureId}`}
            className={buttonClassName(m.contactTeacher ? "secondary" : "primary", false, "md", "min-h-11 w-full sm:w-auto")}
          >
            {m.link.label}
          </Link>
          <Link href={courseHref} className={buttonClassName("secondary", false, "md", "min-h-11 w-full sm:w-auto")}>
            Back to course
          </Link>
        </div>
      </Card>
    </div>
  );
}
