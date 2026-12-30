import type { RequestAuth } from "@sigilen/server";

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
