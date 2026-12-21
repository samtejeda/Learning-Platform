"use client";
// SPIKE (do not merge).
import { useMemo, useState } from "react";
import { createClient } from "@aws-amplifygen3/backend-client-js";

export function SpikeAuthClient({ backendUrl, publishableKey }: { backendUrl: string; publishableKey: string }) {
  const backend = useMemo(
    () => createClient(backendUrl, publishableKey, { auth: { sessionStore: "cookie" } }),
    [backendUrl, publishableKey],
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [out, setOut] = useState("");
  const show = (label: string, v: unknown) => setOut(`${label}: ${JSON.stringify(v)}`);

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <input placeholder="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <input placeholder="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <button
        onClick={async () => {
          const r = await backend.auth.signUp.email({ email, password, name: email.split("@")[0], callbackURL: `${location.origin}/spike-auth` });
          show("sign-up", r.error ? { error: r.error.code } : { ok: true, sessionNull: !r.data?.session });
        }}
      >
        Sign up
      </button>
      <button
        onClick={async () => {
          const r = await fetch("/api/spike/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
          show("sign-in (server route)", { status: r.status, body: await r.json() });
        }}
      >
        Sign in (server route copies the cookie)
      </button>
      <button
        onClick={async () => {
          const r = await backend.auth.requestPasswordReset({ email, redirectTo: `${location.origin}/spike-auth` });
          show("reset requested", r.error ? { error: r.error.code } : { ok: true });
        }}
      >
        Email me a reset link
      </button>
      <button
        onClick={async () => {
          const r = await fetch("/api/spike/whoami");
          show("whoami", { status: r.status, body: await r.json() });
        }}
      >
        Who am I (route handler)
      </button>
      <pre style={{ whiteSpace: "pre-wrap" }}>{out}</pre>
    </div>
  );
}
