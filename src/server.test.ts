import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { startIssuer } from "../test/issuer.mjs";
import { createSigilen } from "./server.js";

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

async function setup(opts?: Parameters<typeof startIssuer>[1]) {
  const { issuer, clientId, clientSecret, secret, close } = await startIssuer(baseUrl, opts);
  cleanup.push(close);
  const options = {
    issuer,
    baseUrl,
    clientId,
    session: { secret },
    clientAuth: { method: "client_secret_basic" as const, clientSecret },
    login: { organization: "org_demo" },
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
  return { sdk, options, login, signIn };
}

describe("App Router adapter", () => {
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
