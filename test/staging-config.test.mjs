import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const fixture = {
  SIGILEN_BASE_URL: "http://127.0.0.1:3000",
  SIGILEN_ISSUER: "https://acme.sigilen.example",
  SIGILEN_TEST_USERNAME: "fixture-user",
  SIGILEN_TEST_PASSWORD: "fixture-password",
  SIGILEN_ACCOUNT_SCOPES: "account:profile:read account:sessions:read",
};

function check(env) {
  const result = spawnSync(process.execPath, ["test/staging.test.mjs", "--check-config"], { env, encoding: "utf8", timeout: 5000 });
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
