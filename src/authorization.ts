import { SigilenServerError, type RequestAuth } from "@sigilen/server";
import type { Session } from "./session.js";

const levels = {
  aal1: "urn:verifyx:aal:1",
  aal2: "urn:verifyx:aal:2",
  "aal2-phr": "urn:verifyx:aal:2:phr",
  aal3: "urn:verifyx:aal:3",
};
export type AssuranceLevel = keyof typeof levels;
export interface Permission {
  action: string;
  resource?: { type: string; id: string };
}
export type PermissionCheck = (input: Permission & { session: Session }) => boolean | Promise<boolean>;

/** The PDP credential is server-owned. Never take a subject or service token from the browser. */
export function createAuthZenCheck(options: {
  issuer: string;
  getToken: () => Promise<string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  defaultResource?: { type: string; id: string };
}): PermissionCheck {
  const endpoint = new URL("/access/v1/evaluation", options.issuer);
  if (endpoint.protocol !== "https:" || endpoint.origin !== options.issuer) throw new TypeError("AuthZEN requires an HTTPS issuer origin");
  return async ({ session, action, resource = options.defaultResource }) => {
    if (!resource?.id?.trim() || !resource.type?.trim()) return false;
    const token = await options.getToken();
    if (!token?.trim()) return false;
    const response = await (options.fetch ?? fetch)(endpoint, {
      method: "POST",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        subject: { type: "identity", id: session.user.sub },
        action: { name: action },
        resource: { type: resource.type, id: resource.id },
      }),
    });
    if (response.status !== 200) return false;
    const body: unknown = await response.json();
    return !!body && typeof body === "object" && "decision" in body && body.decision === true;
  };
}
export interface AccessPolicy {
  organizationId?: string;
  role?: string;
  permissions?: readonly string[];
  assuranceLevel?: AssuranceLevel;
  maxAuthenticationAge?: number;
}

export function requestedAcr(level: AssuranceLevel) {
  if (!Object.hasOwn(levels, level)) throw new TypeError("Unsupported assurance level");
  return levels[level];
}

export function bindPolicy(policy: AccessPolicy): AccessPolicy {
  const { organizationId, role, permissions, assuranceLevel, maxAuthenticationAge } = policy;
  if ((organizationId !== undefined && !organizationId.trim()) || (role !== undefined && (!organizationId || !role.trim()))) {
    throw new TypeError("An organization role requires a nonblank organizationId and role.");
  }
  if (permissions !== undefined && (!Array.isArray(permissions) || !permissions.length || permissions.some((p) => !p.trim()))) {
    throw new TypeError("Provide at least one nonblank permission");
  }
  if (assuranceLevel !== undefined) requestedAcr(assuranceLevel);
  if (maxAuthenticationAge !== undefined && (!Number.isSafeInteger(maxAuthenticationAge) || maxAuthenticationAge < 0)) {
    throw new TypeError("maxAuthenticationAge must be a nonnegative integer");
  }
  return { ...policy, ...(permissions && { permissions: [...permissions] }) };
}

export function checkClaims(auth: RequestAuth, session: Session, policy: AccessPolicy) {
  const { organizationId, role, assuranceLevel, maxAuthenticationAge } = policy;
  if (
    (organizationId !== undefined && session.organization?.id !== organizationId) ||
    (role && !session.organization?.roles.includes(role))
  ) {
    throw new SigilenServerError("forbidden", 403, "Access denied.");
  }
  const age = Math.floor(Date.now() / 1000) - (auth.session?.authTime ?? -Infinity);
  const acr = auth.user?.acr;
  const order = Object.values(levels);
  if (
    (maxAuthenticationAge !== undefined && (age < 0 || age > maxAuthenticationAge)) ||
    (assuranceLevel !== undefined && (typeof acr !== "string" || order.indexOf(acr) < order.indexOf(requestedAcr(assuranceLevel))))
  ) {
    throw new SigilenServerError("insufficient_user_authentication", 401, "Stronger authentication required.");
  }
}

export async function allowed(check: PermissionCheck | undefined, session: Session, permission: Permission) {
  if (!check || !permission.action?.trim()) return false;
  try {
    return (await check({ ...permission, session })) === true;
  } catch {
    throw new SigilenServerError("service_unavailable", 503, "Permission service unavailable.");
  }
}

export async function enforce(auth: RequestAuth, session: Session, policy: AccessPolicy, check?: PermissionCheck) {
  checkClaims(auth, session, policy);
  for (const action of policy.permissions ?? []) {
    if (!(await allowed(check, session, { action }))) throw new SigilenServerError("forbidden", 403, "Access denied.");
  }
}
