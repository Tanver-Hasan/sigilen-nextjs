// Opt-in only: a trusted local fixture owns fresh Workers, clients, users and simulated delivery.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { MemorySessionStore } from "@sigilen/server";
import { generateKeyPair } from "jose";
import { chromium } from "playwright";
import { afterAll, beforeAll, test, vi } from "vite-plus/test";
import { ACCOUNT_SCOPES, createSigilen } from "../src/server.js";

vi.mock("server-only", () => ({}));

let fixture, browser;
beforeAll(async () => {
  const path = process.env.SIGILEN_LOCAL_FIXTURE;
  if (!path || !isAbsolute(path)) throw Error("Set SIGILEN_LOCAL_FIXTURE to the absolute path of a trusted local fixture module.");
  fixture = await createRequire(import.meta.url)(path).startFixture();
  assert.match(fixture.issuer, /^http:\/\/localhost:\d+$/);
  browser = await chromium.launch();
}, 120000);

afterAll(async () => {
  try {
    await browser?.close();
    if (fixture) assert.deepEqual(await fixture.errors(), []);
  } finally {
    await fixture?.close();
  }
}, 30000);

// Only test code supplies operations. No operation name, test secret or result travels over HTTP.
async function application(user, policy) {
  const pending = new Map();
  let sdk, base, peer;
  let rotations = 0;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, base);
      if (url.origin !== base) return res.writeHead(400).end();
      if (url.pathname === "/") return res.writeHead(200).end("Local test");
      const request = new Request(url, {
        method: req.method,
        headers: { cookie: req.headers.cookie ?? "", origin: req.headers.origin ?? "" },
      });
      const id = req.headers["x-test-operation"];
      const route = pending.get(id);
      pending.delete(id);
      const response = route && url.pathname === "/check" && req.method === "POST" ? await route(request) : await sdk.handlers.GET(request);
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), "set-cookie": response.headers.getSetCookie() });
      res.end(await response.text());
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
  try {
    const scopes = policy.scopes ?? ACCOUNT_SCOPES.filter((scope) => scope !== "account:delete");
    const client = await fixture.register(base, scopes, policy);
    let queue = Promise.resolve();
    const options = {
      ...client,
      ...(process.env.SIGILEN_TEST_DPOP === "1" && { dpopKey: await generateKeyPair("ES256") }),
      ...(process.env.SIGILEN_TEST_JARM === "1" && { responseMode: "query.jwt" }),
      issuer: fixture.issuer,
      baseUrl: base,
      accountScopes: scopes,
      login: policy.login,
      session: { secret: randomBytes(32).toString("hex"), store: policy.rotation ? new MemorySessionStore() : undefined },
    };
    if (policy.rotation) {
      options.scope = "openid profile email offline_access";
      options.sessionTransaction = (work) => {
        const output = queue.then(work);
        queue = output.then(
          () => undefined,
          () => undefined,
        );
        return output;
      };
      options.onEvent = (event) => {
        if (event.event === "token_refreshed") rotations++;
      };
      peer = createSigilen(options);
    }
    sdk = createSigilen(options);
    async function check(page, operation, { status = 200, origin = base, replica = sdk } = {}) {
      const id = randomUUID();
      let result;
      pending.set(
        id,
        replica.withAuth(async ({ session, account, getAccessToken }) => {
          if (session.user.sub !== user.id) throw Error("Unexpected local subject");
          if (process.env.SIGILEN_TEST_DPOP === "1" && (await getAccessToken()).tokenType !== "DPoP") throw Error("Expected DPoP");
          result = await operation(account);
          return Response.json({ ok: true });
        }),
      );
      const res = await page.request.post(base + "/check", { headers: { origin, "x-test-operation": id }, maxRedirects: 0 });
      const body = await res.json().catch(() => null);
      assert.equal(res.status(), status, `Expected ${status}, received ${res.status()} ${body?.error ?? ""}`);
      assert.match(res.headers()["cache-control"] ?? "", /\bprivate\b/);
      assert.match(res.headers()["cache-control"] ?? "", /\bno-store\b/);
      if (status >= 400) {
        assert.deepEqual(Object.keys(body).sort(), ["error", "requestId"]);
        return body.error;
      }
      assert.ok(body?.ok);
      return result;
    }
    async function open(page) {
      page ??= await browser.newPage();
      page.setDefaultTimeout(15000);
      await page
        .context()
        .route("**/*", (route) =>
          [base, fixture.issuer].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
        );
      await page.goto(base + "/api/auth/login");
      await page.locator("#username").waitFor();
      assert.ok(new URL(page.url()).origin === fixture.issuer);
      return page;
    }
    async function finish(page) {
      await page.waitForURL((u) => u.origin === base || (u.origin === fixture.issuer && u.pathname === "/passkey/offer"));
      if (new URL(page.url()).pathname === "/passkey/offer") await page.locator("#passkey-continue-btn").click();
      await page.waitForURL(base + "/");
      assert.ok((await check(page, (a) => a.getProfile())).sub === user.id);
    }
    async function login(destination, password = user.password) {
      const page = await open();
      await page.locator("#username").fill(user.username);
      await page.locator("#password").fill(password);
      await page.locator("#login-submit").click();
      if (destination) await page.waitForURL((u) => u.origin === fixture.issuer && u.pathname === destination);
      else await finish(page);
      return page;
    }
    return {
      base,
      check,
      open,
      finish,
      login,
      peer,
      rotations: () => rotations,
      clientId: client.clientId,
      close: () => new Promise((resolve) => server.close(resolve)),
    };
  } catch (error) {
    server.close();
    throw error;
  }
}

