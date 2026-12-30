import "server-only";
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
import { snapshot, type Session } from "./session.js";

export type { Session } from "./session.js";

export type SigilenOptions = Omit<SigilenServerOptions, "routes"> & {
  login?: Omit<LoginOptions, "screen" | "returnTo">;
};

export interface ProtectedContext {
  session: Session;
  getAccessToken: RequestAuth["getAccessToken"];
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
  const { login, ...config } = options;
  const server = createSigilenServer({
    scope: "openid profile email",
    onError: (error) => failure(error instanceof SigilenServerError && error.status === 503 ? 503 : 400, "authentication_failed"),
    ...config,
    routes,
  });
  const origin = new URL(server.options.baseUrl).origin;
  if (origin !== server.options.baseUrl) throw new TypeError("baseUrl must be an origin without a path");
  return { server, login, origin };
}

/** Create once per application. Only issuer metadata and configuration are shared across requests. */
export function createSigilen(options?: SigilenOptions) {
  // Next imports route modules at build time, before runtime secrets may be available.
  let configured = options && configure(options);
  const config = () => (configured ??= configure(fromEnv()));

  async function handle(request: Request): Promise<Response> {
    const { server, origin, login } = config();
    const { pathname, searchParams } = new URL(request.url);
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

  function withAuth(handler: (context: ProtectedContext, request: Request) => Response | Promise<Response>) {
    return async (request: Request): Promise<Response> => {
      const { server, origin } = config();
      if (!["GET", "HEAD"].includes(request.method) && request.headers.get("origin") !== origin) {
        return privateResponse(failure(403, "forbidden"));
      }
      const auth = await server.forRequest(request);
      const session = snapshot(auth, server.options.issuer);
      let response: Response;
      try {
        response = session
          ? await handler({ session, getAccessToken: auth.getAccessToken.bind(auth) }, request)
          : failure(401, "login_required");
      } catch (error) {
        if (!(error instanceof SigilenServerError)) throw error;
        response = error.status === 503 ? failure(503, "service_unavailable") : failure(401, "login_required");
      }
      // Preserve every pending cookie, including rotation and invalid-session deletions.
      return privateResponse(auth.commit(response));
    };
  }

  return { handlers: { GET: route, POST: route }, getSession, requireSession, withAuth };
}
