import "server-only";
import {
  AuthError,
  hostedAccountUrl,
  myAccountAudience,
  ORGANIZATION_SECTIONS,
  type AccountScope,
  type HostedAccountPage,
  type OrganizationApi,
  type OrganizationPortalSection,
} from "@sigilen/auth";
import {
  createSigilenServer,
  sanitizeReturnTo,
  SigilenServerError,
  type LoginOptions as CoreLoginOptions,
  type RequestAuth,
  type SessionStore,
  type SigilenServerOptions,
} from "@sigilen/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { accountScopes, checkedToken, requestAccount, type ServerAccount } from "./account.js";
import {
  allowed,
  bindPolicy,
  checkClaims,
  enforce,
  requestedAcr,
  type AccessPolicy,
  type AssuranceLevel,
  type Permission,
  type PermissionCheck,
} from "./authorization.js";
import { resourceClient, type BoundClient, type FetchWithAuth } from "./resources.js";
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
export type { AccessPolicy, AssuranceLevel, Permission, PermissionCheck } from "./authorization.js";
export { createAuthZenCheck } from "./authorization.js";
export type { BoundClient, FetchWithAuth } from "./resources.js";
export type AuthorizationDetail = { readonly type: string; readonly [field: string]: unknown };
export type LoginOptions = CoreLoginOptions & { authorizationDetails?: readonly AuthorizationDetail[] };
export type GrantApi = ReturnType<typeof createSigilenServer> extends { grants: infer G } ? G : unknown;
export type { OrganizationApi, OrganizationPortalSection } from "@sigilen/auth";

export interface Membership {
  id: string;
  name: string;
}

export interface SessionMetric {
  readonly operation: "get" | "set" | "delete" | "deleteBy" | "transaction";
  readonly outcome: "success" | "miss" | "error";
  readonly durationMs: number;
}

export type SigilenOptions = Omit<SigilenServerOptions, "routes"> & {
  dpopKey?: CryptoKeyPair;
  jar?: { key: CryptoKey; kid: string };
  responseMode?: "query" | "query.jwt" | "form_post.jwt";
  login?: Omit<LoginOptions, "screen" | "returnTo">;
  checkPermission?: PermissionCheck;
  listOrganizations?: (session: Session) => Promise<readonly Membership[]>;
  /** Supply an existing server-side DPoP client bound to this issuer, session and user. Never falls back to bearer. */
  boundClient?: (session: Session, request: Request) => Promise<BoundClient | null>;
  accountScopes?: readonly AccountScope[];
  backchannelLogout?: boolean;
  /** Run once with exclusive store access from the first session read through persistence. Never retry work. */
  sessionTransaction?: <T>(work: () => Promise<T>) => Promise<T>;
  /** Best-effort timings for shared store calls and their enclosing transactions. */
  onSessionMetric?: (metric: SessionMetric) => void;
};

