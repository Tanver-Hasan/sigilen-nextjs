import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { tenantConfig } from "./tenant-config.mjs";

// Opt-in, dedicated test tenant only. No management credentials, writes to the profile, or real user accounts.
test("hosted sign-in, profile, account portal and logout against a configured test tenant", { timeout: 90000 }, async (t) => {
  const { baseURL, issuer, username, password, scopes } = tenantConfig(process.env);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL });
  page.setDefaultTimeout(20000);
  async function api(path, status) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    assert.equal(response.status(), status, `${path} expected HTTP ${status}, received ${response.status()}`);
    const cache = response.headers()["cache-control"] ?? "";
    assert.match(cache, /\bprivate\b/i);
    assert.match(cache, /\bno-store\b/i);
    return response;
  }
  await api("/api/me", 401);
  await api("/api/account", 401);
  await page.goto("/private");
  await page.locator("#username").waitFor();
  const login = new URL(page.url());
  assert.ok(login.origin === issuer && login.pathname === "/login", "Expected the configured tenant's hosted login");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.locator("#login-submit").click();
  await page.waitForURL(`${baseURL}/private`);
  const me = await api("/api/me", 200);
  assert.ok((await me.json()).subject);
  if (scopes.has("account:profile:read")) {
    const account = await api("/api/account", 200);
    const profile = await account.json();
    assert.ok(profile.username === username, "The account must belong to this fixture");
    if (scopes.has("account:sessions:read")) {
      assert.ok(Number.isSafeInteger(profile.sessionCount) && profile.sessionCount >= 0, "Expected a session count from My Account");
    }
  } else {
    await api("/api/account", 403);
  }
  await page.goto("/account");
  const hosted = await page.getByRole("link", { name: "Security & MFA" }).getAttribute("href");
  assert.ok(hosted && new URL(hosted).origin === issuer);
  assert.equal((await page.goto(hosted)).status(), 200);
  const security = new URL(page.url());
  assert.ok(security.origin === issuer && security.pathname === "/account/security", "Expected the tenant's security page");
  await page.goto("/");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: "Signed out" }).waitFor();
  await api("/api/me", 401);
  await api("/api/account", 401);
});
