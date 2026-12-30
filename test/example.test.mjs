import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const baseURL = "http://127.0.0.1:3217";

test("the local example protects the page and API across login and logout", async (t) => {
  const app = spawn(process.execPath, ["test/demo.mjs", "--production"], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(async () => {
    if (app.exitCode === null) {
      const exit = once(app, "exit");
      app.kill("SIGTERM");
      await exit;
    }
  });
  let listening = false;
  app.stdout.on("data", (chunk) => {
    if (/ready in/i.test(chunk.toString())) listening = true;
  });
  for (let i = 0; i < 150 && !listening && app.exitCode === null; i++) await sleep(100);
  assert.ok(listening, "Next.js did not start on port 3217");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL });
  page.setDefaultTimeout(10000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.hostname === "127.0.0.1" ? route.continue() : route.abort();
  });
  await page.goto("/");
  await page.getByText("Local test issuer").waitFor();
  async function accountResponse(status) {
    const response = await page.request.get("/api/account", { maxRedirects: 0 });
    assert.equal(response.status(), status);
    assert.match(response.headers()["cache-control"] ?? "", /\bprivate\b/i);
    assert.match(response.headers()["cache-control"] ?? "", /\bno-store\b/i);
    return response.json();
  }
  assert.equal((await accountResponse(401)).error, "login_required");

  const send = page.getByRole("button", { name: "Send request" });
  await send.click();
  await page.locator("output").getByText("401").waitFor();
  await page.getByText("Open protected page", { exact: false }).click();
  await page.getByRole("heading", { name: "Signed in as Alex Chen" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/private");
  await page.getByText("Back to session tester", { exact: false }).click();
  await page.getByRole("heading", { name: "Alex Chen" }).waitFor();
  assert.doesNotMatch(await page.content(), /test-access|never-render-this/);
  assert.doesNotMatch(await page.evaluate(() => document.cookie), /sigilen_session/);
  await send.click();
  await page.locator("output").getByText("200").waitFor();
  assert.match(await page.locator("output").innerText(), /demo-user/);
  await page.getByRole("link", { name: "My Account" }).click();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.getByRole("heading", { name: "My Account" }).waitFor();
  assert.deepEqual(await accountResponse(200), { username: "alex", updatedAt: null, sessionCount: 0 });
  await send.click();
  await page.locator("output").getByText("200").waitFor();
  assert.match(await page.locator("output").innerText(), /"username": "alex"/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole("link", { name: "Security & MFA" }).click();
  await page.getByRole("heading", { name: "Demo account" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/account/security");
  await page.getByText("Return to the app").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: "Signed out" }).waitFor();
  assert.equal((await page.request.get("/api/me")).status(), 401);
  assert.equal((await accountResponse(401)).error, "login_required");

  await page.setViewportSize({ width: 360, height: 740 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/api/me", async (route) => {
    await blocked;
    await route.abort();
  });
  await send.click();
  await page.getByText("Waiting for /api/me...").waitFor();
  release();
  await page.getByText(/No JSON response/).waitFor();
});
