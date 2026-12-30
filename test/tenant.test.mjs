import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

function origin(value) {
  const url = new URL(value);
  assert.equal(url.origin, value);
  assert.ok(url.protocol === "https:" || (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)));
  return url.origin;
}

// Opt-in, dedicated test tenant only. No management credentials, writes to the profile, or real user accounts.
test("hosted sign-in, profile, account portal and logout against a configured test tenant", { timeout: 90000 }, async (t) => {
  const baseURL = origin(process.env.SIGILEN_BASE_URL);
  const issuer = origin(process.env.SIGILEN_ISSUER);
  const { SIGILEN_TEST_USERNAME: username, SIGILEN_TEST_PASSWORD: password } = process.env;
  assert.ok(username && password, "Set dedicated test user credentials");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL });
  page.setDefaultTimeout(20000);
  assert.equal((await page.request.get("/api/me")).status(), 401);
  await page.goto("/private");
  await page.locator("#username").waitFor();
  const login = new URL(page.url());
  assert.ok(login.origin === issuer && login.pathname === "/login", "Expected the configured tenant's hosted login");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.locator("#login-submit").click();
  await page.waitForURL(`${baseURL}/private`);
  const me = await page.request.get("/api/me");
  assert.equal(me.status(), 200);
  assert.ok((await me.json()).subject);
  const account = await page.request.get("/api/account");
  if (process.env.SIGILEN_ACCOUNT_SCOPES?.split(/\s+/).includes("account:profile:read")) {
    assert.equal(account.status(), 200);
    const profile = await account.json();
    assert.ok(profile.username === username, "The account must belong to this fixture");
    if (process.env.SIGILEN_ACCOUNT_SCOPES.split(/\s+/).includes("account:sessions:read")) {
      assert.ok(Number.isSafeInteger(profile.sessionCount) && profile.sessionCount >= 0, "Expected a session count from My Account");
    }
  } else {
    assert.equal(account.status(), 403);
  }
  await page.goto("/account");
  const hosted = await page.getByRole("link", { name: "Security & MFA" }).getAttribute("href");
  assert.ok(hosted && new URL(hosted).origin === issuer);
  assert.equal((await page.goto(hosted)).status(), 200);
  assert.equal(new URL(page.url()).pathname, "/account/security");
  await page.goto("/");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: "Signed out" }).waitFor();
  assert.equal((await page.request.get("/api/me")).status(), 401);
  assert.equal((await page.request.get("/api/account")).status(), 401);
});
