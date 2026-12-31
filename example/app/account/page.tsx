import { SigilenProvider } from "@sigilen/nextjs/client";
import type { HostedAccountPage } from "@sigilen/nextjs/server";
import { sigilen } from "../../auth";
import { ApiProbe } from "../probe";

const pages: [HostedAccountPage, string][] = [
  ["profile", "Profile"],
  ["email", "Email"],
  ["phone", "Phone"],
  ["security", "Security & MFA"],
  ["passkey", "Passkeys"],
  ["password", "Password"],
  ["sessions", "Sessions"],
  ["apps", "Connected apps"],
];

export default async function AccountPage() {
  const session = await sigilen.requireSession("/account");
  const demo = process.env.SIGILEN_DEMO === "1";
  const scopes = process.env.SIGILEN_ACCOUNT_SCOPES?.split(/\s+/);
  return (
    <SigilenProvider session={session}>
      <div className="intro">
        <h1>My Account</h1>
        <a href="/">Back to session tester</a>
      </div>
      <section>
        <small>{demo ? "Read-only demo" : "Hosted by Sigilen"}</small>
        <h2>{session.user.name ?? session.user.sub}</h2>
        <p>
          {demo
            ? "These links open the local test issuer. No real account changes are made."
            : "Manage your profile, sign-in methods and active sessions on your tenant's account pages."}
        </p>
        <nav className="account-links" aria-label="Hosted account pages">
          {pages.map(([page, title]) => (
            <a key={page} href={sigilen.accountUrl(page)}>
              {title} &rarr;
            </a>
          ))}
        </nav>
      </section>
      {scopes?.includes("account:profile:read") ? (
        <ApiProbe endpoint="/api/account" />
      ) : (
        <p>
          To test the profile API, grant <code>account:profile:read</code> and set <code>SIGILEN_ACCOUNT_SCOPES</code> before signing in.
        </p>
      )}
    </SigilenProvider>
  );
}