export interface ProtectedContext {
  session: Session;
  can: (permission: Permission) => Promise<boolean>;
  fetchWithAuth: FetchWithAuth;
  organizationApi: () => OrganizationApi;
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

function advanced(server: ReturnType<typeof createSigilenServer>): GrantApi {
  if (!("grants" in server) || !server.grants) throw new TypeError("This option requires the advanced authorization server SDK.");
  return server.grants as GrantApi;
}

function configure(options: SigilenOptions) {
  validateSessionPolicy(options);
  const {
    login,
    accountScopes: requested = [],
    backchannelLogout,
    sessionTransaction,
    onSessionMetric,
    onEvent,
    checkPermission,
    listOrganizations,
    boundClient,
    ...config
  } = options;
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
  if (config.dpopKey || config.jar || (config.responseMode && config.responseMode !== "query") || login?.authorizationDetails !== undefined)
    advanced(server);
  if (config.dpopKey && boundClient) throw new TypeError("Choose either native DPoP or an external bound client.");
  const origin = new URL(server.options.baseUrl).origin;
  if (origin !== server.options.baseUrl) throw new TypeError("baseUrl must be an origin without a path");
  const logout = new URL(server.options.postLogoutRedirectUri);
  if (logout.origin !== origin || logout.username || logout.password || logout.hash) {
    throw new TypeError("postLogoutRedirectUri must stay on the application origin");
  }
  async function transaction<T>(work: () => Promise<T>): Promise<T> {
    return sessionTransaction ? storageOperation(onSessionMetric, "transaction", () => sessionTransaction(work)) : work();
  }
  return {
    server,
    login,
    origin,
    scopes,
    transaction,
    checkPermission,
    listOrganizations,
    boundClient,
    coordinated: !!sessionTransaction,
    formPost: config.responseMode === "form_post.jwt",
  };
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

  /** Accept only the original issuer's invitation link. Do not copy its token into the app's return path. */
  function acceptInvitation(link: string) {
    const url = new URL(link);
    const issuer = config().server.options.issuer;
    if (
      url.origin !== issuer ||
      url.username ||
      url.password ||
      url.pathname !== "/accept-invitation" ||
      url.hash ||
      url.searchParams.size !== 1 ||
      !url.searchParams.get("token")
    )
      throw new TypeError("Invalid hosted invitation");
    return privateResponse(new Response(null, { status: 303, headers: { location: url.href } }));
  }

  function organizationPortalUrl(input: { organizationId: string; section?: OrganizationPortalSection; returnTo?: string }) {
    const { server, origin } = config();
    const { organizationId, section = "overview", returnTo } = input;
    if (!organizationId.trim() || (section !== "overview" && !ORGANIZATION_SECTIONS.includes(section)))
      throw new TypeError("Invalid portal destination");
    const url = new URL("/org-portal/go", server.options.issuer);
    url.searchParams.set("organization", organizationId);
    url.searchParams.set("section", section);
    if (returnTo !== undefined) {
      const target = new URL(returnTo, origin);
      if (target.protocol !== "https:" || target.origin !== origin || sanitizeReturnTo(returnTo) !== returnTo)
        throw new TypeError("Invalid portal return path");
      url.searchParams.set("return_to", target.href);
    }
    return url.href;
  }

  async function authorize(request: Request, input: LoginOptions = {}) {
    const { origin, server, login } = config();
    if (input.authorizationDetails !== undefined) advanced(server);
    if (!["GET", "POST"].includes(request.method)) return privateResponse(failure(405, "method_not_allowed"));
    if (request.method === "POST" && request.headers.get("origin") !== origin) return privateResponse(failure(403, "forbidden"));
    const response = await server.login(request, { ...login, ...input, returnTo: sanitizeReturnTo(input.returnTo) }).catch(authFailure);
    return privateResponse(new Response(response.body, response));
  }

  function stepUp(
    request: Request,
    { assuranceLevel, maxAge = 0, returnTo = "/" }: { assuranceLevel: AssuranceLevel; maxAge?: number; returnTo?: string },
  ) {
    bindPolicy({ maxAuthenticationAge: maxAge });
    return authorize(request, { prompt: "login", maxAge, returnTo, acrValues: [requestedAcr(assuranceLevel)] });
  }

  async function handle(request: Request): Promise<Response> {
    const { server, origin, login, transaction } = config();
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === routes.callback && config().formPost) {
      return request.method === "POST" ? server.callback(request) : failure(405, "method_not_allowed");
    }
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
  async function readSession(request?: Request, policy?: AccessPolicy): Promise<Session | null> {
    // Signal dynamic rendering before reading runtime-only configuration.
    const source = request?.headers ?? (await headers());
    const { server, origin, transaction, checkPermission } = config();
    const input = request ?? new Request(origin, { headers: { cookie: source.get("cookie") ?? "" } });
    const auth = await transaction(() => server.forRequest(input));
    const session = snapshot(auth, server.options.issuer);
    if (session && policy) await enforce(auth, session, policy, checkPermission);
    return session;
  }

  function getSession(request?: Request) {
    return readSession(request);
  }

  async function requireSession(input: string | (AccessPolicy & { returnTo?: string }) = "/"): Promise<Session> {
    const returnTo = typeof input === "string" ? input : input.returnTo;
    const session = await readSession(undefined, typeof input === "string" ? undefined : bindPolicy(input));
    if (!session) redirect(`${routes.login}?returnTo=${encodeURIComponent(sanitizeReturnTo(returnTo))}`);
    return session;
  }

  async function can(permission: Permission, request?: Request) {
    const session = await getSession(request);
    return session !== null && allowed(config().checkPermission, session, permission);
  }

  function withAction<Args extends unknown[], Result>(
    handler: (session: Session, ...args: Args) => Promise<Result>,
    policy: AccessPolicy = {},
  ) {
    const requirement = bindPolicy(policy);
    return async (...args: Args) => {
      const source = await headers();
      const { origin } = config();
      if (source.get("origin") !== origin) throw new SigilenServerError("forbidden", 403, "Access denied.");
      const session = await readSession(new Request(origin, { headers: source }), requirement);
      if (!session) throw new SigilenServerError("login_required", 401, "Sign in again.");
      return handler(session, ...args);
    };
  }

  async function list(request?: Request) {
    const session = await getSession(request);
    if (!session) throw new SigilenServerError("login_required", 401, "Sign in again.");
    const { listOrganizations } = config();
    if (!listOrganizations) throw new TypeError("Provide listOrganizations to resolve current memberships.");
    return (await listOrganizations(session)).map(({ id, name }) => ({ id, name }));
  }

  async function switchOrganization(request: Request, { organizationId, returnTo = "/" }: { organizationId: string; returnTo?: string }) {
    if (request.method !== "POST") return privateResponse(failure(405, "method_not_allowed"));
    if (request.headers.get("origin") !== config().origin) return privateResponse(failure(403, "forbidden"));
    try {
      if (!(await list(request)).some(({ id }) => id === organizationId)) return privateResponse(failure(403, "forbidden"));
      return await authorize(request, { organization: organizationId, returnTo });
    } catch (error) {
      return privateResponse(authFailure(error));
    }
  }

  function withAuth(
    handler: (context: ProtectedContext, request: Request) => Response | Promise<Response>,
    requirement: AccessPolicy = {},
  ) {
    // Bind the policy at registration, including the recheck after waiting for the session lock.
    const policy = bindPolicy(requirement);
    return async (request: Request): Promise<Response> => {
      const { server, origin, scopes, transaction, coordinated, checkPermission, boundClient } = config();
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
      try {
        await enforce(auth, session, policy, checkPermission);
      } catch (error) {
        return commit(authFailure(error));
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
            if (latest.organization?.id !== session.organization?.id) throw new SigilenServerError("forbidden", 403, "Access denied.");
            checkClaims(current, latest, policy);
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
        const client = resourceClient(
          server,
          request,
          session,
          getAccessToken,
          boundClient && (() => boundClient(session, request)),
          () => !ended,
        );
        response = await handler(
          { session, getAccessToken, account, ...client, can: (permission) => allowed(checkPermission, session, permission) },
          request,
        );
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

  return {
    grants: () => advanced(config().server),
    handlers: { GET: route, POST: route },
    getSession,
    requireSession,
    withAuth,
    withAction,
    can,
    authorize,
    stepUp,
    accountUrl,
    organizationPortalUrl,
    organizations: { list, switch: switchOrganization, acceptInvitation },
  };
}
