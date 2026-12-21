// SPIKE (do not merge). Server-side sign-in per the Amplify docs: post credentials to the
// backend, then copy its session cookie onto OUR response so server code can read it.
import { NextResponse, type NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { email?: string; password?: string } | null;
  if (!body?.email || !body.password) {
    return NextResponse.json({ error: { code: "invalid_input" } }, { status: 400 });
  }
  const backend = process.env.AMPLIFY_BACKEND_URL!;
  const res = await fetch(`${backend}/auth/sign-in/email`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!,
      origin: request.nextUrl.origin,
    },
    body: JSON.stringify({ email: body.email, password: body.password }),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { code?: string };
    return NextResponse.json({ error: { code: j.code ?? "sign_in_failed" } }, { status: 401 });
  }
  const out = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  // Docs rules: name from the response; the copy that has a value; decoded; HttpOnly, Path=/, SameSite=Lax,
  // Secure for __Host-/__Secure- names, Max-Age from the response.
  for (const raw of res.headers.getSetCookie()) {
    const [pair, ...attrs] = raw.split(";").map((s) => s.trim());
    const eq = pair.indexOf("=");
    const name = pair.slice(0, eq);
    const value = decodeURIComponent(pair.slice(eq + 1));
    if (!name.includes("session_token") || !value) continue;
    const maxAge = attrs.find((a) => a.toLowerCase().startsWith("max-age="))?.split("=")[1];
    out.cookies.set(name, value, {
      httpOnly: true,
      path: "/",
      sameSite: "lax",
      secure: name.startsWith("__Host-") || name.startsWith("__Secure-"),
      ...(maxAge ? { maxAge: Number(maxAge) } : {}),
    });
  }
  return out;
}
