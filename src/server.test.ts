import { MemorySessionStore } from "@sigilen/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { startIssuer } from "../test/issuer.mjs";
import {
  accountReturnHint,
  createAuthZenCheck,
  createSigilen,
  withoutAccountResult,
  type AccountScope,
  type ServerAccount,
  type SessionMetric,
  type SigilenOptions,
} from "./server.js";

vi.mock("server-only", () => ({}));
const incoming = vi.hoisted(() => new Headers());
vi.mock("next/headers", () => ({ headers: async () => incoming }));

const baseUrl = "https://app.example.test";
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
  incoming.delete("cookie");
});

function cookie(response: Response) {
  return response.headers
    .getSetCookie()
    .filter((c) => !c.includes("Max-Age=0"))
    .map((c) => c.split(";")[0])
    .join("; ");
}

async function setup(opts?: Parameters<typeof startIssuer>[1], overrides: Partial<SigilenOptions> = {}) {
  const { issuer, clientId, clientSecret, secret, close, logoutToken } = await startIssuer(baseUrl, opts);
  cleanup.push(close);
  const options = {
    issuer,
    baseUrl,
    clientId,
    session: { secret },
    clientAuth: { method: "client_secret_basic" as const, clientSecret },
    login: { organization: "org_demo" },
    ...overrides,
  };
  const sdk = createSigilen(options);
  async function login(returnTo = "/private?tab=1", action = "login") {
    const start = await sdk.handlers.GET(new Request(`${baseUrl}/api/auth/${action}?returnTo=${encodeURIComponent(returnTo)}`));
    expect(start.status).toBe(302);
    expect(start.headers.get("cache-control")).toContain("no-store");
    const url = new URL(start.headers.get("location") ?? "");
    expect(url.searchParams.get("organization")).toBe("org_demo");
    expect(url.searchParams.get("screen_hint")).toBe(action === "signup" ? "signup" : null);
    const redirect = await fetch(url, { redirect: "manual" });
    const callback = new URL(redirect.headers.get("location") ?? "");
    return { callback, headers: { cookie: cookie(start) } };
  }
  async function signIn(returnTo?: string, action?: string) {
    const { callback, headers } = await login(returnTo, action);
    return sdk.handlers.GET(new Request(callback, { headers }));
  }
  return { sdk, options, login, signIn, logoutToken };
}

function authenticated(response: Response, method = "GET", origin = baseUrl) {
  return new Request(`${baseUrl}/api/example`, { method, headers: { cookie: cookie(response), origin } });
}

function accountFetch(reply: (url: URL, init: RequestInit) => Response): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname.startsWith("/me/")) return reply(url, init ?? {});
    return fetch(input, init);
  };
}

