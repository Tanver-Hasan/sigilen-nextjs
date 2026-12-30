import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

// Test fixture only. Always signs in a fictional user; never accepts real credentials.
export async function startIssuer(baseUrl, { expiresIn = 3600, rejectRefresh = false, wrongNonce = false } = {}) {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const jwk = await exportJWK(publicKey);
  const clientId = "next-demo";
  const clientSecret = randomBytes(32).toString("hex");
  const callback = `${baseUrl}/api/auth/callback`;
  const codes = new Map();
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
        codes.set(code, { challenge: params.get("code_challenge"), nonce: params.get("nonce"), expires: Date.now() + 60000 });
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
        if (rejectRefresh || form.get("refresh_token") !== "test-refresh") return json(400, { error: "invalid_grant" });
        return json(200, { access_token: "test-renewed", refresh_token: "test-rotated", token_type: "Bearer", expires_in: 3600 });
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
      json(200, {
        access_token: "test-access",
        ...(expiresIn < 60 ? { refresh_token: "test-refresh" } : {}),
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
    clientId,
    clientSecret,
    baseUrl,
    secret: randomBytes(32).toString("hex"),
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
