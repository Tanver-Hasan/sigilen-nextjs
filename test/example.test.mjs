import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

const baseURL = "http://127.0.0.1:3000";

test("the local example protects the page and API across login and logout", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL });
  page.setDefaultTimeout(10000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.hostname === "127.0.0.1" ? route.continue() : route.abort();
  });
  await page.goto("/");
  assert.ok(await page.getByText("Local test issuer").isVisible(), "Run pnpm demo in another terminal first");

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
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: "Signed out" }).waitFor();
  assert.equal((await page.request.get("/api/me")).status(), 401);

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
