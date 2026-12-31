# @sigilen/nextjs

Open source under the [MIT License](LICENSE). See the [security policy](SECURITY.md) for private reporting and incident guidance.

[SDK Wiki](https://github.com/Tanver-Hasan/sigilen-nextjs/wiki) | [Quickstart](docs/wiki/Quickstart.md) | [API reference](docs/wiki/API-reference.md) | [My Account](docs/wiki/My-Account.md) | [Troubleshooting](docs/wiki/Troubleshooting.md)

Next.js 16 App Router, React 19, Node.js 22+. This [GitHub prerelease](https://github.com/Tanver-Hasan/sigilen-nextjs/releases/tag/v0.1.0-alpha.2) is not published on npm. It adapts the [Sigilen server SDK](https://github.com/Tanver-Hasan/sigilen-server-nodejs) for a confidential web application. No middleware, client secret in the browser, or second SPA session.

```sh
npm install https://github.com/Tanver-Hasan/sigilen-nextjs/releases/download/v0.1.0-alpha.2/sigilen-nextjs-0.1.0-alpha.2.tgz
```

Use this command in an npm-managed app, commit the lockfile and continue to [App Router setup](#add-to-another-app-router-app). By default pnpm 12 rejects the nested GitHub tarball dependencies (`ERR_PNPM_EXOTIC_SUBDEP`). Keep that policy enabled and use the source demo below for evaluation rather than mixing package managers in one project.

## Try it without credentials

Run from the root of this repository with pnpm 12:

```sh
pnpm install --frozen-lockfile
pnpm demo
```

Open **http://127.0.0.1:3000** (not `localhost`). Send a request while signed out: `/api/me` returns `401`. Open the protected page. The local test issuer signs you in as Alex Chen and returns you to `/private`. Go back and send another request: `200`. Sign out and check for `401` again.

`pnpm demo` starts an ephemeral issuer and Next dev server on loopback. It uses the actual SDK, redirects, PKCE, JWKS verification and encrypted cookies, **not** a live Sigilen tenant. It does not authenticate real people. Never expose it via a tunnel or use the fixture in production. Stop with Ctrl+C. Restarting creates fresh keys.

## Use a Sigilen tenant

1. Register a confidential Web Application with `client_secret_basic` and scopes `openid profile email`. Use **`http://127.0.0.1:3000/api/auth/callback`** as the exact OAuth redirect URI. Register **`http://127.0.0.1:3000/`** as both an additional redirect URI for hosted My Account and a post-logout redirect URI.
2. Copy `example/.env.example` to `example/.env.local`. Fill in the issuer, client ID, client secret and a fresh session secret (`openssl rand -hex 32`). Do not reuse session secrets across issuers, clients or deployments. Never use `NEXT_PUBLIC_` for secrets.
3. Stop demo mode, run `pnpm dev`, and visit the registered origin. Sign in or create an account if your tenant permits signup. Use HTTPS and update both registered URLs for production. Keep authorization query strings and cookies out of access logs.

### Deployment safeguards

- Generate a separate random session secret for each application, issuer and environment. Do not use the OAuth client credential as a session key. Every key in a rotation list must be distinct and nonblank. Changing a key without overlap can sign users out.
- Use positive whole seconds for `session.rollingSeconds` and `session.absoluteSeconds`. Keep the defaults unless your application's policy calls for different lifetimes.
- Register organization restrictions with a nonblank, server-selected `organizationId` and optional nonblank `role`. `withAuth` binds those values when the handler is created. Check current authorization for the requested resource separately.
- Request only the account scopes you need. Keep keys, tokens, callback queries and private account data out of logs, telemetry and client responses.

## Add to another App Router app

Install the GitHub archive as shown above. Both `@sigilen/server` and `@sigilen/auth` come from pinned GitHub releases. Set `SIGILEN_ISSUER`, `SIGILEN_BASE_URL` (public origin only), `SIGILEN_CLIENT_ID`, `SIGILEN_CLIENT_SECRET` and `SIGILEN_SESSION_SECRET` in your server environment.

```ts
// auth.ts
import { createSigilen } from "@sigilen/nextjs/server";

export const sigilen = createSigilen();
```

```ts
// app/api/auth/[action]/route.ts
import { sigilen } from "../../../../auth";

export const { GET, POST } = sigilen.handlers;
```

Use native links for `GET /api/auth/login` and `GET /api/auth/signup`, not a prefetched Next link. Append `?returnTo=%2Fprivate` to return to an app path. The SDK owns `GET /api/auth/callback`. Sign out with a same-origin form; GET logout is rejected.

```tsx
// app/page.tsx
import { sigilen } from "../auth";

export default async function Home() {
  const session = await sigilen.getSession();
  if (!session) return <a href="/api/auth/login">Sign in</a>;
  return (
    <form action="/api/auth/logout" method="post">
      {session.user.name ?? session.user.sub}
      <button type="submit">Sign out</button>
    </form>
  );
}
```

- `await sigilen.requireSession("/private")` returns a session or redirects to login. Check access in **each** protected page, action and data operation, not just a shared layout. With Cache Components, put request-time reads under `Suspense`.
- `await sigilen.getSession(request?)` reads the encrypted cookie. Server Components cannot persist renewal or deletion cookies. To renew sessions or request API tokens, use `withAuth` in a Route Handler.
- `SigilenProvider` from `@sigilen/nextjs/client` accepts `session={session}`. Descendants can use `useSession()` and `useAuth()` to render the **last server snapshot** (user, organization, expiry in epoch seconds). No polling or browser token storage. Re-render from the server after auth changes. Client state is never authorization.

```ts
// app/api/me/route.ts
import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(({ session }) =>
  Response.json({ subject: session.user.sub, organization: session.organization?.id ?? null }),
);
```

`withAuth` verifies the application session, requires a matching `Origin` for mutations, returns 401 for anonymous requests, and commits pending cookies on the response. It does **not** authorize a particular resource. Check organization membership, role and ownership on the server. Use the verified subject, not email, as identity within your issuer.

For custom configuration pass a complete `SigilenOptions` object **instead** of relying on environment defaults: `issuer`, `baseUrl`, `clientId`, `clientAuth`, `session`, and optionally `resources`, `scope`, `login: { organization, connection }`, `usePar` or other server options. Login hints are not authorization. Use `scope: "openid profile email offline_access"` only when refresh is needed and enabled. Inside `withAuth`, `await getAccessToken({ resource })` retrieves a server-side grant for a configured resource. Never serialize it or send it to a user-supplied URL. Return a `Response` from the handler so rotated cookies reach the browser.

## My Account

For hosted self-service, render a native link from a Server Component. The issuer owns the UI, sign-in, confirmation and any required MFA. No My Account API grant is needed for hosted pages. The app session and the issuer's browser session are separate.

```tsx
const session = await sigilen.requireSession("/account");
return <a href={sigilen.accountUrl("security")}>Manage sign-in methods</a>;
```

`accountUrl()` defaults to `home`. Other destinations: `profile`, `security`, `passkey`, `password`, `email`, `phone`, `sessions`, `apps`, `delete`. The SDK sends the configured client ID and exact `${baseUrl}/` return URI. This is **not** the OAuth callback. `accountReturnHint(absoluteUrl)` recognizes issuer result strings, and `withoutAccountResult(absoluteUrl)` strips the hint. Never grant permissions, confirm a change or end a session from `?result=`. Read current state from the API or sign in again.

For direct access, grant your confidential application the required scopes on Sigilen's built-in **My Account API** (`my-account`). Add just those scopes to the client and set this on the server, then restart and sign in again:

```dotenv
SIGILEN_ACCOUNT_SCOPES=account:profile:read account:sessions:read
```

Or pass `accountScopes: ["account:profile:read", "account:sessions:read"]` in a complete `SigilenOptions`. The SDK adds the `{issuer}/me/` resource and scopes at login. The default is no account scopes. Use My Account as the only resource for the example. The normal `scope` option alone does not enable account methods.

```ts
// app/api/account/route.ts
import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(async ({ account, session }) => {
  const profile = await account.getProfile();
  if (profile.sub !== session.user.sub) return new Response(null, { status: 403 });
  return Response.json({ username: profile.username });
});
```

Use a separate, same-origin mutation handler for each change. Validate inputs and require explicit user confirmation for destructive actions. Do not expose an arbitrary method dispatcher. Never return token objects, raw exports, enrollment secrets or recovery codes in ordinary session JSON.

| Scope suffix (prefix `account:`)        | Server methods                                                                                                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `profile:read`                          | `getProfile`                                                                                                                                                                                                 |
| `profile:write`                         | `patchProfile`, `startEmailChange`, `verifyEmailChange`, `startPhoneChange`, `verifyPhoneChange`                                                                                                             |
| `authenticators:read`                   | `listAuthenticationMethods`                                                                                                                                                                                  |
| `authenticators:manage`                 | `startTotp`, `verifyTotp`, `startEmailFactor`, `verifyEmailFactor`, `startSmsFactor`, `verifySmsFactor`, `createRecoveryCodes`, `renameAuthenticationMethod`, `deleteAuthenticationMethod`, `changePassword` |
| `sessions:read` / `sessions:manage`     | `listSessions` / `revokeSession`, `revokeOtherSessions`                                                                                                                                                      |
| `consents:read` / `consents:manage`     | `listConsents` / `revokeConsent`                                                                                                                                                                             |
| `identities:read` / `identities:manage` | `listIdentities` / `unlinkIdentity`                                                                                                                                                                          |
| `delete`                                | `deleteAccount`                                                                                                                                                                                              |

**Export:** `account.exportData()` requires tenant opt-in, a fresh sign-in meeting tenant policy and all five read scopes: `account:profile:read`, `account:authenticators:read`, `account:identities:read`, `account:consents:read` and `account:sessions:read`. Do not add these to a profile-only application.

**Passkeys:** For a Next.js web client, link to `sigilen.accountUrl("passkey")` for enrollment or `sigilen.accountUrl("security")` for management. `account.passkeyEndpoints()` discovers the hosted URLs. Sigilen reserves the direct `startPasskey` and `verifyPasskey` APIs for registered native applications.

My Account uses bearer grants by default and proof-bound requests when `dpopKey` is configured. The adapter does not implement mTLS. An account response requiring stronger authentication returns `401 insufficient_user_authentication`: take the user to the hosted flow or start a fresh sign-in with the appropriate policy. Never automatically repeat a mutation. Successful direct password changes, identity unlinking, account deletion and revoking consent for **this client** clear the app session. Revoking another client's consent does not sign this app out.

## Organizations and logout

`useOrganization()` reads the provider snapshot for display. For a protected handler, pass a trusted organization ID and optionally an exact role as the second argument:

```ts
export const GET = sigilen.withAuth(({ session }) => Response.json({ subject: session.user.sub }), {
  organizationId: "org_example",
  role: "member",
});
```

Missing membership, wrong organization or missing role returns `403` before the handler runs. This checks sign-in claims, not live membership or object ownership. Recheck current permissions in your application for sensitive operations.

For OIDC back-channel logout, supply `backchannelLogout: true` and `session: { secret, store }` with a shared, persistent `SessionStore` implementing `deleteBy`. Scope the store to one issuer and client. Register `POST /api/auth/backchannel-logout` on the application origin. The server SDK validates the signed event; it is not a browser logout form. Cookie-only sessions cannot be centrally revoked. Do not use an in-memory store in production.

For multiple replicas, shared storage alone does not serialize refresh-token rotation. Supply the top-level `sessionTransaction` option alongside `session.store` to run each session operation under your store's exclusive lock. The store must lock before reading the session, keep the lock through any writes, and release it only after commit. Run the supplied callback exactly once; never automatically retry a transaction containing an issuer request. Without this option refresh coordination is process-local. See [Deployment and sessions](docs/wiki/Deployment-and-sessions.md) for the full contract.

### PostgreSQL sessions (optional, Node.js)

For a multi-replica app using PostgreSQL, install `pg` in the app (`@types/pg` for TypeScript). Apply [postgres.sql](postgres.sql) once as the schema owner. The SDK does not migrate the database or create connections. Use one application-owned pool per process, pointing to the same writable database.

```ts
import type { Pool } from "pg";
import { createPostgresSessionStore } from "@sigilen/nextjs/postgres";
import { createSigilen, type SigilenOptions } from "@sigilen/nextjs/server";

// Call once at runtime with your server configuration and an existing pool.
export function configureAuth(options: SigilenOptions, pool: Pool) {
  const { store, sessionTransaction } = createPostgresSessionStore(pool, options);
  return createSigilen({
    ...options,
    session: { ...options.session, store },
    sessionTransaction,
    backchannelLogout: true,
  });
}
```

Always use both returned values. Register the back-channel logout URL before enabling it. Stored JSON contains bearer credentials, **not** just public claims. Restrict database and backup access, encrypt transport and storage, disable parameter logging and schedule expiry cleanup. Configure finite pool and query timeouts, handle idle pool errors, and monitor `503` responses. See [Deployment and sessions](docs/wiki/Deployment-and-sessions.md) for rollout and recovery.

### Monitor shared sessions

With explicit server configuration, pass `onSessionMetric({ operation, outcome, durationMs })` to observe store calls and coordinated transactions. Use `onEvent` for `token_refreshed` and `token_refresh_failed`. A successful store call is not proof that its transaction committed. Keep both callbacks short: the SDK invokes them inline, ignores observer failures and does not wait for delivery. No exporter or network destination is enabled by default.

See [Session monitoring](docs/wiki/Session-monitoring.md) for an OpenTelemetry example, alert criteria and a recovery drill.

## Request-specific authorization

**Advanced authorization:** this release pins [server SDK 0.1.0-alpha.1](https://github.com/Tanver-Hasan/sigilen-server-nodejs/releases/tag/v0.1.0-alpha.1). Configure `dpopKey`, `jar`, `responseMode: "query.jwt" | "form_post.jwt"` or `authorizationDetails` only after setting the corresponding issuer policies. `sigilen.grants()` exposes standalone grants without creating a browser session. See the [authorization guide](https://github.com/Tanver-Hasan/sigilen-nextjs/blob/v0.1.0-alpha.2/docs/wiki/Authorization.md) for examples. No local dependency override is needed.

**Local storage and testing:** `@sigilen/nextjs/sqlite` exports `createSqliteSessionStore(db, { issuer, clientId })` for a dedicated `node:sqlite` `DatabaseSync` connection (Node 22.13+). Configure `PRAGMA busy_timeout` before use. As with PostgreSQL, pass both `session.store` and `sessionTransaction`. The adapter creates its table; protect the database file as a secret, purge expired rows routinely and close the connection on shutdown. Database-wide locking and synchronous calls make this suitable for local or small single-host apps, not a multi-host production cluster. `@sigilen/nextjs/testing` provides `sessionFixture({ issuer, sub })` for storage tests and `sessionSnapshot(sub, organization?)` for React rendering, neither of which authenticates an HTTP request.

`authorize(request, options)` starts a new login with server-selected `LoginOptions` for this request. `stepUp(request, { assuranceLevel: "aal2", maxAge: 300, returnTo: "/billing" })` starts interactive reauthentication. Return that response directly from a Route Handler so the browser receives the transaction cookie. Do not pass arbitrary query parameters through as options. Check the new session again before performing the requested action. Never replay a write automatically.

```ts
export const GET = sigilen.withAuth(
  async ({ fetchWithAuth }) => {
    const response = await fetchWithAuth("https://api.example.com/orders/recent", {
      resource: "https://api.example.com/orders/",
      scope: "orders:read",
    });
    if (!response.ok) return new Response(null, { status: 502 });
    const orders = await response.json();
    return Response.json({ count: orders.length });
  },
  { organizationId: "org_example", role: "member", assuranceLevel: "aal2", maxAuthenticationAge: 300 },
);
```

Register the exact HTTPS resource and scope at sign-in. The helper restricts the target to that resource origin and path, never follows redirects, and does not forward incoming cookies. Set the target and request options on the server; never copy a browser request wholesale. This uses the coordinated bearer grant by default. With `boundClient` configured, it calls an existing server-side Sigilen grant's `fetch` instead; this does **not** convert bearer login into DPoP. See [authorization and organizations](docs/wiki/Authorization.md).

## Checks

```sh
pnpm exec playwright install chromium  # if needed
pnpm check  # lint, format, both typechecks, unit tests, production build, Chromium, tarball
```

`pnpm test:e2e` builds the example and manages its own loopback server on port 3217. No second terminal is required.

`pnpm test:package` compares two local packs, prints their SHA-256 digest and checks the package contents, runtime dependency sources and install hooks. It uses temporary output. Run `pnpm pack` separately for a fresh installable archive. Compare checksums only for the same revision and toolchain; a checksum alone does not establish provenance.

`pnpm test:replicas` builds a separate production fixture and checks two Next.js processes behind a local HTTPS proxy with shared SQLite and a strict single-use test issuer. It requires Node 22.13+ with `node:sqlite`, OpenSSL with `-addext`, and free ports 3278 and 3279. It does not connect to staging.

`pnpm test:postgres` requires a **fresh disposable** loopback PostgreSQL database and user both named `sigilen_test`. Set `SIGILEN_TEST_POSTGRES_PORT` and `SIGILEN_TEST_POSTGRES_PASSWORD` in the test process. It creates the schema, tests row locking, rollback, expiry and issuer/client isolation, then runs the HTTPS replica test on PostgreSQL. It refuses an existing table. Use a new database for each run; CI supplies a disposable service.

Both replica suites exercise a burst of 24 protected requests for one session across two processes. PostgreSQL also checks pool exhaustion, an interrupted transaction and a blocked session row. These are recovery checks, not throughput benchmarks. See [pool sizing and incident recovery](docs/wiki/Deployment-and-sessions.md).

`pnpm bench:replicas` runs the SQLite checks and a 60-second loopback HTTPS benchmark. Eight independent sessions each keep one protected read in flight, alternating replicas. Sign-in and initial token rotation are excluded from timing. The client checks each response and reports request counts, requests per second and p50/p95/p99 latency in milliseconds. A failed request fails the run. This measures the local proxy, production Next.js builds and SQLite together, not PostgreSQL, live tenant latency or production capacity.

`pnpm test:local` is a maintainer-only mutation suite. Set `SIGILEN_LOCAL_FIXTURE` to the absolute path of the trusted Sigilen test fixture module. It runs code from that file, not an issuer URL. It creates and deletes disposable local accounts and uses simulated email and SMS. Never point it at a deployed service. It is separate from `pnpm check`.

`pnpm test:tenant` is separate. Run the configured example, then provide `SIGILEN_BASE_URL`, `SIGILEN_ISSUER`, `SIGILEN_TEST_USERNAME`, `SIGILEN_TEST_PASSWORD` and the same optional `SIGILEN_ACCOUNT_SCOPES` in the test process environment. Use a disposable test user with standard hosted username/password login and no interactive consent or MFA step. Keep credentials out of commands, source and logs. When profile read is enabled the test requires a successful matching account response; without it the test requires `403`. Do not run against customer accounts.

For release verification, start the example against an HTTPS staging issuer. Grant `account:profile:read account:sessions:read` to the client and set both in `SIGILEN_ACCOUNT_SCOPES` for the example and test process. In another terminal at the SDK root:

```sh
cp -n .env.staging.example .env.staging.local
# Fill in the issuer, application origin and disposable test credentials.
pnpm check:staging
pnpm test:staging
```

`check:staging` only validates test settings locally. It does not contact the tenant or verify grants. `test:staging` requires a matching profile, a session count, private non-cacheable API responses and signed-out denials after logout. A `403` is not a pass. Keep test credentials in the ignored root file or the test shell, never in the example environment.

For the deployed example, set both origins to the authorized non-loopback HTTPS endpoints in the same ignored file. Run `pnpm check:deployment` to validate settings without network access, then `pnpm test:deployment` to verify the browser flow through the staging proxy. This mode also checks the example's default `__Host-` cookies, logout cleanup, private response headers and cache-hit indicators. A loopback `test:staging` pass is not a substitute.

See `READINESS.md` in the repository for release gates and `DESIGN.md` for the comparison. This version targets the root-mounted App Router on Node.js, not Pages Router, Edge, or a Next `basePath`.
