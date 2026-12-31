import type { StoredSession } from "@sigilen/server";
import type { Session } from "./session.js";

/** Test data for store contracts, not a sign-in or a signed browser cookie. */
export function sessionFixture({ issuer, sub }: { issuer: string; sub: string }): StoredSession {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: crypto.randomUUID(),
    sub,
    user: { iss: issuer, sub },
    createdAt: now,
    lastActiveAt: now,
    authTime: now,
    accessTokens: [],
    idToken: null,
    refreshToken: null,
    resources: [],
    oidcSid: null,
    scope: "openid",
  };
}

export function sessionSnapshot(sub: string, organization: Session["organization"] = null): Session {
  return { user: { sub, name: null, email: null }, organization, expiresAt: Math.floor(Date.now() / 1000) + 3600 };
}
