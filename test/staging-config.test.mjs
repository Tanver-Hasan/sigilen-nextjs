import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { checkAuthCookies, checkPrivateResponse } from "./proxy-policy.mjs";

const fixture = {
  SIGILEN_BASE_URL: "http://127.0.0.1:3000",
  SIGILEN_ISSUER: "https://acme.sigilen.example",
  SIGILEN_TEST_USERNAME: "fixture-user",
  SIGILEN_TEST_PASSWORD: "fixture-password",
  SIGILEN_ACCOUNT_SCOPES: "account:profile:read account:sessions:read",
};

function check(env, ...args) {
  const result = spawnSync(process.execPath, ["test/staging.test.mjs", "--check-config", ...args], {
    env,
    encoding: "utf8",
    timeout: 5000,
  });
  assert.ifError(result.error);
  const output = result.stdout + result.stderr;
  assert.doesNotMatch(output, /fixture-user|fixture-password|private-query/);
  return { status: result.status, output };
}

test("staging preflight reports every missing setting without starting a browser", () => {
  const { status, output } = check({});
  assert.equal(status, 1);
  for (const key of Object.keys(fixture)) assert.ok(output.includes(key), key);
});

test("staging preflight rejects unsafe origins and incomplete grants without echoing values", () => {
  const { status, output } = check({
    ...fixture,
    SIGILEN_BASE_URL: "https://fixture-user:fixture-password@app.example.test/?private-query",
    SIGILEN_ISSUER: "http://acme.sigilen.example",
    SIGILEN_ACCOUNT_SCOPES: "account:profile:read",
  });
  assert.equal(status, 1);
  for (const name of ["SIGILEN_BASE_URL", "SIGILEN_ISSUER", "account:sessions:read"]) assert.ok(output.includes(name), name);
});

test("staging preflight accepts loopback or HTTPS apps but never claims the tenant passed", () => {
  for (const base of [fixture.SIGILEN_BASE_URL, "https://app.example.test"]) {
    const { status, output } = check({ ...fixture, SIGILEN_BASE_URL: base });
    assert.equal(status, 0);
    assert.match(output, /No tenant requests/);
  }
});

test("SV-07 deployment preflight requires non-loopback HTTPS origins and both read scopes", () => {
  const deployed = { ...fixture, SIGILEN_BASE_URL: "https://app.example.test" };
  for (const invalid of [
    fixture,
    { ...deployed, SIGILEN_BASE_URL: "https://127.0.0.1:3000" },
    { ...deployed, SIGILEN_BASE_URL: "https://[::1]" },
    { ...deployed, SIGILEN_ISSUER: "https://tenant.localhost" },
    { ...deployed, SIGILEN_ACCOUNT_SCOPES: "account:profile:read" },
  ]) {
    assert.equal(check(invalid, "--deployment").status, 1);
  }
  const { status, output } = check(deployed, "--deployment");
  assert.equal(status, 0);
  assert.match(output, /No tenant requests/);
});

test("SV-03/07/09 proxy checks catch dropped cookie headers and never print cookie values", () => {
  const flags = "; Secure; HttpOnly; SameSite=Lax; Path=/";
  const txn = "__Host-sigilen_txn_example";
  const cleared = `${txn}=; Max-Age=0${flags}`;
  const session = `__Host-sigilen_session=fixture-private${flags}`;
  assert.equal(checkAuthCookies("login", [`${txn}=fixture-private${flags}`]), txn);
  checkAuthCookies("callback", [cleared, session], txn);
  checkAuthCookies("callback", [cleared, ...[0, 1].map((i) => session.replace("session=", `session.${i}=`))], txn);
  checkAuthCookies("logout", [`__Host-sigilen_session=; Max-Age=0${flags}`]);
  for (const headers of [
    [session],
    [cleared],
    [cleared, session.replace("; Secure", "")],
    [cleared, session + "; Domain=example.test"],
    [cleared, session.replace("HttpOnly", "")],
    [cleared, session.replace("SameSite=Lax", "SameSite=None")],
  ]) {
    assert.throws(
      () => checkAuthCookies("callback", headers, txn),
      (error) => !String(error).includes("fixture-private"),
    );
  }
  assert.throws(() => checkAuthCookies("logout", [session]));
});

test("SV-09 proxy policy rejects cache hits, conflicting directives and missing referrer protection", () => {
  const headers = { "cache-control": "private, no-store", "referrer-policy": "no-referrer" };
  checkPrivateResponse(headers);
  for (const extra of [
    { "cache-control": "private, no-store, public" },
    { "cache-control": "private, no-store, s-maxage=60" },
    { age: "3" },
    { "cf-cache-status": "HIT" },
    { "referrer-policy": "origin" },
  ]) {
    assert.throws(() => checkPrivateResponse({ ...headers, ...extra }));
  }
});
