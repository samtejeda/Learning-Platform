import type { ActionState } from "@/lib/validation/form";

export type Message = { tone: "success" | "error"; text: string };

/**
 * What the professor reads after the unlock action answers, in the list's live
 * region. An error (including the rate-limit sentence, "Too many attempts. Please
 * try again in N minutes.") is shown whole, after the student's name.
 */
export function resultMessage(label: string, result: ActionState): Message {
  if (result?.error) return { tone: "error", text: `Couldn\u2019t unlock ${label}. ${result.error}` };
  if (result?.success === "Already unlocked.") return { tone: "success", text: `${label} was already unlocked.` };
  if (result?.success === "Unlocked.")
    return { tone: "success", text: `Unlocked ${label}. They can open the next lecture now.` };
  return { tone: "success", text: result?.success ?? "Done." };
}
