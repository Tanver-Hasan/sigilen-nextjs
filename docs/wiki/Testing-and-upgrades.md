## Run local tests

From the SDK checkout, install dependencies and Chromium:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
```

For the alpha.2 checkout, run `pnpm check` followed by `pnpm test:replicas`. CI also runs `pnpm test:postgres` with a disposable database. The first command runs lint and format checks, SDK type checking, unit tests, the production example build, Chromium, example type checking and package inspection. Its browser test starts its own loopback server on port `3217`. You do not need `pnpm demo` running.

| Command | What it verifies |
| --- | --- |
| `pnpm test` | SDK behavior, including session handling, organization checks and account API contracts |
| `pnpm test:e2e` | The production Next.js sample and signed PAR, RAR, form JARM and DPoP with a simulated issuer and the installed server SDK (Node 22.15+ for module hooks) |
| `pnpm test:replicas` | Two production processes, a loopback HTTPS proxy, strict refresh rotation and shared SQLite. Requires Node 22.13+, OpenSSL with `-addext` and ports 3278 and 3279 |
| `pnpm bench:replicas` | SQLite replica checks followed by 60 seconds of warm protected reads across eight sessions, with throughput and p50/p95/p99 latency. Opt-in, not a CI threshold |
| `pnpm test:postgres` | Row locking, rollback, expiry, isolation, pool exhaustion, interrupted transaction and HTTPS replica recovery. Requires a new loopback database and role both named `sigilen_test`, `SIGILEN_TEST_POSTGRES_PORT` and `SIGILEN_TEST_POSTGRES_PASSWORD` |
| `pnpm test:local` | Maintainer-only account mutations on new disposable local accounts, including deletion. Requires the trusted private test fixture module via `SIGILEN_LOCAL_FIXTURE` |
| `pnpm test:candidate` | Set `SIGILEN_SERVER_CANDIDATE` to a trusted built server checkout. Node 22.15+ loads it only in the test process. Checks signed PAR, RAR, JARM form callback and DPoP against a test issuer. |
| `pnpm test:local:candidate` | Requires both trusted paths above. Use `SIGILEN_TEST_DPOP=1` for native bound grants and `SIGILEN_TEST_JARM=1` for signed query callbacks. The suite creates and mutates disposable accounts only on loopback. |
| `pnpm test:package` | Two temporary packs with identical SHA-256 digests, runtime and declaration entries, security policy, license, dependency sources, no install hooks and no demo/test files |
| `pnpm test:tenant` | A running example against a configured test tenant; without account scopes expects an account API denial |
| `pnpm check:staging` | Local validation of test settings only, without launching a browser or making requests |
| `pnpm test:staging` | An HTTPS issuer, granted profile and session reads, correct test username and a session count |
| `pnpm check:deployment` | Offline staging preflight with non-loopback HTTPS origins for both app and issuer |
| `pnpm test:deployment` | The deployed example's hosted flow, cookie lifecycle, redirect and API response policies through the proxy |

Check [SDK CI](https://github.com/Tanver-Hasan/sigilen-nextjs/actions/workflows/check.yml) for Node.js 22, 24 and 26. These jobs use test fixtures, not a customer tenant. The [readiness report](https://github.com/Tanver-Hasan/sigilen-nextjs/blob/v0.1.0-alpha.2/READINESS.md) describes the earlier local tenant checks and outstanding staging work.

## Verify a configured staging tenant

Use a disposable staging account with standard hosted username/password sign-in. The automated flow does not complete an interactive consent or MFA prompt. Verify those flows separately under your tenant policy.

1. Register the app as described in [Configuration](Configuration.md). Enable the two [My Account](My-Account.md) read scopes in the tenant and `example/.env.local`.
2. Start the example with `pnpm dev` or `pnpm build:example` followed by `pnpm --dir example start`. The base URL must match the running app.
3. Run `cp -n .env.staging.example .env.staging.local` at the SDK root. Edit the ignored `.env.staging.local` or supply the following in the test process environment. The test user credentials belong only to the test process.

```dotenv
SIGILEN_BASE_URL=http://127.0.0.1:3000
SIGILEN_ISSUER=https://YOUR-STAGING-TENANT.sigilen.com
SIGILEN_ACCOUNT_SCOPES=account:profile:read account:sessions:read
SIGILEN_TEST_USERNAME=DISPOSABLE_TEST_USERNAME
SIGILEN_TEST_PASSWORD=DISPOSABLE_TEST_PASSWORD
```

4. Run `pnpm check:staging` in a second terminal. Resolve any missing settings. This command does not verify connectivity or grants.
5. Run `pnpm test:staging`. Expect anonymous denial, hosted sign-in, a protected page, a profile matching the fixture, a session count, the hosted security page, logout and renewed denial. API responses must include `Cache-Control: private, no-store` and must not redirect.

`pnpm test:tenant` reads the shell environment, not `.env.staging.local` automatically. A successful no-grant test is **not** a successful staging verification. Do not commit test credentials.

## Verify the staging proxy

Use the same dedicated staging account and grants, but deploy the example behind the intended HTTPS proxy with its default cookie names. Set `SIGILEN_BASE_URL` to that exact external HTTPS origin and register its callback and return URLs. Do not use customer credentials. Run:

```sh
pnpm check:deployment
pnpm test:deployment
```

The first command validates configuration syntax only. It does not resolve hostnames, inspect TLS or verify grants. The second uses Chromium with normal certificate verification. It checks the `302` responses from login, callback and logout, including separate transaction and session `Set-Cookie` headers. The example's `__Host-` cookies must be `Secure`, `HttpOnly`, `SameSite=Lax`, scoped to `/` without `Domain`, and removed at the appropriate step. The browser must retain the session after callback and lose it after logout.

Auth redirects and protected API responses must keep `private, no-store` and `Referrer-Policy: no-referrer`. Positive `Age`, cache-hit indicators and conflicting shared-cache directives fail the check. These observations do not prove all cache rules or log redaction. Inspect proxy configuration and sanitized logs separately; never attach raw browser traces to a public issue.

## Upgrade from an earlier source build to alpha.2

1. Install the GitHub release asset following [Quickstart](Quickstart.md). Your installer must also be able to download the pinned `@sigilen/auth` and `@sigilen/server` GitHub releases.
2. Keep basic login and logout working before enabling new features. Custom post-logout URLs must remain on your app origin. Handle `403` for ungranted resources and scopes.
3. Register the hosted account root return URI. Enable only the API scopes you need and sign in again. Back-channel logout and organization guards remain opt-in.
4. Bearer and query mode remain the defaults. Before opting in to [advanced authorization](Authorization.md), check issuer policies and replace hard-coded bearer headers with `fetchWithAuth`. Changing the DPoP key requires signing in again.
5. Verify your deployment with [the session checklist](Deployment-and-sessions.md). If you roll back, remove unsupported options, imports and handlers before restoring the previous artifact. Revoke grants in the tenant when access must end immediately.
