import type { RequestAuth, StoredSession } from "@sigilen/server";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validSession(data: unknown, id: string, issuer: string): data is StoredSession {
  return (
    record(data) &&
    data.id === id &&
    typeof data.sub === "string" &&
    record(data.user) &&
    data.user.iss === issuer &&
    data.user.sub === data.sub &&
    (data.idToken === null || typeof data.idToken === "string") &&
    (data.refreshToken === null || typeof data.refreshToken === "string") &&
    (data.oidcSid === null || typeof data.oidcSid === "string") &&
    (data.authTime === null || Number.isFinite(data.authTime)) &&
    Number.isFinite(data.createdAt) &&
    Number.isFinite(data.lastActiveAt) &&
    typeof data.scope === "string" &&
    Array.isArray(data.resources) &&
    data.resources.every((r) => typeof r === "string") &&
    Array.isArray(data.accessTokens) &&
    data.accessTokens.every(
      (t: unknown) =>
        record(t) &&
        typeof t.audience === "string" &&
        typeof t.token === "string" &&
        typeof t.scope === "string" &&
        Number.isFinite(t.expiresAt),
    )
  );
}

/** The only session shape intended to cross the Server Component boundary. */
export interface Session {
  readonly user: {
    readonly sub: string;
    readonly name: string | null;
    readonly email: string | null;
  };
  readonly organization: NonNullable<RequestAuth["session"]>["organization"];
  readonly expiresAt: number;
}

export function snapshot(auth: RequestAuth, issuer: string): Session | null {
  const { user, session } = auth;
  if (!session || !user || user.iss !== issuer || typeof user.sub !== "string" || !user.sub) return null;
  return {
    user: {
      sub: user.sub,
      name: typeof user.name === "string" ? user.name : null,
      email: typeof user.email === "string" ? user.email : null,
    },
    organization: session.organization,
    expiresAt: session.expiresAt,
  };
}
