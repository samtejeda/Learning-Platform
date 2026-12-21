// SPIKE (do not merge). Gate 1 for the spike routes only: is there a session cookie?
// The token carries no app role, so this gate cannot do the role-prefix bounce our proxy.ts
// does today; role checks stay in gates 2 and 3 (they read our users table).
import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "@aws-amplifygen3/auth-js/server";

export function isSpikePath(pathname: string): boolean {
  return pathname.startsWith("/api/spike/") || pathname.startsWith("/spike-auth");
}

export function spikeProxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const open = pathname === "/api/spike/sign-in" || pathname.startsWith("/spike-auth");
  if (open) return NextResponse.next();
  const hasSession = !!getSessionCookie(request.headers.get("cookie") ?? "", {
    baseUrl: `${process.env.AMPLIFY_BACKEND_URL}/auth`,
    secureCookies: process.env.AMPLIFY_BACKEND_URL?.startsWith("https:") ?? false,
  });
  if (!hasSession) {
    return NextResponse.json(
      { error: { code: "unauthenticated", message: "Please sign in." } },
      { status: 401, headers: { "Cache-Control": "no-store", "x-spike-gate": "proxy" } },
    );
  }
  const res = NextResponse.next();
  res.headers.set("x-spike-gate", "proxy-session-present");
  return res;
}
