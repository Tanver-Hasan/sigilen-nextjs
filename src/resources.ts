import { AuthError, createOrganizationApi, organizationApiAudience, type Grant, type OrganizationApi } from "@sigilen/auth";
import type { ServerAuthClient } from "@sigilen/auth/server";
import { SigilenServerError, type RequestAuth, type SigilenServer } from "@sigilen/server";
import type { Session } from "./session.js";

export type BoundClient = Pick<ServerAuthClient, "getGrant" | "getSnapshot">;
export type FetchWithAuth = (url: string | URL, options: RequestInit & { resource: string; scope?: string }) => Promise<Response>;

export function proofFetch(token: { tokenType: string; fetch?: (url: URL, init?: RequestInit) => Promise<Response> }) {
  if (token.tokenType === "Bearer") return null;
  if (token.tokenType !== "DPoP" || !token.fetch) denied();
  return token.fetch;
}

function denied(): never {
  throw new AuthError("invalid_target", "Resource not permitted.");
}

export function resourceClient(
  server: SigilenServer,
  request: Request,
  session: Session,
  getToken: RequestAuth["getAccessToken"],
  resolve: (() => Promise<BoundClient | null>) | undefined,
  active: () => boolean,
) {
  const { issuer, resources, timeoutMs, fetch } = server.options;
  const organization = session.organization?.id;
  const readOnly = ["GET", "HEAD"].includes(request.method);
  function checkMethod(method = "GET") {
    if (!active()) throw new SigilenServerError("login_required", 401, "Sign in again.");
    if (readOnly && !["GET", "HEAD"].includes(method.toUpperCase())) denied();
  }

  async function boundGrant(resource: string, scope?: string): Promise<Grant> {
    if (!resolve) {
      if (!organization || resources.length !== 1 || resources[0] !== resource) denied();
      const token = await getToken({ resource });
      const send = proofFetch(token);
      if (!send) denied();
      if (scope && !token.scope.split(/\s+/).includes(scope)) throw new AuthError("insufficient_scope", "Missing permission.");
      return {
        audience: resource,
        scope: token.scope,
        expiresAt: token.expiresAt,
        organization: { id: organization },
        accessToken: async () => token.accessToken,
        fetch: (input, init) => send(new URL(input instanceof Request ? input.url : input), init),
      };
    }
    const client = await resolve?.();
    const snapshot = client?.getSnapshot();
    if (!client || snapshot?.status !== "authenticated" || snapshot.user?.sub !== session.user.sub) denied();
    const grant = await client.getGrant({ resource, ...(scope && { scope }), ...(organization && { organization }) });
    if (grant.audience !== resource || grant.organization?.id !== organization) denied();
    if (scope?.split(/\s+/).some((s) => s && !grant.scope.split(/\s+/).includes(s))) {
      throw new AuthError("insufficient_scope", "Missing permission.");
    }
    return grant;
  }

  const fetchWithAuth: FetchWithAuth = async (input, { resource, scope, ...init }) => {
    checkMethod(init.method);
    if (!resources.includes(resource) || !URL.canParse(resource)) denied();
    const base = new URL(resource);
    const url = new URL(input);
    const prefix = base.pathname.replace(/\/$/, "");
    if (
      base.protocol !== "https:" ||
      base.username ||
      base.password ||
      base.search ||
      base.hash ||
      url.origin !== base.origin ||
      url.username ||
      url.password ||
      url.hash ||
      (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) ||
      /%2f|%5c/i.test(url.pathname)
    )
      denied();
    const headers = new Headers(init.headers);
    for (const name of ["authorization", "cookie", "host", "dpop", "proxy-authorization"]) if (headers.has(name)) denied();
    const timeout = AbortSignal.timeout(timeoutMs);
    const options: RequestInit = {
      ...init,
      headers,
      cache: "no-store",
      redirect: "manual",
      credentials: "omit",
      signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    };
    if (resolve) return (await boundGrant(resource, scope)).fetch(url, options);
    const token = await getToken({ resource, ...(scope && { scope }) });
    const send = proofFetch(token);
    if (send) return send(url, options);
    headers.set("authorization", `Bearer ${token.accessToken}`);
    try {
      return await fetch(url, options);
    } catch {
      throw new SigilenServerError("network_error", 503, "Resource unavailable.");
    }
  };

  function organizationApi(): OrganizationApi {
    if (!organization || (!resolve && !("dpopKey" in server.options && server.options.dpopKey))) denied();
    return createOrganizationApi({
      issuer,
      auth: {
        async getGrant(options) {
          if (options?.forceRefresh || options?.organization !== organization) denied();
          const grant = await boundGrant(organizationApiAudience(issuer), options.scope);
          return {
            ...grant,
            fetch(input, init) {
              checkMethod(init?.method);
              return grant.fetch(input, init);
            },
          };
        },
      },
    }).forOrganization(organization);
  }
  return { fetchWithAuth, organizationApi };
}
