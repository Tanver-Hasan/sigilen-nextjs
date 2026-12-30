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
