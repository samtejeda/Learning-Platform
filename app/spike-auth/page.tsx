// SPIKE (do not merge).
import { SpikeAuthClient } from "./client";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <main style={{ maxWidth: 480, margin: "2rem auto", padding: "0 1rem", fontFamily: "sans-serif" }}>
      <h1>Amplify auth spike</h1>
      <SpikeAuthClient
        backendUrl={process.env.AMPLIFY_BACKEND_URL!}
        publishableKey={process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!}
      />
    </main>
  );
}
