## Choose how to keep sessions

| Mode | What the browser holds | When to use it |
| --- | --- | --- |
| Default | Encrypted HttpOnly cookie containing session state | Small sessions when server-side invalidation of individual app sessions is not required |
| `session.store` | A cookie referencing server-side session state | Shared revocation, larger sessions or back-channel logout |

Use stable configuration across replicas. Keep tenant and client namespaces separate even when sharing a database. Treat stored sessions as sensitive: unlike the [public snapshot](API-reference.md), they can include tokens.

## Lifetimes and refresh

The default rolling interval is one day. The absolute lifetime is seven days. Both are configurable in seconds. An application session expiring and an access token expiring are different events.

- `getSession()` and `requireSession()` read the session. A Server Component cannot persist a new browser cookie.
- Use `withAuth` when calling `getAccessToken`. The server SDK can refresh eligible tokens and the adapter writes pending cookies on the returned response.
- Refresh requires tenant support, the client grant and appropriate scopes. The default `openid profile email` does not request `offline_access`. Enable it explicitly only when needed.
- Exercise concurrent requests and refresh rotation against your actual store, especially with multiple replicas. Do not assume process-local coordination extends to the entire deployment.

## Store contract

Implement these methods on your store and supply it as `session.store` in [explicit configuration](Configuration.md). Alpha.1 exports the `SessionStore` and `StoredSession` types.

| Method | Responsibility |
| --- | --- |
| `get(id)` | Return an unexpired stored session or `null` |
| `set(id, data, expiresAtSec)` | Persist the complete session with an absolute expiry in Unix seconds |
| `delete(id)` | Remove a session by ID; handle an already removed session safely |
| `deleteBy({ sub?, sid? })` | Remove matching sessions within the configured issuer and client. Required for back-channel logout |

Use persistent shared storage with expiration and restricted access. Never keep production sessions solely in an in-memory development store.

### Coordinating multiple replicas

**Alpha.1 candidate:** configure `sessionTransaction` alongside `session: { secret, store }`. Its signature is `<T>(work: () => Promise<T>) => Promise<T>`. This is a store integration point, not a distributed lock supplied by the SDK.

1. Begin an exclusive transaction and bind the store methods to its connection for the duration of `work`. For example, a PostgreSQL store can use request-local transaction context and lock the session row on `get` with `SELECT ... FOR UPDATE`. Every replica must use the same lock and namespace.
2. Invoke `work()` exactly once. The SDK reads the session again before obtaining an access token, so it can see a rotation or logout that occurred while waiting. It does not hold the lock across the application handler.
3. Commit before resolving with the result. On storage failure, roll back and reject. Do not retry `work`, including through a database driver's automatic retry mode: the issuer may have accepted the rotation already. A new sign-in may be necessary.
4. Bound lock waits and keep the transaction alive through the issuer round trip. Ordinary store operations, including callback creation and back-channel `deleteBy`, must still work outside the callback and respect active locks. Test logout, concurrent refresh, storage outages and crash recovery against the actual store.

With no `sessionTransaction`, the SDK deduplicates refreshes only within one server instance. A shared session table without coordination is not sufficient. The local SQLite test serializes every writer, so it demonstrates correctness for that fixture, not production throughput or multi-host durability.

### PostgreSQL adapter (alpha.1)

`@sigilen/nextjs/postgres` is an optional server-only entry point. Install `pg` in your Node.js app. Apply the package's `postgres.sql` migration once as the schema owner, not on each app start. Give the app role only schema usage and table `SELECT`, `INSERT`, `UPDATE` and `DELETE`. Use a shared writable primary, not a read replica.

```ts
import { createPostgresSessionStore } from "@sigilen/nextjs/postgres";
import { createSigilen, type SigilenOptions } from "@sigilen/nextjs/server";
import type { Pool } from "pg";

export function configureAuth(options: SigilenOptions, pool: Pool) {
  const { store, sessionTransaction } = createPostgresSessionStore(pool, options);
  return createSigilen({ ...options, session: { ...options.session, store }, sessionTransaction });
}
```

Create the pool once per process. Set finite `connectionTimeoutMillis`, `statement_timeout` and `idle_in_transaction_session_timeout` (the last must cover an issuer round trip). Register a pool `error` handler for idle connections. Configure TLS with certificate verification. Rows and backups contain sensitive session material in JSONB; use encrypted storage, restricted access and redacted logs. Expired sessions are ignored on read. Schedule removal of expired rows using the `expires_at` index and your retention policy.

