import assert from "node:assert/strict";

// Unlike the local tenant smoke test, the release check must exercise both granted APIs.
const scopes = new Set(process.env.SIGILEN_ACCOUNT_SCOPES?.split(/\s+/));
for (const scope of ["account:profile:read", "account:sessions:read"]) {
  assert.ok(scopes.has(scope), `Staging requires ${scope} in SIGILEN_ACCOUNT_SCOPES`);
}
assert.ok(process.env.SIGILEN_ISSUER?.startsWith("https://"), "Set SIGILEN_ISSUER to the HTTPS staging tenant origin");
await import("./tenant.test.mjs");
