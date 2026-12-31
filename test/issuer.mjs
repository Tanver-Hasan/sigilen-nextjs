import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

// Test fixture only. Always signs in a fictional user; never accepts real credentials.
export async function startIssuer(
  baseUrl,
  { expiresIn = 3600, rejectRefresh = false, wrongNonce = false, grantedScope = "", acr = "", signedInSecondsAgo = 0 } = {},
) {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const jwk = await exportJWK(publicKey);
  const clientId = "next-demo";
  const clientSecret = randomBytes(32).toString("hex");
  const callback = `${baseUrl}/api/auth/callback`;
  const codes = new Map();
  const refreshScopes = new Map();
  let refreshRequests = 0;
  const server = createServer((req, res) => {
    res.setHeader("cache-control", "no-store");
    function json(status, data) {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    }
    async function respond() {
      const { pathname, searchParams: params } = new URL(req.url, issuer);
      if (pathname === "/.well-known/openid-configuration") {
        return json(200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          authorization_response_iss_parameter_supported: true,
          id_token_signing_alg_values_supported: ["ES256"],
        });
      }
      if (pathname === "/jwks") return json(200, { keys: [{ ...jwk, kid: "demo" }] });
      if (pathname.startsWith("/account/") && params.get("client_id") === clientId && params.get("redirect_uri") === `${baseUrl}/`) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(
          `<title>Demo account</title><h1>Demo account</h1><p>This local issuer does not change account data.</p><a href="${baseUrl}/?result=cancelled">Return to the app</a>`,
        );
      }
      if (pathname.startsWith("/me/v1/")) {
        if (req.headers.authorization !== "Bearer test-access") return json(401, { error: "invalid_token" });
        if (pathname === "/me/v1/profile") {
          return json(200, { sub: "demo-user", username: "alex", updated_at: null, attributes: [] });
        }
        if (pathname === "/me/v1/sessions") return json(200, { sessions: [] });
        return json(404, {});
      }
      if (pathname === "/authorize") {
        if (
          params.get("client_id") !== clientId ||
          params.get("redirect_uri") !== callback ||
          params.get("code_challenge_method") !== "S256" ||
          !params.get("code_challenge") ||
          !params.get("nonce") ||
          !params.get("state")
        )
          return json(400, { error: "invalid_request" });
        const code = crypto.randomUUID();
        if (codes.size >= 100) codes.delete(codes.keys().next().value);
        codes.set(code, {
          challenge: params.get("code_challenge"),
          nonce: params.get("nonce"),
          scope: grantedScope || params.get("scope"),
          expires: Date.now() + 60000,
        });
        const query = new URLSearchParams({ code, state: params.get("state"), iss: issuer });
        res.writeHead(302, { location: `${callback}?${query}` });
        return res.end();
      }
      if (pathname !== "/token" || req.method !== "POST") return json(404, {});
      if (req.headers.authorization !== `Basic ${btoa(`${clientId}:${clientSecret}`)}`) {
        return json(401, { error: "invalid_client" });
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "refresh_token") {
        refreshRequests++;
        const refresh = form.get("refresh_token");
        const scope = refreshScopes.get(refresh);
        if (rejectRefresh || !scope) return json(400, { error: "invalid_grant" });
        refreshScopes.delete(refresh);
        const rotated = crypto.randomUUID();
        refreshScopes.set(rotated, scope);
        return json(200, { access_token: "test-renewed", refresh_token: rotated, token_type: "Bearer", expires_in: 3600, scope });
      }
      const code = form.get("code");
      const txn = codes.get(code);
      codes.delete(code);
      const challenge = createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url");
      if (!txn || txn.expires <= Date.now() || challenge !== txn.challenge || form.get("redirect_uri") !== callback) {
        return json(400, { error: "invalid_grant" });
      }
      const idToken = await new SignJWT({
        ...(acr && { acr, auth_time: Math.floor(Date.now() / 1000) - signedInSecondsAgo }),
        nonce: wrongNonce ? "wrong" : txn.nonce,
        name: "Alex Chen",
        email: "alex@example.test",
        org_id: "org_demo",
        org_name: "Northwind",
        org_roles: ["member"],
        internal_note: "never-render-this",
      })
        .setProtectedHeader({ alg: "ES256", kid: "demo" })
        .setIssuer(issuer)
        .setSubject("demo-user")
        .setAudience(clientId)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
      const refresh = crypto.randomUUID();
      if (expiresIn < 60) refreshScopes.set(refresh, txn.scope);
      json(200, {
        access_token: "test-access",
        ...(grantedScope ? { scope: grantedScope } : {}),
        ...(expiresIn < 60 ? { refresh_token: refresh } : {}),
        token_type: "Bearer",
        expires_in: expiresIn,
        id_token: idToken,
      });
    }
    respond().catch(() => json(500, { error: "fixture_failed" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const issuer = `http://127.0.0.1:${server.address().port}`;
  return {
    issuer,
    refreshRequests: () => refreshRequests,
    clientId,
    clientSecret,
    baseUrl,
    secret: randomBytes(32).toString("hex"),
    async signResponse(claims) {
      return new SignJWT(claims)
        .setProtectedHeader({ alg: "ES256", kid: "demo", typ: "oauth-authz-res+jwt" })
        .setIssuer(issuer)
        .setAudience(clientId)
        .setIssuedAt()
        .setExpirationTime("1m")
        .sign(privateKey);
    },
    async logoutToken() {
      return new SignJWT({ events: { "http://schemas.openid.net/event/backchannel-logout": {} } })
        .setProtectedHeader({ alg: "ES256", kid: "demo", typ: "logout+jwt" })
        .setIssuer(issuer)
        .setSubject("demo-user")
        .setAudience(clientId)
        .setJti(crypto.randomUUID())
        .setIssuedAt()
        .setExpirationTime("1m")
        .sign(privateKey);
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
