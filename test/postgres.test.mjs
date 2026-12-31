import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPostgresSessionStore } from "../dist/postgres.js";
import { testPool } from "./replicas/pool.mjs";

test("SV-16 PostgreSQL locks reads, rolls back failed writes and scopes expiry and logout to the issuer and client", async (t) => {
  const pool = testPool();
  t.after(() => pool.end());
  // The initial CREATE TABLE must succeed. Never reuse or reset an existing table.
  await pool.query(readFileSync(new URL("../postgres.sql", import.meta.url), "utf8"));
  const issuer = "https://one.example.test";
  const otherIssuer = "https://two.example.test";
  const app = createPostgresSessionStore(pool, { issuer, clientId: "app" });
  const otherTenant = createPostgresSessionStore(pool, { issuer: otherIssuer, clientId: "app" });
  const otherClient = createPostgresSessionStore(pool, { issuer, clientId: "other" });
  const now = Math.floor(Date.now() / 1000);
  const data = {
    id: "same-id",
    user: { iss: issuer, sub: "user" },
    sub: "user",
    oidcSid: "first",
    createdAt: now,
    lastActiveAt: now,
    authTime: null,
    scope: "openid",
    resources: [],
    accessTokens: [],
    idToken: null,
    refreshToken: null,
  };
  const { store, sessionTransaction } = app;
  await store.set(data.id, data, now + 600);
  for (const peer of [otherTenant, otherClient]) {
    assert.equal(await peer.store.get(data.id), null);
    await peer.store.delete(data.id);
    await peer.store.deleteBy({ sub: data.sub });
  }
  assert.deepEqual(await store.get(data.id), data);
  await otherTenant.store.set(data.id, { ...data, user: { ...data.user, iss: otherIssuer } }, now + 600);
  await otherClient.store.set(data.id, data, now + 600);
  await assert.rejects(
    sessionTransaction(async () => {
      assert.deepEqual(await store.get(data.id), data);
      // A second connection cannot lock the same row until the transaction ends.
      await assert.rejects(
        pool.query("SELECT id FROM public.sigilen_sessions WHERE issuer=$1 AND client_id=$2 AND id=$3 FOR UPDATE NOWAIT", [
          issuer,
          "app",
          data.id,
        ]),
        { code: "55P03" },
      );
      await store.delete(data.id);
      throw new Error("cancel transaction");
    }),
    /cancel transaction/,
  );
  assert.deepEqual(await store.get(data.id), data);
  await store.set("expired", { ...data, id: "expired" }, now - 1);
  assert.equal(await store.get("expired"), null);
  await store.set("second", { ...data, id: "second", oidcSid: "second" }, now + 600);
  await store.deleteBy({ sid: "first" });
  assert.equal(await store.get(data.id), null);
  assert.ok(await store.get("second"));
  await store.deleteBy({ sub: data.sub });
  assert.equal(await store.get("second"), null);
  assert.equal((await otherTenant.store.get(data.id)).user.iss, otherIssuer);
  assert.deepEqual(await otherClient.store.get(data.id), data);
});
