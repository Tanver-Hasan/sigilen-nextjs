import "server-only";
import { AuthError, hostedAccountUrl, myAccountAudience, type AccountScope, type HostedAccountPage } from "@sigilen/auth";
import {
  createSigilenServer,
  sanitizeReturnTo,
  SigilenServerError,
  type LoginOptions,
  type RequestAuth,
  type SigilenServerOptions,
} from "@sigilen/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { accountScopes, checkedToken, requestAccount, type ServerAccount } from "./account.js";
import { snapshot, type Session } from "./session.js";

export { ACCOUNT_SCOPES, accountReturnHint, withoutAccountResult, myAccountAudience } from "@sigilen/auth";
export type {
  AccountScope,
  HostedAccountPage,
  AccountProfile,
  AccountSession,
  AuthenticationMethod,
  AccountConsent,
  AccountIdentity,
} from "@sigilen/auth";
export type { ServerAccount } from "./account.js";
export type { SessionStore, StoredSession } from "@sigilen/server";
export type { Session } from "./session.js";

export type SigilenOptions = Omit<SigilenServerOptions, "routes"> & {
  login?: Omit<LoginOptions, "screen" | "returnTo">;
  accountScopes?: readonly AccountScope[];
  backchannelLogout?: boolean;
};

export interface ProtectedContext {
  session: Session;
  getAccessToken: RequestAuth["getAccessToken"];
  account: ServerAccount;
}

