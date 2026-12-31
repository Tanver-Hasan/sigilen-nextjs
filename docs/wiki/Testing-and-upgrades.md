## Run local tests

From the SDK checkout, install dependencies and Chromium:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
```

**Alpha.0, default branch:** run `pnpm typecheck`, `pnpm test` and `pnpm build:example`. Start `pnpm demo` and leave it running on `127.0.0.1:3000`. Run `pnpm test:e2e` in a second terminal, then stop the demo.

**Alpha.1 candidate:** run `pnpm check` followed by `pnpm test:replicas`. CI also runs `pnpm test:postgres` with a disposable database. The first command runs lint and format checks, SDK type checking, unit tests, the production example build, Chromium, example type checking and package inspection. Its browser test starts its own loopback server on port `3217`. You do not need `pnpm demo` running.

| Candidate command | What it verifies |
| --- | --- |
| `pnpm test` | SDK behavior, including session handling, organization checks and account API contracts |
| `pnpm test:e2e` | The production Next.js sample with a simulated issuer |
| `pnpm test:replicas` | Two production processes, a loopback HTTPS proxy, strict refresh rotation and shared SQLite. Requires Node 22.13+, OpenSSL with `-addext` and ports 3278 and 3279 |
| `pnpm test:postgres` | Row locking, rollback, expiry, issuer and client isolation, then the same replica flow on PostgreSQL. Requires a new loopback database and role both named `sigilen_test`, `SIGILEN_TEST_POSTGRES_PORT` and `SIGILEN_TEST_POSTGRES_PASSWORD` |
| `pnpm test:local` | Maintainer-only account mutations on new disposable local accounts, including deletion. Requires the trusted private test fixture module via `SIGILEN_LOCAL_FIXTURE` |
| `pnpm test:package` | Packed runtime, declarations, public entries and the exclusion of demo/test files |
| `pnpm test:tenant` | A running example against a configured test tenant; without account scopes expects an account API denial |
| `pnpm check:staging` | Local validation of test settings only, without launching a browser or making requests |
| `pnpm test:staging` | An HTTPS issuer, granted profile and session reads, correct test username and a session count |

The [candidate CI run](https://github.com/Tanver-Hasan/sigilen-nextjs/actions/runs/52797699940) passed the `pnpm check` matrix on Node.js 22, 24 and 26. These jobs use test fixtures, not a customer tenant. The [readiness report](https://github.com/Tanver-Hasan/sigilen-nextjs/blob/c06f67cf2c1fc788ca1e9b7d16a3d447e68b9054/READINESS.md) describes the local tenant checks and outstanding staging work.

## Verify a configured staging tenant

**Alpha.1 only.** Use a disposable staging account with standard hosted username/password sign-in. The automated flow does not complete an interactive consent or MFA prompt. Verify those flows separately under your tenant policy.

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

## Move from alpha.0 to alpha.1

1. Build and install the candidate tarball following [Quickstart](Quickstart.md). Check that your environment can install the new pinned `@sigilen/auth` GitHub dependency.
2. Keep basic login and logout working before enabling new features. Custom post-logout URLs must remain on your app origin. Handle `403` for ungranted resources and scopes.
3. Register the hosted account root return URI. Enable only the API scopes you need and sign in again. Back-channel logout and organization guards remain opt-in.
4. Verify your deployment with [the session checklist](Deployment-and-sessions.md). If you roll back, remove candidate-only imports and handlers before reinstalling alpha.0. Revoke grants in the tenant when access must end immediately.
