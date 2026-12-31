import "server-only";
import { AuthError, hostedAccountUrl, myAccountAudience, type AccountScope, type HostedAccountPage } from "@sigilen/auth";
import {
  createSigilenServer,
  sanitizeReturnTo,
  SigilenServerError,
  type LoginOptions,
  type RequestAuth,
  type SessionStore,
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

export interface SessionMetric {
  readonly operation: "get" | "set" | "delete" | "deleteBy" | "transaction";
  readonly outcome: "success" | "miss" | "error";
  readonly durationMs: number;
}

export type SigilenOptions = Omit<SigilenServerOptions, "routes"> & {
  login?: Omit<LoginOptions, "screen" | "returnTo">;
  accountScopes?: readonly AccountScope[];
  backchannelLogout?: boolean;
  /** Run once with exclusive store access from the first session read through persistence. Never retry work. */
  sessionTransaction?: <T>(work: () => Promise<T>) => Promise<T>;
  /** Best-effort timings for shared store calls and their enclosing transactions. */
  onSessionMetric?: (metric: SessionMetric) => void;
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

class StorageUnavailable extends SigilenServerError {
  constructor() {
    super("service_unavailable", 503, "Session storage unavailable.");
  }
}

// Observers run inline but are never awaited by the request. A failed exporter
// must not interrupt persistence after the issuer has already rotated a grant.
async function notify<T>(observer: (value: T) => void, value: T) {
  try {
    await observer(value);
  } catch {
    return;
  }
}

async function storageOperation<T>(
  observe: SigilenOptions["onSessionMetric"],
  operation: SessionMetric["operation"],
  work: () => Promise<T>,
): Promise<T> {
  const start = observe ? performance.now() : 0;
  let outcome: SessionMetric["outcome"] = "error";
  try {
    const result = await work();
    outcome = operation === "get" && result === null ? "miss" : "success";
    return result;
  } catch {
    // Driver exceptions can include connection strings and SQL parameters.
    throw new StorageUnavailable();
  } finally {
    if (observe) void notify(observe, { operation, outcome, durationMs: performance.now() - start });
  }
}

function protectedStore(store: SessionStore, observe: SigilenOptions["onSessionMetric"]): SessionStore {
  const wrapped: SessionStore = {
    get: (id) => storageOperation(observe, "get", () => store.get(id)),
    set: (id, session, expires) => storageOperation(observe, "set", () => store.set(id, session, expires)),
    delete: (id) => storageOperation(observe, "delete", () => store.delete(id)),
  };
  if (typeof store.deleteBy === "function") {
    wrapped.deleteBy = (criteria) =>
      storageOperation(observe, "deleteBy", () => {
        if (!store.deleteBy) throw new StorageUnavailable();
        return store.deleteBy(criteria);
      });
  }
  return wrapped;
}

function validateSessionPolicy({ session, clientAuth }: SigilenOptions) {
  const keys = typeof session.secret === "string" ? [session.secret] : session.secret;
  const credential = clientAuth.method === "client_secret_basic" ? clientAuth.clientSecret : clientAuth.privateKey;
  if (
    !keys.length ||
    new Set(keys).size !== keys.length ||
    keys.some((key) => typeof key !== "string" || !key.trim() || key === credential)
  ) {
    throw new TypeError("Use distinct, nonblank session secrets separate from client credentials.");
  }
  for (const seconds of [session.rollingSeconds, session.absoluteSeconds]) {
    if (seconds !== undefined && (!Number.isSafeInteger(seconds) || seconds <= 0)) {
      throw new TypeError("Session lifetimes must be positive whole seconds.");
    }
  }
}

function configure(options: SigilenOptions) {
  validateSessionPolicy(options);
  const { login, accountScopes: requested = [], backchannelLogout, sessionTransaction, onSessionMetric, onEvent, ...config } = options;
  if (sessionTransaction !== undefined && (!config.session.store || typeof sessionTransaction !== "function")) {
    throw new TypeError("sessionTransaction requires a function and a shared session store");
  }
  const scopes = accountScopes(requested);
  const scope = config.scope ?? "openid profile email";
  const resources = new Set(config.resources);
  if (scopes.length) resources.add(myAccountAudience(config.issuer));
  const server = createSigilenServer({
    onError: (error) =>
      error instanceof StorageUnavailable
        ? failure(503, "service_unavailable")
        : failure(error instanceof SigilenServerError && error.status === 503 ? 503 : 400, "authentication_failed"),
    ...config,
    ...(onEvent && { onEvent: (event) => void notify(onEvent, event) }),
    session: config.session.store ? { ...config.session, store: protectedStore(config.session.store, onSessionMetric) } : config.session,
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
  async function transaction<T>(work: () => Promise<T>): Promise<T> {
    return sessionTransaction ? storageOperation(onSessionMetric, "transaction", () => sessionTransaction(work)) : work();
  }
  return { server, login, origin, scopes, transaction, coordinated: !!sessionTransaction };
}

type OrganizationRequirement = { organizationId: string; role?: string };

function organizationPolicy(requirement?: OrganizationRequirement): OrganizationRequirement | undefined {
  if (requirement === undefined) return undefined;
  const { organizationId, role } = requirement;
  if (!organizationId?.trim() || (role !== undefined && !role.trim())) {
    throw new TypeError("An organization guard requires a nonblank organizationId and, if provided, a nonblank role.");
  }
  return role === undefined ? { organizationId } : { organizationId, role };
}

function permits(session: Session, organization?: OrganizationRequirement) {
  return (
    !organization ||
    (session.organization?.id === organization.organizationId &&
      (organization.role === undefined || session.organization.roles.includes(organization.role)))
  );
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
    const { server, origin, login, transaction } = config();
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === server.options.routes.backchannelLogout) {
      return request.method === "POST" ? server.backchannelLogout(request) : failure(405, "method_not_allowed");
    }
    if (pathname === routes.logout) {
      if (request.method !== "POST") return failure(405, "method_not_allowed");
      if (request.headers.get("origin") !== origin) return failure(403, "forbidden");
      return transaction(() => server.logout(request, { returnTo: server.options.postLogoutRedirectUri }));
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
    const response = await handle(request).catch(authFailure);
    return privateResponse(new Response(response.body, response));
  }

  /** Read-only: Server Components cannot persist rolling or refreshed cookies. */
  async function getSession(request?: Request): Promise<Session | null> {
    // Signal dynamic rendering before reading runtime-only configuration.
    const source = request?.headers ?? (await headers());
    const { server, origin, transaction } = config();
    const input = request ?? new Request(origin, { headers: { cookie: source.get("cookie") ?? "" } });
    return snapshot(await transaction(() => server.forRequest(input)), server.options.issuer);
  }

  async function requireSession(returnTo = "/"): Promise<Session> {
    const session = await getSession();
    if (!session) redirect(`${routes.login}?returnTo=${encodeURIComponent(sanitizeReturnTo(returnTo))}`);
    return session;
  }

  function withAuth(
    handler: (context: ProtectedContext, request: Request) => Response | Promise<Response>,
    requirement?: OrganizationRequirement,
  ) {
    // Bind the policy at registration, including the recheck after waiting for the session lock.
    const organization = organizationPolicy(requirement);
    return async (request: Request): Promise<Response> => {
      const { server, origin, scopes, transaction, coordinated } = config();
      if (!["GET", "HEAD"].includes(request.method) && request.headers.get("origin") !== origin) {
        return privateResponse(failure(403, "forbidden"));
      }
      let auth: RequestAuth;
      try {
        auth = await transaction(() => server.forRequest(request));
      } catch (error) {
        return privateResponse(authFailure(error));
      }
      const session = snapshot(auth, server.options.issuer);
      const commit = (response: Response) => privateResponse(auth.commit(response));
      if (!session) return commit(failure(401, "login_required"));
      if (!permits(session, organization)) {
        return commit(failure(403, "forbidden"));
      }
      let ended = false;
      const token = checkedToken(auth);
      const sessionRequest = coordinated ? new Request(origin, { headers: { cookie: request.headers.get("cookie") ?? "" } }) : request;
      const getAccessToken: RequestAuth["getAccessToken"] = async (options) => {
        if (ended) throw new SigilenServerError("login_required", 401, "Sign in again.");
        if (!coordinated) return token(options);
        // Never hold the lock across application code. Another replica may have rotated
        // or deleted the session since the handler began, so read again under the lock.
        const outcome = await transaction(async () => {
          const current = await server.forRequest(sessionRequest);
          const latest = snapshot(current, server.options.issuer);
          try {
            if (ended || !latest || latest.user.sub !== session.user.sub) {
              throw new SigilenServerError("login_required", 401, "Sign in again.");
            }
            if (!permits(latest, organization)) throw new SigilenServerError("forbidden", 403, "Access denied.");
            return { current, token: await checkedToken(current)(options) };
          } catch (error) {
            // A refused refresh can delete the session. Commit that deletion before reporting it.
            if (error instanceof SigilenServerError && !(error instanceof StorageUnavailable)) return { current, error };
            throw error;
          }
        });
        if (outcome.current.setCookieHeaders().length) auth = outcome.current;
        if (outcome.error) throw outcome.error;
        return outcome.token;
      };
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
        // Never commit a pending renewal over a session-ending account operation.
        const logout = await transaction(() => server.logout(sessionRequest)).catch(authFailure);
        if (logout.status !== 302) return privateResponse(logout);
        const out = new Response(response.body, response);
        for (const value of logout.headers.getSetCookie()) out.headers.append("set-cookie", value);
        return privateResponse(out);
      }
      return commit(response);
    };
  }

  return { handlers: { GET: route, POST: route }, getSession, requireSession, withAuth, accountUrl };
}
