// SPIKE (do not merge). Route handler that reads the session and our role.
import { NextResponse } from "next/server";
import { getSpikeUser } from "@/lib/spike-amplify/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSpikeUser();
  if (!user) {
    return NextResponse.json(
      { error: { code: "unauthenticated", message: "Please sign in." } },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  // Minimal on purpose: our own id and role, never the auth id or email.
  return NextResponse.json(
    { userId: user.appUserId, role: user.role },
    { headers: { "Cache-Control": "no-store" } },
  );
}
