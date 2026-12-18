"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { ActionState } from "@/lib/validation/form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ClockIcon } from "@/components/exams/status-icons";

export type BlockedRow = {
  lectureId: string;
  lectureTitle: string;
  studentId: string;
  /** Name, or the email when there is no name: the same label the roster uses. */
  label: string;
  /** Shown under the name only when a name exists (as the roster does). */
  email: string | null;
  /** ISO time of the second wrong attempt. */
  blockedAt: string;
  /** Prepared on the server, e.g. "Waiting 3 days". */
  waited: string;
};

type Message = { tone: "success" | "error"; text: string };

/** What the professor reads after the action answers. Exported for the flow's wording check. */
export function resultMessage(label: string, result: ActionState): Message {
  if (result?.error) return { tone: "error", text: `Couldn\u2019t unlock ${label}. ${result.error}` };
  if (result?.success === "Already unlocked.") return { tone: "success", text: `${label} was already unlocked.` };
  if (result?.success === "Unlocked.")
    return { tone: "success", text: `Unlocked ${label}. They can open the next lecture now.` };
  return { tone: "success", text: result?.success ?? "Done." };
}

/**
 * Students waiting for the professor to unlock a lecture. Each row's Unlock is
 * a native <details> (works without JS and needs no window.confirm) holding a
 * real <form action> bound to the server action. With JS the submit is run in
 * a transition and the answer is announced in one list-level live region (the
 * row disappears once the list refreshes, so a per-row message would vanish).
 * Without JS the form posts, the list re-renders without that row, and there is
 * no confirmation message: the row simply leaves the list.
 */
export function BlockedStudents({
  rows,
  unlock,
  loadError = false,
}: {
  rows: BlockedRow[];
  /** The `unlockStudentOnLecture` server action itself (not a closure), so forms keep working without JS. */
  unlock: (lectureId: string, studentId: string) => Promise<ActionState>;
  /** The list could not be loaded: say so instead of showing "no one". */
  loadError?: boolean;
}) {
  const [message, setMessage] = useState<Message | null>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  // Move focus to the answer: the row that had it is gone after a success.
  useEffect(() => {
    if (message) messageRef.current?.focus();
  }, [message]);

  return (
    <div className="space-y-4">
      <div ref={messageRef} tabIndex={-1} aria-live="polite" className="focus:outline-none">
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
      </div>

      {loadError ? (
        <Alert tone="error">We couldn&apos;t load this list. Refresh the page to try again.</Alert>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted">
          No one is waiting. A student shows up here after using both attempts on a lecture&apos;s quick check question.
        </p>
      ) : (
        <ul role="list" className="divide-y divide-hairline">
          {rows.map((row) => (
            <BlockedRowItem key={`${row.lectureId}:${row.studentId}`} row={row} unlock={unlock} onResult={setMessage} />
          ))}
        </ul>
      )}
    </div>
  );
}

function BlockedRowItem({
  row,
  unlock,
  onResult,
}: {
  row: BlockedRow;
  unlock: (lectureId: string, studentId: string) => Promise<ActionState>;
  onResult: (m: Message) => void;
}) {
  const [pending, start] = useTransition();
  // React types a form action as returning void; the action's ActionState is simply ignored here
  // (with JS, onSubmit below reads it; without JS the page re-renders without this row).
  const bound = unlock.bind(null, row.lectureId, row.studentId) as unknown as () => Promise<void>;

  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="break-words text-[15px] font-medium text-ink">{row.label}</p>
        {row.email && <p className="break-all text-xs text-muted">{row.email}</p>}
        <p className="break-words text-sm text-body">
          Used both attempts on <span className="font-medium">&ldquo;{row.lectureTitle}&rdquo;</span>
        </p>
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <ClockIcon />
          <time dateTime={row.blockedAt}>{row.waited}</time>
        </p>
      </div>

      <details className="group w-full sm:w-72 sm:shrink-0">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center rounded-md border border-hairline bg-canvas px-4 text-sm font-medium text-ink select-none hover:bg-surface-soft focus-visible:focus-ring group-open:border-primary [&::-webkit-details-marker]:hidden">
          <span aria-hidden>Unlock</span>
          <span className="sr-only">Unlock {row.label}</span>
        </summary>
        <div className="mt-2 space-y-3 rounded-md border border-primary bg-canvas p-4">
          <p className="text-sm text-body">
            Let {row.label} open the next lecture after &ldquo;{row.lectureTitle}&rdquo;? Their two attempts stay as they
            are.
          </p>
          <form
            action={bound}
            onSubmit={(e) => {
              // With JS: run the same server action in a transition so the answer can be announced.
              e.preventDefault();
              start(async () => {
                try {
                  onResult(resultMessage(row.label, await unlock(row.lectureId, row.studentId)));
                } catch {
                  onResult({ tone: "error", text: `Couldn\u2019t unlock ${row.label}. Please try again.` });
                }
              });
            }}
          >
            <Button type="submit" className="min-h-11 w-full" disabled={pending} aria-busy={pending}>
              {pending ? "Unlocking…" : "Yes, unlock"}
            </Button>
          </form>
          <p className="text-xs text-muted">To cancel, close this with the Unlock button above.</p>
        </div>
      </details>
    </li>
  );
}
