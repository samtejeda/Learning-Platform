// A stream or progress request can be refused with 403 `{ error: { code:
// "locked" } }` when the lecture became locked while the student was watching
// (a professor un-published the previous lecture, or switched its quick check
// question on). 403 is also used for other refusals (a cross-origin POST), so
// the BODY decides. Pure, so both hooks share it and it can be unit-tested.

export function isLockedBody(json: unknown): boolean {
  if (typeof json !== "object" || json === null) return false;
  const error = (json as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) return false;
  return (error as { code?: unknown }).code === "locked";
}

/** True when the response is the "locked" refusal. Reads the body of a 403 only. */
export async function isLockedResponse(res: Pick<Response, "status" | "json">): Promise<boolean> {
  if (res.status !== 403) return false;
  try {
    return isLockedBody(await res.json());
  } catch {
    return false;
  }
}