describe("App Router adapter", () => {
  it.each([
    ["automatic", true, false, undefined, "push"],
    ["issuer requires", true, true, false, "push"],
    ["opt out", true, false, false, "query"],
    ["unadvertised", false, false, undefined, "query"],
    ["required without endpoint", false, false, true, "refuse"],
    ["push refused", true, false, true, "refuse"],
  ] as const)("SV-01 PAR: %s", async (_, advertised, required, usePar, outcome) => {
    const { options } = await setup();
    const pushes: URLSearchParams[] = [];
    const sdk = createSigilen({
      ...options,
      ...(usePar !== undefined && { usePar }),
      async fetch(input, init) {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.pathname === "/oauth/par") {
          expect(init?.method).toBe("POST");
          expect(new Headers(init?.headers).has("authorization")).toBe(true);
          pushes.push(new URLSearchParams(String(init?.body)));
          if (outcome === "refuse") return Response.json({ error: "invalid_request" }, { status: 400 });
          return Response.json({ request_uri: "urn:ietf:params:oauth:request_uri:fixture", expires_in: 90 }, { status: 201 });
        }
        const metadata = await (await fetch(url, init)).json();
        return Response.json({
          ...metadata,
          ...(advertised && { pushed_authorization_request_endpoint: `${options.issuer}/oauth/par` }),
          require_pushed_authorization_requests: required,
        });
      },
    });
    const response = await sdk.handlers.GET(new Request(`${baseUrl}/api/auth/login`));
    expect(pushes).toHaveLength(advertised && outcome !== "query" ? 1 : 0);
    if (outcome === "refuse") {
      expect(response.status).toBe(400);
      expect(response.headers.has("location")).toBe(false);
      return;
    }
    const query = new URL(response.headers.get("location") ?? "").searchParams;
    if (outcome === "push") expect([...query.keys()].sort()).toEqual(["client_id", "request_uri"]);
    const params = pushes[0] ?? query;
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("redirect_uri")).toBe(`${baseUrl}/api/auth/callback`);
    expect(params.get("state")).toBeTruthy();
  });

  it("SV-18 does not silently ignore an unsupported protocol on the pinned alpha", async () => {
    const { options, sdk } = await setup();
    expect(() => createSigilen({ ...options, responseMode: "query.jwt" })).toThrow("server SDK");
    expect(() => sdk.grants()).toThrow("server SDK");
    await expect(sdk.authorize(new Request(baseUrl), { authorizationDetails: [{ type: "orders" }] })).rejects.toThrow("server SDK");
  });

  it("SV-01 starts a request-scoped step-up without changing other logins", async () => {
    const { sdk, login } = await setup();
    const start = await sdk.stepUp(new Request(`${baseUrl}/reauth`, { method: "POST", headers: { origin: baseUrl } }), {
      assuranceLevel: "aal2",
      maxAge: 120,
      returnTo: "/orders",
    });
    const params = new URL(start.headers.get("location") ?? "").searchParams;
    expect(params.get("acr_values")).toBe("urn:verifyx:aal:2");
    expect(params.get("max_age")).toBe("120");
    expect(params.get("prompt")).toBe("login");
    expect(start.headers.getSetCookie()).toHaveLength(1);
    expect(start.headers.get("cache-control")).toContain("no-store");
    expect((await sdk.authorize(new Request(baseUrl, { method: "POST" }), {})).status).toBe(403);
    await login();
  });

  it("SV-14 uses a live membership list for switching and hosted admin links", async () => {
    const { sdk, signIn } = await setup({}, { listOrganizations: async () => [{ id: "org_other", name: "Example" }] });
    const login = await signIn();
    expect(await sdk.organizations.list(authenticated(login))).toEqual([{ id: "org_other", name: "Example" }]);
    expect((await sdk.organizations.switch(authenticated(login, "POST"), { organizationId: "unknown" })).status).toBe(403);
    const start = await sdk.organizations.switch(authenticated(login, "POST"), { organizationId: "org_other" });
    expect(new URL(start.headers.get("location") ?? "").searchParams.get("organization")).toBe("org_other");
    const portal = new URL(sdk.organizationPortalUrl({ organizationId: "org_demo", section: "sso", returnTo: "/settings" }));
    expect(portal.pathname).toBe("/org-portal/go");
    expect(portal.searchParams.get("return_to")).toBe(`${baseUrl}/settings`);
    expect(() => sdk.organizationPortalUrl({ organizationId: "org_demo", returnTo: "//other.test" })).toThrow();
  });

  it("SV-14 checks verified assurance and live permissions on routes and actions without enlarging the public snapshot", async () => {
    const decide = vi.fn(async () => true);
    const { sdk, signIn } = await setup({ acr: "urn:verifyx:aal:2", signedInSecondsAgo: 60 }, { checkPermission: decide });
    const login = await signIn();
    const request = authenticated(login);
    const policy = { assuranceLevel: "aal2", maxAuthenticationAge: 300, permissions: ["invoices:read"] } as const;
    const handler = vi.fn(() => new Response(null, { status: 204 }));
    expect((await sdk.withAuth(handler, { ...policy, maxAuthenticationAge: 10 })(request)).status).toBe(401);
    expect((await sdk.withAuth(handler, { assuranceLevel: "aal3" })(request)).status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
    expect((await sdk.withAuth(handler, policy)(request)).status).toBe(204);
    expect(await sdk.can({ action: "invoices:read", resource: { type: "invoice", id: "1" } }, request)).toBe(true);
    expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({
        session: expect.objectContaining({ user: expect.objectContaining({ sub: "demo-user" }) }),
        action: "invoices:read",
        resource: { id: "1", type: "invoice" },
      }),
    );
    incoming.set("cookie", cookie(login));
    incoming.set("origin", baseUrl);
    try {
      const action = sdk.withAction(async (session, n: number) => [session.user.sub, n], policy);
      expect(await action(4)).toEqual(["demo-user", 4]);
      decide.mockResolvedValue(false);
      await expect(action(5)).rejects.toMatchObject({ code: "forbidden" });
      expect((await sdk.withAuth(handler, policy)(request)).status).toBe(403);
    } finally {
      incoming.delete("origin");
    }
    expect(await sdk.getSession(request)).not.toHaveProperty("acr");
  });

  it("SV-14 denies missing assurance or a missing permission evaluator", async () => {
    const { sdk, signIn } = await setup();
    const request = authenticated(await signIn());
    const handler = vi.fn(() => new Response());
    expect((await sdk.withAuth(handler, { assuranceLevel: "aal1" })(request)).status).toBe(401);
    expect((await sdk.withAuth(handler, { permissions: ["billing:read"] })(request)).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it("SV-14 evaluates AuthZEN using the session subject, not the supplied resource owner", async () => {
    const checkPermission = createAuthZenCheck({
      issuer: "https://issuer.example.test",
      getToken: async () => "test-service",
      async fetch(input, init) {
        const sent = new Request(input, init);
        expect(sent.url).toBe("https://issuer.example.test/access/v1/evaluation");
        expect(sent.redirect).toBe("manual");
        expect(await sent.json()).toEqual({
          subject: { type: "identity", id: "demo-user" },
          action: { name: "read" },
          resource: { type: "invoice", id: "7" },
        });
        return Response.json({ decision: true });
      },
    });
    const { sdk, signIn } = await setup({}, { checkPermission });
    const request = authenticated(await signIn());
    expect(await sdk.can({ action: "read", resource: { type: "invoice", id: "7" } }, request)).toBe(true);
    expect(await sdk.can({ action: "read" }, request)).toBe(false);
  });

  it("SV-14 routes organization administration through the matching server grant only", async () => {
    let subject = "demo-user";
    const send = vi.fn(async () => Response.json({ roles: [] }));
    const { options, signIn } = await setup();
    const { issuer } = options;
    const getGrant = vi.fn(async () => ({
      audience: `${issuer}/org/`,
      scope: "org:roles:read",
      organization: { id: "org_demo" },
      expiresAt: Date.now() / 1000 + 3600,
      accessToken: async () => {
        throw Error("Do not extract the token");
      },
      fetch: send,
    }));
    const sdk = createSigilen({
      ...options,
      boundClient: async () => ({
        getSnapshot: () => ({ status: "authenticated", user: { sub: subject }, error: null }),
        getGrant,
      }),
    });
    const request = authenticated(await signIn());
    const route = sdk.withAuth(async ({ organizationApi }) => Response.json(await organizationApi().listRoles()));
    expect(await (await route(request)).json()).toEqual([]);
    expect(getGrant).toHaveBeenCalledWith({ organization: "org_demo", resource: `${issuer}/org/`, scope: "org:roles:read" });
    subject = "another-user";
    expect((await route(request)).status).toBe(403);
    expect(send).toHaveBeenCalledTimes(1);
    expect(sdk.organizations.acceptInvitation(`${issuer}/accept-invitation?token=fixture`).status).toBe(303);
    expect(() => sdk.organizations.acceptInvitation("https://other.example.test/accept-invitation?token=fixture")).toThrow(
      "Invalid hosted invitation",
    );
  });

  it("SV-10 limits authenticated calls to the registered resource and preserves rotation", async () => {
    const resource = "https://api.example.test/orders/";
    const calls: Request[] = [];
    const { sdk, signIn } = await setup(
      { expiresIn: 1 },
      {
        scope: "openid orders:read offline_access",
        resources: [resource],
        async fetch(input, init) {
          const req = new Request(input, init);
          if (req.url.startsWith(resource)) {
            calls.push(req);
            return Response.json({ ok: true });
          }
          return fetch(req);
        },
      },
    );
    const request = authenticated(await signIn());
    const call = (url: string) => sdk.withAuth(({ fetchWithAuth }) => fetchWithAuth(url, { resource, scope: "orders:read" }))(request);
    for (const url of ["https://other.test/", `${resource}../admin`, "https://api.example.test/orders-2"]) {
      expect((await call(url)).status).toBe(403);
    }
    expect(calls).toHaveLength(0);
    const response = await call(`${resource}123`);
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().length).toBeGreaterThan(0);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer test-renewed");
    expect(calls[0]?.headers.has("cookie")).toBe(false);
    expect(calls[0]?.redirect).toBe("manual");
  });

  it("completes PKCE and projects only public identity fields into Server Components", async () => {
    const { sdk, signIn, options } = await setup();
    const response = await signIn();
    expect(response.headers.get("location")).toBe("/private?tab=1");
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(response.headers.getSetCookie().at(-1)).toMatch(/HttpOnly/);
    expect(response.headers.getSetCookie().at(-1)).toMatch(/Secure/);
    incoming.set("cookie", cookie(response));
    expect(await sdk.requireSession()).toEqual({
      user: { sub: "demo-user", name: "Alex Chen", email: "alex@example.test" },
      organization: { id: "org_demo", name: "Northwind", roles: ["member"] },
      expiresAt: expect.any(Number),
    });
    const other = createSigilen({ ...options, issuer: "https://other.example.test" });
    expect(await other.getSession()).toBeNull();
    expect(await sdk.getSession(new Request(baseUrl))).toBeNull();
  });

  it("redirects a signed-out page to login, but never runs a protected API handler", async () => {
    const { sdk } = await setup();
    await expect(sdk.requireSession("/private")).rejects.toMatchObject({
      digest: expect.stringContaining("/api/auth/login?returnTo=%2Fprivate"),
    });
    const handler = vi.fn(() => Response.json({ private: true }));
    const result = await sdk.withAuth(handler)(new Request(baseUrl, { headers: { cookie: "__Host-sigilen_session=invalid" } }));
    expect(result.status).toBe(401);
    expect(result.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(handler).not.toHaveBeenCalled();
  });

  it("constrains signup return paths and forbids GET and cross-origin logout", async () => {
    const { sdk, signIn } = await setup();
    const res = await signIn("//other.example.test", "signup");
    expect(res.headers.get("location")).toBe("/");
    const url = `${baseUrl}/api/auth/logout`;
    expect((await sdk.handlers.GET(new Request(url))).status).toBe(405);
    for (const origin of ["", "https://other.example.test", baseUrl]) {
      const logout = await sdk.handlers.POST(new Request(url, { method: "POST", headers: { cookie: cookie(res), origin } }));
      expect(logout.status).toBe(origin === baseUrl ? 302 : 403);
      if (origin === baseUrl) expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
      else expect(logout.headers.has("set-cookie")).toBe(false);
    }
    expect((await sdk.handlers.GET(new Request(`${baseUrl}/api/auth/token`))).status).toBe(404);
  });

  it.each(["state", "iss", "nonce"])("rejects mismatched %s without issuing a session", async (field) => {
    const { sdk, login } = await setup({ wrongNonce: field === "nonce" });
    const { callback, headers } = await login();
    if (field !== "nonce") callback.searchParams.set(field, "mismatch");
    const result = await sdk.handlers.GET(new Request(callback, { headers }));
    expect(result.status).toBe(400);
    expect(cookie(result)).toBe("");
    expect(await result.json()).toEqual({ error: "authentication_failed", requestId: expect.any(String) });
  });

  it.each([false, true])("commits refresh rotation or session deletion (rejected: %s)", async (rejectRefresh) => {
    const { sdk, signIn } = await setup({ expiresIn: 1, rejectRefresh });
    const headers = { cookie: cookie(await signIn()) };
    const route = sdk.withAuth(async ({ getAccessToken, session }) => {
      expect((await getAccessToken()).accessToken).toBe("test-renewed");
      return Response.json(session.user);
    });
    expect((await route(new Request(baseUrl, { method: "POST", headers }))).status).toBe(403);
    const response = await route(new Request(baseUrl, { headers }));
    expect(response.status).toBe(rejectRefresh ? 401 : 200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).not.toContain("test-renewed");
    if (rejectRefresh) expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    else {
      expect(cookie(response)).not.toBe(headers.cookie);
      expect((await route(new Request(baseUrl, { headers: { cookie: cookie(response) } }))).status).toBe(200);
    }
  });
});

describe("My Account", () => {
  it("sends no account scopes or resource by default and requires a grant to read a profile", async () => {
    const { sdk, signIn } = await setup();
    const start = await sdk.handlers.GET(new Request(`${baseUrl}/api/auth/login`));
    const query = new URL(start.headers.get("location") ?? "").searchParams;
    expect(query.has("resource")).toBe(false);
    expect(query.get("scope")).toBe("openid profile email");
    const session = cookie(await signIn());
    const route = sdk.withAuth(async ({ account }) => Response.json(await account.getProfile()));
    const response = await route(new Request(baseUrl, { headers: { cookie: session } }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "insufficient_scope" });
  });

  it("uses the existing grant for typed reads, and commits rotation on the response", async () => {
    const endpoints: string[] = [];
    const { sdk, signIn } = await setup(
      { expiresIn: 1 },
      {
        accountScopes: [
          "account:profile:read",
          "account:sessions:read",
          "account:authenticators:read",
          "account:consents:read",
          "account:identities:read",
        ],
        fetch: accountFetch((url, init) => {
          expect(init).toMatchObject({ redirect: "manual", cache: "no-store", signal: expect.any(AbortSignal) });
          expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-renewed");
          endpoints.push(url.pathname);
          return Response.json({
            sub: "demo-user",
            username: "alex",
            updated_at: null,
            attributes: [],
            sessions: [],
            authentication_methods: [],
            consents: [],
            identities: [],
          });
        }),
      },
    );
    const route = sdk.withAuth(async ({ account }) => {
      const user = await account.getProfile();
      const data = await Promise.all([
        account.listSessions(),
        account.listAuthenticationMethods(),
        account.listConsents(),
        account.listIdentities(),
      ]);
      return Response.json({ name: user.username, data });
    });
    const signedIn = await signIn();
    const result = await route(authenticated(signedIn));
    expect(await result.json()).toEqual({ name: "alex", data: [[], [], [], []] });
    expect(endpoints.sort()).toEqual([
      "/me/v1/authentication-methods",
      "/me/v1/consents",
      "/me/v1/identities",
      "/me/v1/profile",
      "/me/v1/sessions",
    ]);
    expect(cookie(result)).not.toBe("");
    expect(cookie(result)).not.toBe(cookie(signedIn));
  });

  it("checks the returned token scope even when the requested scope was configured", async () => {
    const { sdk, signIn } = await setup({ grantedScope: "openid" }, { accountScopes: ["account:profile:read"] });
    const route = sdk.withAuth(async ({ account }) => Response.json(await account.getProfile()));
    expect((await route(authenticated(await signIn()))).status).toBe(403);
  });

  it("reads an updated profile and stops serving it when the grant is revoked", async () => {
    let username: string | null = "before";
    const { sdk, signIn } = await setup(
      {},
      {
        accountScopes: ["account:profile:read"],
        fetch: accountFetch(() =>
          username === null
            ? Response.json({ error: "insufficient_scope" }, { status: 403 })
            : Response.json({ sub: "demo-user", username, updated_at: null, attributes: [] }),
        ),
      },
    );
    const session = await signIn();
    const read = sdk.withAuth(async ({ account }) => Response.json({ username: (await account.getProfile()).username }));
    expect(await (await read(authenticated(session))).json()).toEqual({ username: "before" });
    username = "after";
    expect(await (await read(authenticated(session))).json()).toEqual({ username: "after" });
    username = null;
    const denied = await read(authenticated(session));
    expect(denied.status).toBe(403);
    expect(denied.headers.get("cache-control")).toBe("private, no-store");
    expect(await denied.json()).toEqual({ error: "insufficient_scope", requestId: expect.any(String) });
  });

  it("allows writes only through same-origin mutations and never retries an MFA challenge", async () => {
    const send = vi.fn((url: URL, init: RequestInit) => {
      expect(url.pathname).toBe("/me/v1/profile");
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(String(init.body))).toEqual({ name: "New" });
      return new Response(null, {
        status: 401,
        headers: { "www-authenticate": 'Bearer error="insufficient_user_authentication", acr_values="aal2"' },
      });
    });
    const { sdk, signIn } = await setup({}, { accountScopes: ["account:profile:write"], fetch: accountFetch(send) });
    const route = sdk.withAuth(async ({ account }) => Response.json(await account.patchProfile({ name: "New" })));
    const session = await signIn();
    expect((await route(authenticated(session))).status).toBe(403);
    expect((await route(authenticated(session, "POST", "https://elsewhere.test"))).status).toBe(403);
    expect(send).not.toHaveBeenCalled();
    const response = await route(authenticated(session, "POST"));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "insufficient_user_authentication" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([302, 503, 429, 401, 403])("returns sanitized errors for account HTTP %i", async (status) => {
    const send = vi.fn(() =>
      Response.json(
        {
          error: status === 403 ? "insufficient_scope" : "invalid_token",
          error_description: "private-detail",
        },
        { status, headers: { location: "https://elsewhere.test" } },
      ),
    );
    const { sdk, signIn } = await setup({}, { accountScopes: ["account:profile:read"], fetch: accountFetch(send) });
    const route = sdk.withAuth(async ({ account }) => Response.json(await account.getProfile()));
    const response = await route(authenticated(await signIn()));
    expect(response.status).toBe(status === 302 || status === 429 ? 503 : status);
    expect(send).toHaveBeenCalledTimes(1);
    expect(response.headers.has("location")).toBe(false);
    expect(await response.text()).not.toContain("private-detail");
  });

  it.each(["password", "deletion", "failure after deletion"])("drops local and stored sessions on %s", async (operation) => {
    const store = new MemorySessionStore();
    const { sdk, signIn } = await setup(
      {},
      {
        session: { store, secret: crypto.randomUUID() },
        accountScopes: ["account:delete", "account:authenticators:manage"],
        fetch: accountFetch((url, init) => {
          if (url.pathname === "/me/v1/password" && init.method === "POST") return Response.json({ changed: true });
          if (url.pathname === "/me/v1" && init.method === "DELETE") return new Response(null, { status: 204 });
          return new Response(null, { status: 400 });
        }),
      },
    );
    const route = sdk.withAuth(async ({ account }) => {
      if (operation === "password") await account.changePassword("fixture-current", "fixture-new");
      else await account.deleteAccount();
      if (operation === "failure after deletion") throw new Error("private detail");
      return new Response(null, { status: 204 });
    });
    const session = await signIn();
    const response = await route(authenticated(session, "POST"));
    expect(response.status).toBe(operation === "failure after deletion" ? 500 : 204);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await sdk.getSession(authenticated(session))).toBeNull();
  });

  it.each(["unlink", "self", "other", "failure"])(
    "only clears local access for successful disconnects affecting this client: %s",
    async (operation) => {
      const { sdk, signIn, options } = await setup(
        {},
        {
          session: { secret: crypto.randomUUID(), store: new MemorySessionStore() },
          accountScopes: ["account:identities:manage", "account:consents:manage"],
          fetch: accountFetch(() => new Response(null, { status: operation === "failure" ? 409 : 204 })),
        },
      );
      const signedIn = await signIn();
      const end = operation === "unlink" || operation === "self";
      const route = sdk.withAuth(async ({ account }) => {
        if (operation === "unlink") await account.unlinkIdentity("secondary");
        else await account.revokeConsent(operation === "other" ? "second-client" : options.clientId);
        return new Response(null, { status: 204 });
      });
      const response = await route(authenticated(signedIn, "POST"));
      expect(response.status).toBe(operation === "failure" ? 400 : 204);
      expect(response.headers.get("set-cookie")?.includes("Max-Age=0") ?? false).toBe(end);
      expect((await sdk.getSession(authenticated(signedIn))) === null).toBe(end);
    },
  );

  it("does not read or mutate the second tenant with the first tenant's session", async () => {
    const first = await setup();
    const second = await setup({}, { session: first.options.session, accountScopes: ["account:sessions:read", "account:sessions:manage"] });
    const session = await first.signIn();
    const handler = vi.fn(async ({ account }: { account: ServerAccount }, request: Request) =>
      Response.json(request.method === "GET" ? await account.listSessions() : await account.revokeOtherSessions()),
    );
    for (const method of ["GET", "POST"]) {
      expect((await second.sdk.withAuth(handler)(authenticated(session, method))).status).toBe(401);
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("keeps account API access opt-in, including environment-based configuration", async () => {
    const { options } = await setup();
    vi.stubEnv("SIGILEN_BASE_URL", baseUrl);
    vi.stubEnv("SIGILEN_ISSUER", options.issuer);
    vi.stubEnv("SIGILEN_CLIENT_ID", options.clientId);
    vi.stubEnv("SIGILEN_CLIENT_SECRET", "fixture");
    vi.stubEnv("SIGILEN_SESSION_SECRET", crypto.randomUUID());
    vi.stubEnv("SIGILEN_ACCOUNT_SCOPES", "account:unknown");
    try {
      expect(() => createSigilen().accountUrl()).toThrow("Unknown My Account scope");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  const method = { id: "m", name: null, type: "totp", created_at: 1, last_used_at: null, bound_at_aal: 1 };
  const challenge = { challengeId: "c", code: "000000" };
  const phone = { challenge_id: "c", phone_masked: "***0123", phone_last4: "0123", resend_at: 12, expires_in: 60 };
  const verified = { authentication_method: method };
  const profile = { sub: "demo-user", username: "alex", updated_at: null, attributes: [] };
  const factor = "account:authenticators:manage";
  const write = "account:profile:write";
  const cases: [AccountScope, string, string, (account: ServerAccount) => Promise<unknown>, unknown, number?][] = [
    [write, "PATCH", "profile", (a) => a.patchProfile({ name: "Alex" }), profile],
    [
      write,
      "POST",
      "profile/email",
      (a) => a.startEmailChange("new@example.test"),
      { challenge_id: "c", email_masked: "n***", expires_in: 60 },
    ],
    [write, "POST", "profile/email/verify", (a) => a.verifyEmailChange("c", "000000"), { email: "new@example.test", email_verified: true }],
    [write, "POST", "profile/phone", (a) => a.startPhoneChange("+12025550123"), phone],
    [
      write,
      "POST",
      "profile/phone/verify",
      (a) => a.verifyPhoneChange("c", "000000"),
      { phone_number: "+12025550123", phone_number_verified: true },
    ],
    [
      factor,
      "POST",
      "authentication-methods/totp",
      (a) => a.startTotp(),
      { challenge_id: "c", secret: "fixture", otpauth_uri: "fixture", expires_in: 60 },
    ],
    [factor, "POST", "authentication-methods/totp/verify", (a) => a.verifyTotp(challenge), verified, 201],
    [
      factor,
      "POST",
      "authentication-methods/email",
      (a) => a.startEmailFactor(),
      { challenge_id: "c", destination_masked: "***", expires_in: 60 },
    ],
    [
      factor,
      "POST",
      "authentication-methods/email/verify",
      (a) => a.verifyEmailFactor(challenge),
      { authentication_method: { ...method, type: "email" } },
      201,
    ],
    [factor, "POST", "authentication-methods/sms", (a) => a.startSmsFactor(), phone],
    [
      factor,
      "POST",
      "authentication-methods/sms/verify",
      (a) => a.verifySmsFactor(challenge),
      { authentication_method: { ...method, type: "sms" } },
      201,
    ],
    [
      factor,
      "POST",
      "authentication-methods/recovery-codes",
      (a) => a.createRecoveryCodes(),
      { recovery_codes: ["fixture"], count: 1 },
      201,
    ],
    [factor, "POST", "authentication-methods/passkeys/options", (a) => a.startPasskey(), { challenge_id: "c", challenge: "fixture" }],
    [
      factor,
      "POST",
      "authentication-methods/passkeys/verify",
      (a) => a.verifyPasskey({ challengeId: "c", attestationResponse: {} }),
      {
        authentication_method: {
          ...method,
          type: "passkey",
          aaguid: null,
          device_type: "multi_device",
          backed_up: true,
          discoverable: true,
          transports: [],
          attestation_trusted: false,
          certification_level: null,
          usage: [],
        },
      },
      201,
    ],
    [factor, "PATCH", "authentication-methods/m", (a) => a.renameAuthenticationMethod("m", "Work"), verified],
    [factor, "DELETE", "authentication-methods/m", (a) => a.deleteAuthenticationMethod("m"), { deleted: true, id: "m", type: "totp" }],
    ["account:sessions:manage", "DELETE", "sessions/s", (a) => a.revokeSession("s"), { revoked: true, id: "s" }],
    ["account:sessions:manage", "DELETE", "sessions", (a) => a.revokeOtherSessions(), { revoked_sessions: 1 }],
    ["account:identities:manage", "DELETE", "identities/i", (a) => a.unlinkIdentity("i"), null, 204],
    ["account:consents:manage", "DELETE", "consents/app", (a) => a.revokeConsent("app"), null, 204],
    [
      "account:profile:read",
      "GET",
      "export",
      (a) => a.exportData(),
      {
        exported_at: "2026-12-30",
        profile: { ...profile, id: "demo-user", custom_attributes: {} },
        authentication_methods: [],
        consents: [],
        identities: [],
        sessions: [],
      },
    ],
  ];
  it.each(cases)("bridges one %s grant to %s /me/v1/%s", async (scope, verb, path, call, body, status = 200) => {
    const send = vi.fn((url: URL, init: RequestInit) => {
      expect(url.pathname).toBe(`/me/v1/${path}`);
      expect(init.method ?? "GET").toBe(verb);
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-access");
      return status === 204 ? new Response(null, { status }) : Response.json(body, { status });
    });
    const { sdk, signIn } = await setup({}, { accountScopes: [scope], fetch: accountFetch(send) });
    const route = sdk.withAuth(async ({ account }) => {
      await call(account);
      return new Response(null, { status: 204 });
    });
    expect((await route(authenticated(await signIn(), verb))).status).toBe(204);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("recognizes return hints as display data only", async () => {
    const { sdk } = await setup();
    const url = `${baseUrl}/?result=profile_updated&tab=1`;
    expect(accountReturnHint(url)).toBe("profile_updated");
    expect(accountReturnHint(`${baseUrl}/?result=arbitrary`)).toBeNull();
    expect(withoutAccountResult(url)).toBe(`${baseUrl}/?tab=1`);
    expect(await sdk.getSession(new Request(url))).toBeNull();
  });

  it("uses the issuer's registered return link and only asks for configured account scopes", async () => {
    const { sdk, options } = await setup({}, { accountScopes: ["account:profile:read"] });
    const page = new URL(sdk.accountUrl("security"));
    expect(page.origin).toBe(options.issuer);
    expect(page.pathname).toBe("/account/security");
    expect(page.searchParams.get("redirect_uri")).toBe(`${baseUrl}/`);
    expect(page.searchParams.get("client_id")).toBe(options.clientId);
    const start = await sdk.handlers.GET(new Request(`${baseUrl}/api/auth/login`));
    const query = new URL(start.headers.get("location") ?? "").searchParams;
    expect(query.getAll("resource")).toEqual([`${options.issuer}/me/`]);
    expect(query.get("scope")).toBe("openid profile email account:profile:read");
  });
});

describe("application policies", () => {
  it("SV-07/09 requires distinct, nonblank rotation keys separate from client credentials", async () => {
    const { options } = await setup();
    const key = crypto.randomUUID();
    const clientSecret = crypto.randomUUID();
    const clientAuth = { method: "client_secret_basic" as const, clientSecret };
    for (const secret of [clientSecret, [], [key, clientSecret], [key, key], [key, " ".repeat(32)]]) {
      expect(() => createSigilen({ ...options, clientAuth, session: { secret } })).toThrow(
        /^Use distinct, nonblank session secrets separate from client credentials\.$/,
      );
    }
    expect(() => createSigilen({ ...options, clientAuth, session: { secret: [key, crypto.randomUUID()] } })).not.toThrow();
  });

  it("SV-07/09 applies the same key policy to lazy environment configuration", () => {
    const secret = crypto.randomUUID();
    vi.stubEnv("SIGILEN_BASE_URL", baseUrl);
    vi.stubEnv("SIGILEN_ISSUER", "https://issuer.example.test");
    vi.stubEnv("SIGILEN_CLIENT_ID", "web");
    vi.stubEnv("SIGILEN_CLIENT_SECRET", secret);
    vi.stubEnv("SIGILEN_SESSION_SECRET", secret);
    vi.stubEnv("SIGILEN_ACCOUNT_SCOPES", "");
    try {
      const sdk = createSigilen();
      expect(() => sdk.accountUrl()).toThrow("separate from client credentials");
      vi.stubEnv("SIGILEN_SESSION_SECRET", crypto.randomUUID());
      expect(new URL(sdk.accountUrl()).origin).toBe("https://issuer.example.test");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("SV-07 requires session lifetimes in positive whole seconds", async () => {
    const { options } = await setup();
    for (const field of ["rollingSeconds", "absoluteSeconds"]) {
      for (const seconds of [0, -1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
        expect(() => createSigilen({ ...options, session: { ...options.session, [field]: seconds } })).toThrow(TypeError);
      }
    }
  });

  it("SV-14 registers only explicit nonblank organization requirements and preserves the selected role", async () => {
    const { sdk, signIn } = await setup();
    const handler = vi.fn(() => new Response(null, { status: 204 }));
    expect(() => sdk.withAuth(handler, { organizationId: " " })).toThrow(TypeError);
    expect(() => sdk.withAuth(handler, { organizationId: "org_demo", role: "" })).toThrow(TypeError);
    const requirement = { organizationId: "org_demo", role: "admin" };
    const adminRoute = sdk.withAuth(handler, requirement);
    requirement.role = "member";
    const session = await signIn();
    expect((await adminRoute(authenticated(session))).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
    const memberRoute = sdk.withAuth(handler, { organizationId: "org_demo" });
    expect((await memberRoute(authenticated(session))).status).toBe(204);
  });

  it("SV-09/16 reports only bounded storage metrics through failure and recovery", async () => {
    const store = new MemorySessionStore();
    const onSessionMetric = vi.fn<(metric: SessionMetric) => void>();
    const { sdk, signIn } = await setup(
      {},
      {
        session: { secret: crypto.randomUUID(), store },
        sessionTransaction: (work) => work(),
        onSessionMetric,
      },
    );
    const session = await signIn();
    vi.spyOn(store, "get").mockRejectedValueOnce(new Error("private database details"));
    const route = sdk.withAuth(() => new Response(null, { status: 204 }));
    expect((await route(authenticated(session))).status).toBe(503);
    expect((await route(authenticated(session))).status).toBe(204);
    const logout = await sdk.handlers.POST(
      new Request(`${baseUrl}/api/auth/logout`, {
        method: "POST",
        headers: { cookie: cookie(session), origin: baseUrl },
      }),
    );
    expect(logout.status).toBe(302);
    expect((await route(authenticated(session))).status).toBe(401);
    const metrics = onSessionMetric.mock.calls.map(([value]) => value);
    for (const metric of metrics) {
      expect(Object.keys(metric).sort()).toEqual(["durationMs", "operation", "outcome"]);
      expect(Number.isFinite(metric.durationMs) && metric.durationMs >= 0).toBe(true);
    }
    expect(metrics.map(({ operation, outcome }) => `${operation}:${outcome}`)).toEqual([
      "set:success",
      "get:error",
      "transaction:error",
      "get:success",
      "transaction:success",
      "get:success",
      "delete:success",
      "transaction:success",
      "get:miss",
      "transaction:success",
    ]);
  });

  it("SV-10/16 distinguishes a completed read from a failed commit without retrying", async () => {
    const store = new MemorySessionStore();
    const metrics: SessionMetric[] = [];
    const { sdk, signIn } = await setup(
      {},
      {
        session: { secret: crypto.randomUUID(), store },
        sessionTransaction: async (work) => {
          await work();
          throw new Error("commit failed");
        },
        onSessionMetric: (metric) => {
          metrics.push(metric);
        },
      },
    );
    const session = await signIn();
    const handler = vi.fn(() => new Response(null, { status: 204 }));
    expect((await sdk.withAuth(handler)(authenticated(session))).status).toBe(503);
    expect(handler).not.toHaveBeenCalled();
    expect(metrics.map(({ operation, outcome }) => [operation, outcome])).toEqual([
      ["set", "success"],
      ["get", "success"],
      ["transaction", "error"],
    ]);
  });

  it("SV-09/10 telemetry failures cannot interrupt a refresh or hide a storage outage", async () => {
    const store = new MemorySessionStore();
    const outage = new Error("metrics offline");
    const onEvent = vi.fn(({ event }: { event: string }) => {
      if (event === "token_refreshed") throw outage;
    });
    const onSessionMetric = vi
      .fn()
      .mockRejectedValue(outage)
      .mockImplementationOnce(() => {
        throw outage;
      });
    const { sdk, signIn } = await setup(
      { expiresIn: 1 },
      {
        session: { secret: crypto.randomUUID(), store },
        onSessionMetric,
        onEvent,
      },
    );
    const session = await signIn();
    const read = sdk.withAuth(async ({ getAccessToken }) => {
      await getAccessToken();
      return new Response(null, { status: 204 });
    });
    expect((await read(authenticated(session))).status).toBe(204);
    expect((await read(authenticated(session))).status).toBe(204);
    expect(onEvent.mock.calls.filter(([e]) => e.event === "token_refreshed")).toHaveLength(1);
    vi.spyOn(store, "get").mockRejectedValueOnce(new Error("database offline"));
    expect((await read(authenticated(session))).status).toBe(503);
    expect(onSessionMetric).toHaveBeenLastCalledWith({ operation: "get", outcome: "error", durationMs: expect.any(Number) });
  });

  it.each(["callback", "read", "refresh", "logout"])("SV-09/16 returns a private 503 for a store outage during %s", async (phase) => {
    const store = new MemorySessionStore();
    const { sdk, signIn } = await setup({ expiresIn: 1 }, { session: { secret: crypto.randomUUID(), store } });
    const outage = new Error("private database details");
    if (phase === "callback") vi.spyOn(store, "set").mockRejectedValueOnce(outage);
    const signedIn = await signIn();
    const handler = vi.fn(async ({ getAccessToken }: { getAccessToken: () => Promise<unknown> }) => {
      await getAccessToken();
      return new Response("protected");
    });
    let response = signedIn;
    if (phase === "logout") {
      vi.spyOn(store, "delete").mockRejectedValueOnce(outage);
      response = await sdk.handlers.POST(
        new Request(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { cookie: cookie(signedIn), origin: baseUrl } }),
      );
    } else if (phase !== "callback") {
      vi.spyOn(store, phase === "read" ? "get" : "set").mockRejectedValueOnce(outage);
      response = await sdk.withAuth(handler)(authenticated(signedIn));
    }
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.has("location")).toBe(false);
    expect(await response.json()).toEqual({ error: "service_unavailable", requestId: expect.any(String) });
    if (phase === "read") {
      expect(handler).not.toHaveBeenCalled();
      expect((await sdk.withAuth(handler)(authenticated(signedIn))).status).toBe(200);
    }
  });

  it("SV-07 accepts in-flight sign-ins during a key rollout and signs new cookies with the primary key", async () => {
    const { sdk, options, login, signIn } = await setup();
    const existing = await signIn();
    const pending = await login();
    const next = crypto.randomUUID();
    const rotating = createSigilen({ ...options, session: { secret: [next, String(options.session.secret)] } });
    const final = createSigilen({ ...options, session: { secret: next } });
    expect(await rotating.getSession(authenticated(existing))).not.toBeNull();
    const completed = await rotating.handlers.GET(new Request(pending.callback, { headers: pending.headers }));
    expect(completed.status).toBe(302);
    expect(await final.getSession(authenticated(completed))).not.toBeNull();
    expect(await final.getSession(authenticated(existing))).toBeNull();
    expect(await sdk.getSession(authenticated(completed))).toBeNull();
  });

  it("serializes rotation across replicas and re-reads the stored grant after waiting", async () => {
    let queue = Promise.resolve();
    let transactions = 0;
    let refreshes = 0;
    function sessionTransaction<T>(work: () => Promise<T>): Promise<T> {
      transactions++;
      const result = queue.then(work);
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    }
    const { sdk, options, signIn } = await setup(
      { expiresIn: 1 },
      {
        session: { secret: crypto.randomUUID(), store: new MemorySessionStore() },
        sessionTransaction,
        onEvent: (e) => {
          if (e.event === "token_refreshed") refreshes++;
        },
      },
    );
    const login = await signIn();
    const peer = createSigilen(options);
    let arrived = 0;
    let release = () => {};
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const call = (instance: typeof sdk) =>
      instance.withAuth(async ({ getAccessToken }) => {
        if (++arrived === 2) release();
        await barrier;
        await getAccessToken();
        return new Response(null, { status: 204 });
      })(authenticated(login));
    const results = await Promise.all([call(sdk), call(peer)]);
    expect(results.map((x) => x.status)).toEqual([204, 204]);
    expect(transactions).toBeGreaterThan(0);
    expect(refreshes).toBe(1);
    expect(await peer.getSession(authenticated(login))).not.toBeNull();
  });

  it("rejects coordinator failure without retrying outside a transaction", async () => {
    const { options, signIn } = await setup({}, { session: { store: new MemorySessionStore(), secret: crypto.randomUUID() } });
    const sessionTransaction = vi.fn(async () => {
      throw Error("database unavailable");
    });
    const sdk = createSigilen({ ...options, sessionTransaction });
    const handler = vi.fn(() => new Response(null, { status: 204 }));
    const response = await sdk.withAuth(handler)(authenticated(await signIn()));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(handler).not.toHaveBeenCalled();
    expect(sessionTransaction).toHaveBeenCalledTimes(1);
    expect(() => createSigilen({ ...options, session: { secret: crypto.randomUUID() }, sessionTransaction })).toThrow("store");
  });

  it("persists a refused rotation before reporting login_required", async () => {
    const { sdk, signIn } = await setup(
      { expiresIn: 1, rejectRefresh: true },
      {
        session: { secret: crypto.randomUUID(), store: new MemorySessionStore() },
        sessionTransaction: (work) => work(),
      },
    );
    const login = await signIn();
    const response = await sdk.withAuth(async ({ getAccessToken }) => {
      await getAccessToken();
      return new Response(null, { status: 204 });
    })(authenticated(login));
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await sdk.getSession(authenticated(login))).toBeNull();
  });

  it("does not refresh a session that another replica has logged out while the handler was running", async () => {
    const { sdk, options, signIn } = await setup(
      { expiresIn: 1 },
      {
        session: { secret: crypto.randomUUID(), store: new MemorySessionStore() },
        sessionTransaction: (work) => work(),
      },
    );
    const peer = createSigilen(options);
    const login = await signIn();
    const response = await sdk.withAuth(async ({ getAccessToken }) => {
      const logout = await peer.handlers.POST(
        new Request(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { cookie: cookie(login), origin: baseUrl } }),
      );
      expect(logout.status).toBe(302);
      await getAccessToken();
      return new Response(null, { status: 204 });
    })(authenticated(login));
    expect(response.status).toBe(401);
    expect(await peer.getSession(authenticated(login))).toBeNull();
  });

  it("rotates one grant for concurrent handlers and makes the new session available to another instance", async () => {
    let refreshes = 0;
    const { sdk, options, signIn } = await setup(
      { expiresIn: 1 },
      {
        session: { secret: crypto.randomUUID(), store: new MemorySessionStore() },
        fetch: async (input, init) => {
          const request = new Request(input, init);
          if (new URL(request.url).pathname === "/token" && (await request.clone().formData()).get("grant_type") === "refresh_token") {
            refreshes++;
          }
          return fetch(request);
        },
      },
    );
    const signedIn = await signIn();
    const route = (instance: typeof sdk) =>
      instance.withAuth(async ({ getAccessToken }) => {
        await getAccessToken();
        return new Response(null, { status: 204 });
      });
    const first = route(sdk);
    const responses = await Promise.all(Array.from({ length: 4 }, () => first(authenticated(signedIn))));
    expect(responses.map((response) => response.status)).toEqual([204, 204, 204, 204]);
    expect(refreshes).toBe(1);
    const second = route(createSigilen(options));
    expect((await second(authenticated(signedIn))).status).toBe(204);
    expect(refreshes).toBe(1);
  });

  it("shares browser logout across instances without ending a separate sign-in", async () => {
    const { sdk, options, signIn } = await setup(
      {},
      {
        session: { secret: crypto.randomUUID(), store: new MemorySessionStore() },
      },
    );
    const other = createSigilen(options);
    const first = await signIn();
    const second = await signIn();
    expect(await other.getSession(authenticated(first))).not.toBeNull();
    const logout = await other.handlers.POST(
      new Request(`${baseUrl}/api/auth/logout`, {
        method: "POST",
        headers: { origin: baseUrl, cookie: cookie(first) },
      }),
    );
    expect(logout.status).toBe(302);
    expect(await sdk.getSession(authenticated(first))).toBeNull();
    expect(await sdk.getSession(authenticated(second))).not.toBeNull();
  });

  it("enforces organization and role on the server", async () => {
    const { sdk, signIn } = await setup();
    const signedIn = await signIn();
    const handler = vi.fn(() => new Response("allowed"));
    const route = (organizationId: string, role: string) => sdk.withAuth(handler, { organizationId, role })(authenticated(signedIn));
    expect((await route("other", "member")).status).toBe(403);
    expect((await route("org_demo", "admin")).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
    expect((await route("org_demo", "member")).status).toBe(200);
  });

  it("rejects unregistered grants, omitted token scopes and invalid server configuration", async () => {
    const { sdk, options, signIn } = await setup();
    const signedIn = await signIn();
    for (const grant of [{ resource: "https://other.test" }, { scope: "orders:write" }]) {
      const route = sdk.withAuth(async ({ getAccessToken }) => {
        await getAccessToken(grant);
        return new Response("accepted");
      });
      expect((await route(authenticated(signedIn))).status).toBe(403);
    }
    expect(() => createSigilen({ ...options, postLogoutRedirectUri: "https://other.test" })).toThrow("origin");
    expect(() => createSigilen({ ...options, backchannelLogout: true })).toThrow("store");
    expect(() => createSigilen({ ...options, baseUrl: `${baseUrl}/subpath` })).toThrow("origin");
  });

  it("applies signed back-channel logout to every shared session after a retryable store outage", async () => {
    const store = new MemorySessionStore();
    const deletions: string[] = [];
    const { sdk, options, signIn, logoutToken } = await setup(
      {},
      {
        session: { secret: crypto.randomUUID(), store },
        backchannelLogout: true,
        onSessionMetric: ({ operation, outcome }) => {
          if (operation === "deleteBy") deletions.push(outcome);
        },
      },
    );
    const receiver = createSigilen(options);
    const session = await signIn();
    const second = await signIn();
    const submit = (value: string) =>
      receiver.handlers.POST(
        new Request(`${baseUrl}/api/auth/backchannel-logout`, {
          method: "POST",
          body: new URLSearchParams({ logout_token: value }),
        }),
      );
    expect((await submit("invalid")).status).toBe(400);
    expect(await sdk.getSession(authenticated(session))).not.toBeNull();
    const event = await logoutToken();
    vi.spyOn(store, "deleteBy").mockRejectedValueOnce(new Error("fixture outage"));
    const unavailable = await submit(event);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain("fixture outage");
    expect(await sdk.getSession(authenticated(session))).not.toBeNull();
    expect((await submit(event)).status).toBe(200);
    expect(await sdk.getSession(authenticated(session))).toBeNull();
    expect(await sdk.getSession(authenticated(second))).toBeNull();
    expect(deletions).toEqual(["error", "success"]);
    // The core repeats the idempotent store call before returning the duplicate-event response.
    expect((await submit(event)).status).toBe(400);
    expect(deletions).toEqual(["error", "success", "success"]);
  });
});