function scenario(name, run, policy = {}) {
  test(
    name,
    async () => {
      const user = await fixture.createUser();
      const app = await application(user, policy);
      try {
        await run({ ...app, user });
      } finally {
        await Promise.all([app.close(), ...browser.contexts().map((context) => context.close())]);
      }
    },
    90000,
  );
}

const profile = (a) => a.getProfile();
const methods = (a) => a.listAuthenticationMethods();
const sessions = (a) => a.listSessions();

scenario(
  "two instances share a rotation on the local tenant",
  async ({ check, login, peer, rotations, user }) => {
    const page = await login();
    assert.equal(rotations(), 0);
    // A 70-second token enters the server client's 60-second renewal window.
    await pause(12000);
    const results = await Promise.all([check(page, profile), check(page, profile, { replica: peer })]);
    assert.ok(results.every((result) => result.sub === user.id));
    assert.equal(rotations(), 1);
  },
  { rotation: true, scopes: ["account:profile:read"] },
);
// The issuer invalidates tokens through the second in which a credential changes.
const nextSecond = () => pause(1100 - (Date.now() % 1000));

scenario("profile edits, export and password change", async ({ check, login, user }) => {
  const page = await login();
  const update = (a) => a.patchProfile({ given_name: "Fixture" });
  assert.equal(await check(page, update, { origin: "https://other.example.test", status: 403 }), "forbidden");
  await check(page, update);
  const data = await check(page, (a) => a.exportData());
  assert.ok(data.profile.id === user.id && data.profile.givenName === "Fixture" && data.sessions.length > 0);
  const next = fixture.strongPassword();
  assert.ok((await check(page, (a) => a.changePassword(user.password, next))).changed);
  assert.equal(await check(page, profile, { status: 401 }), "login_required");
  await nextSecond();
  await login(undefined, next);
});

scenario(
  "profile-only grant cannot export",
  async ({ check, login }) => {
    assert.equal(await check(await login(), (a) => a.exportData(), { status: 403 }), "insufficient_scope");
  },
  { scopes: ["account:profile:read"] },
);

scenario("verify a replacement email and enroll email MFA", async ({ check, login }) => {
  const page = await login();
  const email = `new-${randomUUID()}@example.test`;
  const change = await fixture.emailChallenge(() => check(page, (a) => a.startEmailChange(email)));
  const verified = await check(page, (a) => a.verifyEmailChange(change.challengeId, change.code));
  assert.ok(verified.email === email && verified.emailVerified);
  const fresh = await login();
  assert.ok((await check(fresh, profile)).attributes.some((x) => x.name === "email" && x.value === email && x.verified));
  const challenge = await fixture.emailChallenge(() => check(fresh, (a) => a.startEmailFactor()));
  const factor = await check(fresh, (a) => a.verifyEmailFactor(challenge));
  assert.ok((await check(fresh, methods)).some((x) => x.type === "email" && x.id === factor.id));
});

scenario("verify a phone change through the local SMS outbox", async ({ check, login }) => {
  const page = await login();
  const phone = "+12025550124";
  const { challengeId } = await check(page, (a) => a.startPhoneChange(phone));
  const code = await fixture.smsCode(phone);
  const result = await check(page, (a) => a.verifyPhoneChange(challengeId, code));
  assert.ok(result.phoneNumberVerified && result.phoneNumber === phone);
  assert.ok((await check(await login(), profile)).attributes.some((x) => x.name === "phone_number" && x.verified));
});

scenario("enroll SMS MFA", async ({ check, login }) => {
  const page = await login();
  const phone = "+12025550125";
  const { challengeId } = await check(page, (a) => a.startSmsFactor(phone));
  const code = await fixture.smsCode(phone);
  const factor = await check(page, (a) => a.verifySmsFactor({ challengeId, code }));
  assert.ok((await check(page, methods)).some((x) => x.type === "sms" && x.id === factor.id));
});

scenario("revoke one and then all other sessions", async ({ check, login }) => {
  const current = await login(),
    other = await login();
  const active = await check(current, sessions);
  assert.equal(active.length, 2);
  assert.equal(active.filter((x) => x.current).length, 1);
  assert.ok((await check(current, (a) => a.revokeSession(active.find((x) => !x.current).id))).revoked);
  assert.equal(await check(other, profile, { status: 401 }), "login_required");
  const second = await login(),
    third = await login();
  assert.equal((await check(current, (a) => a.revokeOtherSessions())).revokedSessions, 2);
  for (const page of [second, third]) assert.equal(await check(page, profile, { status: 401 }), "login_required");
  const remaining = await check(current, sessions);
  assert.ok(remaining.length === 1 && remaining[0].current);
});