The adapter locks one `(issuer, client_id, id)` row at a time with a five-second transaction lock timeout. A database outage during a protected read, token write, callback or logout returns a private `503` with the default handlers. `getSession()` throws on unavailable storage rather than returning a signed-out snapshot. Do not replay a failed mutation or refresh: after an uncertain commit the issuer may already have rotated the token. Restore connectivity, check state and require fresh sign-in if needed.

### Size the pool and monitor recovery

Budget connections for the **peak** number of processes, including old and new replicas during a rollout. For one pool per process, keep `pool.max * peak_processes` below the connections available after reserving space for administration, migrations and other applications. If 60 connections remain and six processes may run at once, ten per process is the ceiling, not a recommended default. Leave headroom and test under representative load.

- Track `pool.totalCount`, `pool.idleCount`, `pool.waitingCount`, checkout latency, database lock waits, and the rates of `503` and refused renewals. Count by route and status, not by subject or session. Alert on sustained queue growth or elevated failures against your normal traffic baseline.
- **Pool exhausted:** distinguish connection checkout waits from lock waits and issuer latency. Check for unreleased clients and a rollout exceeding the connection budget. Reduce concurrency before increasing the pool. A timed-out checkout must not start token renewal.
- **Session row blocked:** a renewal holds a row lock across the issuer request. Check issuer latency and database transaction duration. Keep transaction timeouts bounded but longer than the expected issuer call. Do not bypass the lock or clear the store to relieve pressure.
- **Connection lost:** verify the configured endpoint is the writable primary and that new connections succeed. A rollback cannot undo an issuer-side rotation. Never replay a token exchange or account change automatically. Check the operation's result first; require fresh sign-in for an uncertain grant.
- **Recovery check:** confirm the queue drains and `503` rates return to baseline. Use the [deployed example check](Testing-and-upgrades.md) on a disposable account. Confirm access on both replicas, then logout and denial on both. Escalate if revocation does not propagate; do not treat a failed logout as success.

The disposable PostgreSQL checks exercise a three-connection pool per replica, a separate saturated single-connection pool, a lost connection and a five-second row lock timeout. They do not measure the deployment's sustained capacity or test a managed database promotion. See [Session monitoring](Session-monitoring.md) for application-side timings, alerts and recovery verification.

### Session key rotation

Use explicit `session.secret` arrays. First deploy `[old, next]` to **all** replicas so both keys are readable. Then roll out `[next, old]`: only the first key encrypts new cookies. Keep the previous key until old sessions and in-flight login transactions expire, or plan a forced sign-in. Finally deploy `[next]`. For suspected key compromise, retire the compromised key immediately instead of using an overlap period.

## Signed back-channel logout

**Alpha.1 only.** To let the issuer invalidate application sessions without a browser visit:

1. Implement the store contract including `deleteBy`. Index the stored `sub` and `oidcSid` in the correct namespace.
2. Set `backchannelLogout: true` and `session: { secret, store }` on the same `createSigilen` configuration. A store without `deleteBy` is rejected.
3. Register `https://app.example.com/api/auth/backchannel-logout` with the issuer using your actual HTTPS app origin. The existing `[action]` handler must export `POST`.
4. Test with a disposable account. After the issuer sends a valid signed logout event, verify that an already-open browser can no longer call a protected API on any replica.

The issuer sends a signed `logout_token` by form POST. Do not link to this endpoint or use it for a sign-out button. Browser logout uses `POST /api/auth/logout` with a matching origin.

## Deployment checklist

- Use the Node.js runtime and a root-mounted Next.js app. Configure `SIGILEN_BASE_URL` as the external HTTPS origin, not an internal proxy hostname.
- Register the exact callback, post-logout URL and any hosted account return URL. Do not pass callbacks through login middleware or rewrite their paths.
- Store secrets in your deployment's server-only secret manager. Keep the session secret stable between deployments. Plan secret rotation and test how it affects active sessions.
- Forward the browser `Origin`, request cookies and **every** `Set-Cookie` header. Verify your platform's cookie and header size limits with representative real tokens.
- Preserve `private, no-store` on authenticated responses. Never publicly cache session-dependent HTML. Redact authorization queries, cookies, profile data and bearer headers from logs.
- Run [release checks](Testing-and-upgrades.md) before rollout. Test sign-in and logout through the actual proxy, not just on loopback.
