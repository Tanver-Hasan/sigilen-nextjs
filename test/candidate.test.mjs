import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { generateKeyPair, jwtVerify } from "jose";
import { startIssuer } from "./issuer.mjs";

// Resolve the unreleased server build in this test process only. Never alter the locked installation.
const candidate = process.env.SIGILEN_SERVER_CANDIDATE;
if (!candidate) throw Error("Set SIGILEN_SERVER_CANDIDATE to the built server SDK checkout");
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@sigilen/server") return { shortCircuit: true, url: pathToFileURL(resolve(candidate, "dist/index.js")).href };
    if (specifier === "next/headers" || specifier === "next/navigation" || specifier === "server-only") {
      return { shortCircuit: true, url: "data:text/javascript,export const headers=undefined,redirect=undefined;" };
    }
    return next(specifier, context);
  },
});
const { createSigilen } = await import("../dist/server.js");

test("SV-18/19 Next.js sends signed PAR with RAR, receives a form JWT and uses the same proof key at the API", async (t) => {
  const baseUrl = "https://app.example.test";
  const fixture = await startIssuer(baseUrl);
  t.after(fixture.close);
  const { issuer, clientId, clientSecret, secret } = fixture;
  const resource = "https://orders.example.test";
  const dpopKey = await generateKeyPair("ES256");
  const requestKey = await generateKeyPair("ES256");
  const details = [{ type: "orders", actions: ["read"] }];
  let params;
  const sdk = createSigilen({
    issuer,
    clientId,
    baseUrl,
    session: { secret },
    clientAuth: { method: "client_secret_basic", clientSecret },
    resources: [resource],
    dpopKey,
    jar: { key: requestKey.privateKey, kid: "test" },
    responseMode: "form_post.jwt",
    async fetch(input, init) {
      const url = new URL(input);
      if (url.pathname.includes(".well-known")) {
        return Response.json({ ...(await (await fetch(url)).json()), pushed_authorization_request_endpoint: `${issuer}/par` });
      }
      if (url.pathname === "/jwks") return fetch(url, init);
      const headers = new Headers(init?.headers);
      const { payload: proof } = await jwtVerify(headers.get("dpop") ?? "", dpopKey.publicKey, { typ: "dpop+jwt" });
      assert.equal(proof.htu, url.href);
      if (url.pathname === "/par") {
        const form = new URLSearchParams(init.body);
        const { payload } = await jwtVerify(form.get("request"), requestKey.publicKey, { issuer: clientId, audience: issuer });
        assert.deepEqual(payload.authorization_details, details);
        assert.equal(payload.response_mode, "form_post.jwt");
        params = new URLSearchParams(Object.entries(payload).filter(([, value]) => typeof value === "string"));
        return Response.json({ request_uri: "urn:example:test", expires_in: 60 }, { status: 201 });
      }
      if (url.pathname === "/token") {
        const response = await fetch(url, init);
        return Response.json({ ...(await response.json()), token_type: "DPoP", authorization_details: details });
      }
      assert.equal(url.origin, resource);
      assert.equal(headers.get("authorization"), "DPoP test-access");
      assert.ok(proof.ath);
      return Response.json({ ok: true });
    },
  });
  const start = await sdk.authorize(new Request(baseUrl), { authorizationDetails: details });
  assert.equal(start.status, 302);
  assert.ok(params);
  const redirect = await fetch(`${issuer}/authorize?${params}`, { redirect: "manual" });
  const callback = new URL(redirect.headers.get("location"));
  const signed = await fixture.signResponse(Object.fromEntries(callback.searchParams));
  const result = await sdk.handlers.POST(
    new Request(`${baseUrl}/api/auth/callback`, {
      method: "POST",
      headers: { cookie: start.headers.get("set-cookie").split(";")[0] },
      body: new URLSearchParams({ response: signed }),
    }),
  );
  assert.equal(result.status, 302);
  const cookie = result.headers
    .getSetCookie()
    .find((value) => value.startsWith("__Host-sigilen_session="))
    .split(";")[0];
  const api = sdk.withAuth(async ({ getAccessToken, fetchWithAuth }) => {
    assert.deepEqual((await getAccessToken({ resource })).authorizationDetails, details);
    return fetchWithAuth(`${resource}/orders`, { resource });
  });
  assert.equal((await api(new Request(baseUrl, { headers: { cookie } }))).status, 200);
  assert.equal(typeof sdk.grants().ciba, "function");
});
