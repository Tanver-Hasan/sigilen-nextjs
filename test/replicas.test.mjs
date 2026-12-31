import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as forward } from "node:http";
import { createServer, request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHistogram } from "node:perf_hooks";
import test from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { startIssuer } from "./issuer.mjs";
import { checkAuthCookies, checkPrivateResponse } from "./proxy-policy.mjs";
import { testPool } from "./replicas/pool.mjs";

async function startReplica(t, env, name, port) {
  const app = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "test/replicas", "-H", "127.0.0.1", "-p", String(port)],
    {
      env: { ...env, FIXTURE_REPLICA: name, HOME: process.env.HOME, PATH: process.env.PATH, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  t.after(async () => {
    if (app.exitCode === null && app.signalCode === null) {
      const done = once(app, "exit");
      app.kill("SIGTERM");
      await done;
    }
  });
  let ready = false;
  app.stdout.on("data", (chunk) => {
    if (/ready in/i.test(String(chunk))) ready = true;
  });
  app.stderr.resume();
  for (let i = 0; i < 150 && !ready && app.exitCode === null; i++) await pause(100);
  assert.ok(ready, `Replica ${name} did not start on ${port}`);
}

const postgres = process.argv.includes("--postgres");
const benchmark = process.argv.includes("--benchmark");

async function measureReads(t, signIn, call, fixture) {
  const sessions = [];
  for (let i = 0; i < 8; i++) sessions.push(await signIn());
  const refreshes = fixture.refreshRequests();
  const latency = createHistogram();
  const counts = { a: 0, b: 0 };
  async function read(replica, cookie) {
    const response = await call(replica, "/api/protected", cookie);
    assert.equal(response.status, 200);
    const body = JSON.parse(response.body);
    assert.ok(body.replica === replica && body.sub === "demo-user", "Unexpected fixture identity or replica");
  }

  // Warm both processes and rotate each short-lived grant before starting the clock.
  for (const cookie of sessions) {
    await read("a", cookie);
    await read("b", cookie);
  }
  assert.equal(fixture.refreshRequests() - refreshes, sessions.length);
  const start = performance.now();
  await Promise.all(
    sessions.map(async (cookie, index) => {
      let replica = index % 2 ? "b" : "a";
      while (performance.now() - start < 60_000) {
        const before = process.hrtime.bigint();
        await read(replica, cookie);
        latency.record(process.hrtime.bigint() - before);
        counts[replica]++;
        replica = replica === "a" ? "b" : "a";
      }
    }),
  );
  const seconds = (performance.now() - start) / 1000;
  assert.equal(fixture.refreshRequests() - refreshes, sessions.length, "Unexpected refresh during measured reads");
  const ms = (p) => Number((latency.percentile(p) / 1e6).toFixed(2));
  t.diagnostic(
    JSON.stringify({
      seconds: Number(seconds.toFixed(3)),
      sessions: sessions.length,
      requests: latency.count,
      replicas: counts,
      requestsPerSecond: Math.round(latency.count / seconds),
      latencyMs: { p50: ms(50), p95: ms(95), p99: ms(99) },
    }),
  );
}

test(
  `SV-07/10/13/16 HTTPS replicas: key rollout, one rotation and logout (${postgres ? "PostgreSQL" : "SQLite"})`,
  { timeout: benchmark ? 150000 : 60000 },
  async (t) => {
    if (postgres) assert.ok(process.env.SIGILEN_TEST_POSTGRES_PORT && process.env.SIGILEN_TEST_POSTGRES_PASSWORD, "PostgreSQL required");
    const dir = mkdtempSync(join(tmpdir(), "next-replicas-"));
    const key = join(dir, "key.pem"),
      cert = join(dir, "cert.pem");
    try {
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-subj",
          "/CN=localhost",
          "-addext",
          "subjectAltName=IP:127.0.0.1",
          "-keyout",
          key,
          "-out",
          cert,
        ],
        { stdio: "ignore" },
      );
      const ca = readFileSync(cert);
      const ports = { a: 3278, b: 3279 };
      const proxy = createServer({ key: readFileSync(key), cert: ca }, (req, res) => {
        const port = ports[req.headers["x-test-replica"] === "b" ? "b" : "a"];
        const upstream = forward(
          { host: "127.0.0.1", port, method: req.method, path: req.url, headers: { ...req.headers, "x-forwarded-proto": "https" } },
          (reply) => {
            res.writeHead(reply.statusCode, reply.headers);
            reply.pipe(res);
          },
        );
        upstream.on("error", () => res.writeHead(502).end());
        req.pipe(upstream);
      });
      proxy.listen(0, "127.0.0.1");
      await once(proxy, "listening");
      t.after(() => new Promise((resolve) => proxy.close(resolve)));
      const origin = `https://127.0.0.1:${proxy.address().port}`;
      const fixture = await startIssuer(origin, { expiresIn: 1 });
      t.after(fixture.close);
      const env = {
        FIXTURE_ORIGIN: origin,
        FIXTURE_ISSUER: fixture.issuer,
        FIXTURE_CLIENT: fixture.clientId,
        FIXTURE_SECRET: fixture.clientSecret,
        FIXTURE_DATABASE: join(dir, "sessions.sqlite"),
        ...(postgres && {
          SIGILEN_TEST_POSTGRES_PORT: process.env.SIGILEN_TEST_POSTGRES_PORT,
          SIGILEN_TEST_POSTGRES_PASSWORD: process.env.SIGILEN_TEST_POSTGRES_PASSWORD,
        }),
      };
      const keys = [fixture.secret, crypto.randomUUID()];
      await Promise.all(
        Object.entries(ports).map(([name, port]) =>
          startReplica(t, { ...env, FIXTURE_SESSION: JSON.stringify(name === "a" ? keys : [...keys].reverse()) }, name, port),
        ),
      );
      async function call(replica, path, cookie = "", method = "GET", form) {
        const url = new URL(path, origin);
        assert.ok(url.origin === origin);
        const headers = { origin, cookie, "x-test-replica": replica };
        if (form) headers["content-type"] = "application/x-www-form-urlencoded";
        const req = request(url, { method, ca, headers, signal: AbortSignal.timeout(15000) });
        req.end(form?.toString());
        const [response] = await once(req, "response");
        let body = "";
        for await (const part of response) body += part;
        checkPrivateResponse(response.headers);
        return { status: response.statusCode, headers: response.headers, body };
      }
      async function signIn() {
        const begin = await call("a", "/api/auth/login");
        assert.equal(begin.status, 302);
        const transaction = checkAuthCookies("login", begin.headers["set-cookie"]);
        assert.ok(new URL(begin.headers.location).origin === fixture.issuer);
        const authorize = await fetch(begin.headers.location, { redirect: "manual", signal: AbortSignal.timeout(5000) });
        assert.equal(authorize.status, 302);
        const txn = begin.headers["set-cookie"].map((c) => c.split(";")[0]).join("; ");
        const callback = await call("b", authorize.headers.get("location"), txn);
        assert.equal(callback.status, 302);
        checkAuthCookies("callback", callback.headers["set-cookie"], transaction);
        const session = callback.headers["set-cookie"].find((c) => c.startsWith("__Host-sigilen_session="));
        assert.ok(session);
        return session.split(";")[0];
      }
      const cookie = await signIn();
      const read = (replica) => call(replica, "/api/protected", cookie);
      await t.test("SV-10 a burst of 24 requests on two replicas shares a single rotation", async () => {
        const replicas = Array.from({ length: 24 }, (_, i) => (i % 2 ? "b" : "a"));
        const replies = await Promise.all(replicas.map(read));
        for (const [index, reply] of replies.entries()) {
          assert.equal(reply.status, 200);
          assert.deepEqual(JSON.parse(reply.body), { sub: "demo-user", replica: replicas[index] });
        }
        assert.equal(fixture.refreshRequests(), 1);
      });
      if (postgres) {
        await t.test("SV-09/16 a row lock timeout returns a private 503 and releases the connection", async (t) => {
          const pool = testPool();
          t.after(() => pool.end());
          const held = await pool.connect();
          try {
            await held.query("BEGIN");
            const lock = await held.query("SELECT 1 FROM public.sigilen_sessions WHERE issuer=$1 AND client_id=$2 FOR UPDATE", [
              fixture.issuer,
              fixture.clientId,
            ]);
            assert.equal(lock.rowCount, 1);
            const response = await read("a");
            assert.equal(response.status, 503);
            assert.ok(!response.headers["set-cookie"], "Storage failure must not replace the session cookie");
            const failure = JSON.parse(response.body);
            assert.ok(typeof failure.requestId === "string" && failure.requestId.length > 0);
            assert.ok(failure.error === "service_unavailable" && Object.keys(failure).length === 2);
          } finally {
            try {
              await held.query("ROLLBACK");
            } finally {
              held.release(true);
            }
          }
          for (const name of ["a", "b"]) assert.equal((await read(name)).status, 200);
        });
      }
      assert.equal(fixture.refreshRequests(), 1);
      const logout = await call("b", "/api/auth/logout", cookie, "POST");
      assert.equal(logout.status, 302);
      checkAuthCookies("logout", logout.headers["set-cookie"]);
      for (const name of ["a", "b"]) assert.equal((await read(name)).status, 401);
      const first = await signIn();
      const second = await signIn();
      assert.equal((await call("a", "/api/protected", first)).status, 200);
      assert.equal((await call("b", "/api/protected", second)).status, 200);
      const form = new URLSearchParams({ logout_token: await fixture.logoutToken() });
      assert.equal((await call("a", "/api/auth/backchannel-logout", "", "POST", form)).status, 200);
      for (const name of ["a", "b"]) {
        for (const session of [first, second]) assert.equal((await call(name, "/api/protected", session)).status, 401);
      }
      if (benchmark) {
        await t.test("60s sustained protected reads across two replicas", (t) => measureReads(t, signIn, call, fixture));
      }
    } finally {
      // Register last, after the server teardown hooks close their SQLite handles.
      t.after(() => rmSync(dir, { recursive: true }));
    }
  },
);
