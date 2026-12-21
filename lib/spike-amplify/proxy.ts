// SPIKE (do not merge). Gate 1 for the spike routes only: is there a session cookie?
// The token carries no app role, so this gate cannot do the role-prefix bounce our proxy.ts
// does today; role checks stay in gates 2 and 3 (they read our users table).
import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "@aws-amplifygen3/auth-js/server";

// With SPIKE_AMPLIFY=1 every request is gated here (session presence only); without it, only spike routes.
export function isSpikePath(pathname: string): boolean {
  return (
    process.env.SPIKE_AMPLIFY === "1" || pathname.startsWith("/api/spike/") || pathname.startsWith("/spike-auth")
  );
}

export function spikeProxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const open =
    pathname === "/api/spike/sign-in" ||
    pathname === "/api/health" ||
    pathname === "/login" ||
    pathname.startsWith("/spike-auth");
  if (open) return NextResponse.next();
  const hasSession = !!getSessionCookie(request.headers.get("cookie") ?? "", {
    baseUrl: `${process.env.AMPLIFY_BACKEND_URL}/auth`,
    secureCookies: process.env.AMPLIFY_BACKEND_URL?.startsWith("https:") ?? false,
  });
  if (!hasSession && !pathname.startsWith("/api/")) {
    return NextResponse.redirect(new URL("/spike-auth", request.url), { headers: { "Cache-Control": "no-store" } });
  }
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
