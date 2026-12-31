import { SigilenProvider } from "@sigilen/nextjs/client";
import { connection } from "next/server";
import { sigilen } from "../auth";
import { ApiProbe } from "./probe";

export default async function Home() {
  await connection();
  const demo = process.env.SIGILEN_DEMO === "1";
  const issuer = process.env.SIGILEN_ISSUER;
  if (
    !issuer ||
    !process.env.SIGILEN_BASE_URL ||
    !process.env.SIGILEN_CLIENT_ID ||
    !process.env.SIGILEN_CLIENT_SECRET ||
    !process.env.SIGILEN_SESSION_SECRET
  ) {
    return (
      <section>
        <h1>Connect a tenant</h1>
        <p>
          Fill in <code>example/.env.local</code> using <code>.env.example</code> and restart Next.js.
        </p>
        <p>
          No credentials? Stop this server and run <code>pnpm demo</code> from the SDK directory.
        </p>
      </section>
    );
  }
  const session = await sigilen.getSession();
  return (
    <SigilenProvider session={session}>
      <div className="intro">
        <h1>Session tester</h1>
        <span className="mode">{demo ? "Local test issuer" : new URL(issuer).host}</span>
      </div>
      <section className="session">
        <div>
          <small>Server session</small>
          <h2>{session ? (session.user.name ?? session.user.sub) : "Signed out"}</h2>
          <p>
            {session
              ? [session.user.email, session.organization?.name].filter(Boolean).join(" / ") || "Signed in"
              : demo
                ? "Sign in as Alex Chen. This demo uses a local issuer, not a real account."
                : "Sign in with your Sigilen tenant to start a session."}
          </p>
          <div className="actions">
            {session ? (
              <>
                <form method="post" action="/api/auth/logout">
                  <button type="submit">Sign out</button>
                </form>
                <a href="/account">My Account</a>
              </>
            ) : (
              <>
                <a className="button" href="/api/auth/login">
                  Sign in
                </a>
                {!demo && <a href="/api/auth/signup">Create account</a>}
              </>
            )}
            <a href="/private">Open protected page &rarr;</a>
          </div>
        </div>
        <div className={session ? "dial active" : "dial"} aria-hidden="true">
          <svg viewBox="0 0 180 180">
            <circle cx="90" cy="90" r="84" strokeWidth="6" strokeDasharray="1 5.6" />
            <circle cx="90" cy="90" r="73" />
            <circle className="arc" cx="90" cy="90" r="73" strokeWidth="3" pathLength="100" />
            <path className="shackle" d="M76 84 V70 a14 14 0 0 1 28 0 V84" />
            <rect x="64" y="84" width="52" height="40" rx="8" />
            <path className="key" d="M90 97 l6 7 -6 7 -6 -7Z" />
          </svg>
        </div>
      </section>
      <ApiProbe />
    </SigilenProvider>
  );
}