scenario(
  "deny, approve and revoke consent",
  async ({ login, finish, check, base, clientId }) => {
    const denied = await login("/consent");
    await denied.locator('button[value="deny"]').click();
    await denied.waitForURL((u) => u.origin === base && u.pathname === "/api/auth/callback");
    assert.equal(await check(denied, profile, { status: 401 }), "login_required");
    const page = await login("/consent");
    await page.locator('button[value="allow"]').click();
    await finish(page);
    assert.ok((await check(page, (a) => a.listConsents())).some((x) => x.clientId === clientId));
    await check(page, (a) => a.revokeConsent(clientId));
    assert.equal(await check(page, profile, { status: 401 }), "login_required");
    await login("/consent");
  },
  { consent: true },
);

scenario("unlink a seeded secondary identity without losing password login", async ({ login, check, user }) => {
  const id = await fixture.seedIdentity(user);
  const page = await login();
  const linked = async () => (await check(page, (a) => a.listIdentities())).some((x) => x.id === id);
  assert.ok(await linked());
  await check(page, (a) => a.unlinkIdentity(id));
  assert.equal(await check(page, profile, { status: 401 }), "login_required");
  await nextSecond();
  const fresh = await login();
  assert.ok(!(await check(fresh, (a) => a.listIdentities())).some((x) => x.id === id));
});

scenario("register a hosted passkey then sign in with it", async ({ login, open, finish, check }) => {
  const page = await login();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable", { enableUI: false });
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const hosted = await check(page, (a) => a.hostedUrl("passkey"));
  assert.ok(hosted.split("?")[0] === (await check(page, (a) => a.passkeyEndpoints())).enroll);
  assert.equal(await check(page, (a) => a.startPasskey(), { status: 400 }), "account_request_failed");
  await page.goto(hosted);
  const registration = page.waitForResponse((r) => new URL(r.url()).pathname === "/webauthn/register/verify");
  await page.locator("#passkey-create-btn").click();
  assert.equal((await registration).status(), 201);
  assert.ok((await check(page, methods)).some((x) => x.type === "passkey"));
  await page.context().clearCookies();
  await open(page);
  const assertion = page.waitForResponse((r) => new URL(r.url()).pathname === "/webauthn/authenticate/verify");
  await page.locator("#passkey-login-btn").click();
  assert.equal((await assertion).status(), 200);
  await finish(page);
});

scenario(
  "redeem a recovery code after TOTP enrollment and remove a second factor",
  async ({ login, finish, check, user }) => {
    const page = await login("/mfa-enroll");
    await page.locator('a[href*="method=totp"]').first().click();
    await page.locator("details:has(code.setup-key) summary").click();
    const key = fixture.setupKeyFromText(await page.locator("code.setup-key").textContent());
    await page.locator("#code").fill(fixture.totpCode(key, Date.now()));
    if (await page.locator("#current_password").isVisible()) await page.locator("#current_password").fill(user.password);
    await page.getByRole("button", { name: "Finish setup" }).click();
    await page.locator("#saved_confirmation").check();
    await page.getByRole("button", { name: "Continue" }).click();
    await finish(page);
    const challenge = await fixture.emailChallenge(() => check(page, (a) => a.startEmailFactor()));
    const factor = await check(page, (a) => a.verifyEmailFactor(challenge));
    assert.ok((await check(page, (a) => a.deleteAuthenticationMethod(factor.id))).deleted);
    const remaining = await check(page, methods);
    assert.ok(remaining.some((x) => x.type === "totp") && !remaining.some((x) => x.id === factor.id));
    const recovery = await check(page, (a) => a.createRecoveryCodes());
    assert.ok(recovery.count === 10 && new Set(recovery.codes).size === 10);
    // A recovery code proves account recovery, not AAL2. Use a separate client
    // that requests MFA but does not mandate AAL2 for the callback.
    const recovering = await application(user, { login: { acrValues: ["urn:verifyx:aal:2"] }, scopes: ["account:profile:read"] });
    try {
      const fresh = await recovering.login("/mfa-challenge");
      await fresh.locator('a[href*="/mfa-recovery?"]').first().click();
      await fresh.locator("#recovery_code").fill(recovery.codes[0]);
      const answer = fresh.waitForResponse((r) => new URL(r.url()).pathname === "/mfa-recovery/verify");
      await fresh.getByRole("button", { name: "Verify recovery code" }).click();
      assert.equal((await answer).status(), 302);
      await recovering.finish(fresh);
    } finally {
      await recovering.close();
    }
  },
  { mfa: true },
);

scenario(
  "delete only the disposable account and confirm invalidation",
  async ({ login, check, user }) => {
    const page = await login();
    assert.equal(await fixture.userStatus(user), 200);
    await check(page, (a) => a.deleteAccount());
    assert.equal(await check(page, profile, { status: 401 }), "login_required");
    assert.equal(await fixture.userStatus(user), 404);
  },
  { scopes: ["account:profile:read", "account:delete"] },
);
