"use client";

import { useAuth } from "@sigilen/nextjs/client";
import { useState } from "react";

export function ApiProbe({ endpoint = "/api/me" }: { endpoint?: "/api/me" | "/api/account" }) {
  const { isAuthenticated } = useAuth();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ status: number; body: string } | null>(null);
  const expected = isAuthenticated ? 200 : 401;
  async function run() {
    setPending(true);
    try {
      const response = await fetch(endpoint, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
      setResult({ status: response.status, body: JSON.stringify(await response.json(), null, 2) });
    } catch {
      setResult({ status: 0, body: "No JSON response. Check the server and try again." });
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="probe">
      <div>
        <small>Protected API</small>
        <h2>
          <code>GET {endpoint}</code>
        </h2>
        <p>
          {endpoint === "/api/account"
            ? "Read the latest profile from Sigilen, not the saved sign-in details."
            : isAuthenticated
              ? "Your session should return 200 and your subject ID."
              : "Without a session, expect 401. Sign in and run the same request again."}
        </p>
        <button type="button" disabled={pending} onClick={run}>
          {pending ? "Sending..." : "Send request"}
        </button>
      </div>
      <output aria-live="polite">
        <small>
          Response{" "}
          {result && !pending && <strong className={result.status === expected ? "ok" : "error"}>{result.status || "Error"}</strong>}
        </small>
        <pre>{pending ? `Waiting for ${endpoint}...` : (result?.body ?? "No request sent yet.")}</pre>
        {!pending && result?.status === 403 && endpoint === "/api/account" ? (
          <p>Check the My Account grant and sign in again.</p>
        ) : (
          !pending && result && result.status > 0 && result.status !== expected && <a href="/">Session changed? Reload</a>
        )}
      </output>
    </section>
  );
}