const routes = {
  login: "/api/auth/login",
  signup: "/api/auth/signup",
  callback: "/api/auth/callback",
  logout: "/api/auth/logout",
};

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} on the server.`);
  return value;
}

function fromEnv(): SigilenOptions {
  return {
    issuer: env("SIGILEN_ISSUER"),
    clientId: env("SIGILEN_CLIENT_ID"),
    baseUrl: env("SIGILEN_BASE_URL"),
    clientAuth: { method: "client_secret_basic", clientSecret: env("SIGILEN_CLIENT_SECRET") },
    session: { secret: env("SIGILEN_SESSION_SECRET") },
    accountScopes: accountScopes(process.env.SIGILEN_ACCOUNT_SCOPES?.trim().split(/\s+/).filter(Boolean) ?? []),
  };
}

function failure(status: number, error: string) {
  return Response.json({ error, requestId: crypto.randomUUID() }, { status });
}

function privateResponse(response: Response) {
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("referrer-policy", "no-referrer");
  return response;
}

function configure(options: SigilenOptions) {
  const { login, accountScopes: requested = [], backchannelLogout, ...config } = options;
  const scopes = accountScopes(requested);
  const scope = config.scope ?? "openid profile email";
  const resources = new Set(config.resources);
  if (scopes.length) resources.add(myAccountAudience(config.issuer));
  const server = createSigilenServer({
    onError: (error) => failure(error instanceof SigilenServerError && error.status === 503 ? 503 : 400, "authentication_failed"),
    ...config,
    scope: [...new Set([...scope.split(/\s+/), ...scopes])].join(" "),
    resources: [...resources],
    routes: { ...routes, backchannelLogout: backchannelLogout ? "/api/auth/backchannel-logout" : false },
  });
  const origin = new URL(server.options.baseUrl).origin;
  if (origin !== server.options.baseUrl) throw new TypeError("baseUrl must be an origin without a path");
  const logout = new URL(server.options.postLogoutRedirectUri);
  if (logout.origin !== origin || logout.username || logout.password || logout.hash) {
    throw new TypeError("postLogoutRedirectUri must stay on the application origin");
  }
  return { server, login, origin, scopes };
}

function authFailure(error: unknown) {
  if (!(error instanceof SigilenServerError || error instanceof AuthError)) throw error;
  switch (error.code) {
    case "insufficient_user_authentication":
      return failure(401, "insufficient_user_authentication");
    case "invalid_target":
    case "forbidden":
    case "insufficient_scope":
      return failure(403, error.code);
    case "network_error":
    case "service_unavailable":
      return failure(503, "service_unavailable");
    case "invalid_token":
    case "invalid_grant":
    case "login_required":
      return failure(401, "login_required");
    default:
      return error instanceof AuthError ? failure(400, "account_request_failed") : failure(503, "service_unavailable");
  }
}

/** Create once per application. RequestAuth and account clients are never shared. */
export function createSigilen(options?: SigilenOptions) {
  // Next imports route modules at build time, before runtime secrets may be available.
  let configured = options && configure(options);
  const config = () => (configured ??= configure(fromEnv()));

  function accountUrl(page: HostedAccountPage = "home") {
    const { server, origin } = config();
    return hostedAccountUrl(server.options.issuer, page, server.options.clientId, `${origin}/`);
  }

  async function handle(request: Request): Promise<Response> {
    const { server, origin, login } = config();
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === server.options.routes.backchannelLogout) {
      return request.method === "POST" ? server.backchannelLogout(request) : failure(405, "method_not_allowed");
    }
    if (pathname === routes.logout) {
      if (request.method !== "POST") return failure(405, "method_not_allowed");
      if (request.headers.get("origin") !== origin) return failure(403, "forbidden");
      return server.logout(request, { returnTo: server.options.postLogoutRedirectUri });
    }
    if (request.method !== "GET") return failure(405, "method_not_allowed");
    if (pathname === routes.login || pathname === routes.signup) {
      return server.login(request, {
        ...login,
        screen: pathname === routes.signup ? "signup" : "login",
        returnTo: sanitizeReturnTo(searchParams.get("returnTo")),
      });
    }
    if (pathname === routes.callback) return server.callback(request);
    return failure(404, "not_found");
  }

  async function route(request: Request) {
    const response = await handle(request);
    return privateResponse(new Response(response.body, response));
  }

  /** Read-only: Server Components cannot persist rolling or refreshed cookies. */
  async function getSession(request?: Request): Promise<Session | null> {
    // Signal dynamic rendering before reading runtime-only configuration.
    const source = request?.headers ?? (await headers());
    const { server, origin } = config();
    const input = request ?? new Request(origin, { headers: { cookie: source.get("cookie") ?? "" } });
    return snapshot(await server.forRequest(input), server.options.issuer);
  }

  async function requireSession(returnTo = "/"): Promise<Session> {
    const session = await getSession();
    if (!session) redirect(`${routes.login}?returnTo=${encodeURIComponent(sanitizeReturnTo(returnTo))}`);
    return session;
  }

  function withAuth(
    handler: (context: ProtectedContext, request: Request) => Response | Promise<Response>,
    organization?: { organizationId: string; role?: string },
  ) {
    return async (request: Request): Promise<Response> => {
      const { server, origin, scopes } = config();
      if (!["GET", "HEAD"].includes(request.method) && request.headers.get("origin") !== origin) {
        return privateResponse(failure(403, "forbidden"));
      }
      const auth = await server.forRequest(request);
      const session = snapshot(auth, server.options.issuer);
      const commit = (response: Response) => privateResponse(auth.commit(response));
      if (!session) return commit(failure(401, "login_required"));
      if (
        organization &&
        (!session.organization ||
          session.organization.id !== organization.organizationId ||
          (organization.role !== undefined && !session.organization.roles.includes(organization.role)))
      ) {
        return commit(failure(403, "forbidden"));
      }
      let ended = false;
      const getAccessToken = checkedToken(auth);
      const account = requestAccount(server, request, scopes, getAccessToken, () => {
        ended = true;
      });
      let response: Response;
      try {
        response = await handler({ session, getAccessToken, account }, request);
      } catch (error) {
        // Always clear an ended session, even if the application failed to render its response.
        response = ended ? failure(500, "account_request_failed") : authFailure(error);
      }
      if (ended) {
        // Password changes and account deletion terminate the session. Never commit a pending renewal over the deletion.
        const logout = await server.logout(request);
        const out = new Response(response.body, response);
        for (const value of logout.headers.getSetCookie()) out.headers.append("set-cookie", value);
        return privateResponse(out);
      }
      return commit(response);
    };
  }

  return { handlers: { GET: route, POST: route }, getSession, requireSession, withAuth, accountUrl };
}
