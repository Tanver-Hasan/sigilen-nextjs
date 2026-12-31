# Next.js SDK production readiness

## GitHub release verification

Before tagging, update the version, changelog, README and wiki together. The tag workflow runs the full Node 22/24/26 checks. Node 22 also builds an isolated npm-managed App Router consumer from the exact archive checked by `test:package`. Only after all jobs succeed does the publisher attach that archive and `SHA256SUMS`, then compare the public download. This does not publish to npm or deploy an app.

To run the consumer check locally, set `SDK_RELEASE_DIR` to a fresh absolute directory, run `pnpm test:package`, then `node --test test/consumer.mjs` with the same environment.

## Deployment status

**Decision: keep the alpha designation.** The local tenant suite covers account changes and refresh rotation. A separate HTTPS loopback test covers two production Next.js processes with shared SQLite. HTTPS staging and the target deployment store remain unverified. Do not treat the local result as production sign-off.

Review date: 2026-12-30. Baseline: standalone `cb6af64`. Compared with `@sigilen/server` 0.1.0-alpha.0, `@sigilen/auth` 0.1.0-alpha.2, the React provider model and Sigilen tenant source `57b1917c9`. Scope: feature parity, SDK behavior, Next.js integration, package contents, configuration and release operations. This is not a penetration test, independent security certification or review of every upstream dependency.

## Feature audit

| Capability                                               | Baseline                          | Current evidence                                                                                                                                         | Remaining boundary                                                                                               |
| -------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Hosted sign-in, signup, PKCE, PAR, callback, return path | Present                           | Local tenant used PAR, consent and TOTP sign-in; fixture covers signup hint, callback state, issuer and nonce                                            | Real signup and external connections not exercised                                                               |
| Session snapshot and protected handlers                  | Present                           | Chromium: anonymous 401, login, private page, correct identity 200, logout 401; cookie flags and public projection tested                                | Snapshot is not a live user-directory or permission check                                                        |
| Refresh, grant selection and errors                      | Partial                           | Opt-in store transaction, single rotation across two local processes, refused refresh and scope checks                                                   | Test multiple resources and the actual distributed store; missing refreshed scope fails closed for account calls |
| Organizations                                            | Claims only                       | Organization hook and opt-in server ID/role guard; wrong tenant cannot list or mutate through the adapter                                                | No organization administration proxy, dynamic switching or live role update subscription                         |
| Hosted My Account                                        | Missing                           | Ten typed destinations; sample links eight common ones; real local `/account/security` returned 200                                                      | Register the root return URI separately. Result is only a hint                                                   |
| My Account API                                           | Missing                           | Local profile, email, phone, password, MFA, recovery, consent, identity unlink, export, session and account deletion checks below                        | Not all tenant endpoints are in the released JS client. Direct passkey enrollment is native-only                 |
| Browser experience                                       | Session tester                    | `/account` and `/api/account` show hosted links and a limited profile projection. Chromium exercises pending, failed and successful requests             | No duplicate browser sign-in, raw token hook or custom WebAuthn UI                                               |
| Session termination                                      | Browser logout                    | Signed back-channel logout and store invalidation tested. Direct password change, deletion, identity unlink and self-consent revocation end local access | Needs a shared `deleteBy` store for central revocation. Hosted changes do not make local claims current          |
| Packaging / CI                                           | Manual, E2E required running demo | Frozen lockfile, pinned GitHub tarballs, package entry and contents checks, automatic production browser test, read-only CI matrix                       | Require successful CI for the exact revision to ship. No release, npm publication or deployment                  |

The tenant defines 18 My Account scopes. The seven outside the pinned JS client's typed surface are `account:apps:read`, `account:access:read`, `account:access:write`, `account:delegations:read`, `account:delegations:manage`, `account:delegations:act` and `account:support:manage`. The hosted apps link is not an implementation of the launcher API. Push factor management, app passwords, supervised access and organization administration are not promised by this adapter. The released account parser does not model every tenant factor type, including push. Validate accounts with these features before enabling custom account UI.

## Trust boundaries

- The issuer, application origin, client identity and login policy come from server configuration. Use separate high-entropy session secrets, cookie names and store namespaces for separate applications. Use HTTPS outside loopback.
- Keep `@sigilen/nextjs/server` out of client bundles. Pass only the projected session across the React boundary. Do not log authorization queries, request cookies, passwords or account payloads. Keep CDN caching off authenticated routes and forward every `Set-Cookie`.
- `withAuth` checks the browser origin for mutations. The account transport limits bearer requests to issuer `/me/v1` paths, uses a bounded request with manual redirects and checks the configured and granted scopes. Provider errors are not forwarded as raw application responses. Authenticated API routes still own resource-level authorization, validation, rate limits and confirmation UX.
- Back-channel events are server-to-server and require signature validation by the existing server library. Scope all session-store operations to the configured client and issuer. Use short sessions and shared revocation for high-risk applications. Test cross-instance logout and concurrent refresh with the actual production store.
- `getSession` is read-only. Token operations must run inside handlers returning a `Response` so refreshed cookies reach the browser. Hosted callbacks are not proof of an account change. Do not automatically replay mutations after an interactive challenge.

## Verification record

The [initial candidate CI](https://github.com/Tanver-Hasan/sigilen-nextjs/actions/runs/52797699940) passed on Node 22, 24 and 26 at `c06f67c`. The table records that candidate's local checks. Re-run CI after changes.

Additional fixture tests cover profile changes followed by denied access, browser logout across two SDK instances and retrying back-channel logout after a store outage. Four concurrent requests on **one** SDK instance share a refresh, and a second instance reads the result from a shared in-memory store. This is not evidence of coordination between processes that refresh simultaneously. Verify the actual deployment store separately.

| Check                                         | Local result                                                                                                                                                                                                          |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`              | Passed with pnpm 12.31.0. Verified the added JS release tarball against its GitHub SHA-256 digest                                                                                                                     |
| `pnpm check`                                  | Passed on Node 26.14.0: lint/format, SDK and sample TypeScript, 49 SDK tests, Next.js 16.5.3 production build, Chromium and tarball checks                                                                            |
| Node 22.24.0 and 24.11.1                      | Direct Node invocations passed all 49 SDK tests, SDK compilation, Next production build, example typecheck and Chromium E2E on each runtime. Hosted Linux CI is separate.                                             |
| `pnpm test:tenant`                            | Passed against the local Sigilen tenant without an API grant: anonymous denial, PAR sign-in, identity, account API 403, hosted security page and logout. Separate manual check matched the subject to the seeded user |
| `pnpm demo`                                   | Desktop and mobile account pages inspected at 1280 and 360 CSS pixels. Missing-grant recovery rendered                                                                                                                |
| `pnpm test:package` and separate npm consumer | Tarball contains runtime, declarations, README and manifest only. Installed with scripts disabled; ESM client import and server entry resolution succeeded. Not a CommonJS package                                    |

### Real local tenant: candidate `9d4846e`

[SDK CI](https://github.com/Tanver-Hasan/sigilen-nextjs/actions/runs/52859054229) passed on Node 22, 24 and 26. The following checks ran separately on Node 26.14.0, Next.js 16.5.3 and the local Sigilen Workers at `57b1917c9`, not the demo issuer.

The original tenant-only setup returned `503 resource_lock_read_unconfigured` during grant provisioning. The follow-up used isolated migrated databases, an active test tenant ID and a service binding to the local control plane. The control-plane development server needed to accept its internal hostname. The lock lookup returned `200`, and the Management API created the `my-account` grant (`201`) and returned both scopes on readback. No grant was written directly to storage.

With a disposable confidential client and user, the production example passed `test/tenant.test.mjs` in Chromium for each configuration below. The client was granted both read scopes; the example and test varied the scopes requested at sign-in.

| Requested My Account scopes                  | Authenticated `/api/account`                       |
| -------------------------------------------- | -------------------------------------------------- |
| `account:profile:read account:sessions:read` | `200`, matching username and integer session count |
| `account:profile:read`                       | `200`, matching username                           |
| None                                         | `403`, while `/api/me` still returned `200`        |

All three runs checked anonymous `401` responses, hosted sign-in, the protected page, private non-cacheable API responses, the issuer's security page, logout and fresh `401` responses. Worker logs confirmed PAR (`201`) and both `/me/v1/profile` and `/me/v1/sessions` (`200`).

### Local replica exercise

A separate test app used the built SDK on two `next start` processes behind one loopback origin, with one shared SQLite session store and a disposable client requesting `offline_access`. Sign-in on A was visible on B. After updating the disposable user's given name through the Management API, both processes read the changed value without another sign-in. Logout on B removed the store entry and both processes returned `401`.

With a 70-second access-token lifetime, concurrent account reads inside the SDK's 60-second refresh margin returned `200` on both replicas. **Two refresh requests reached the issuer**, one per process. Both succeeded with the local tenant's 10-second reuse grace. After another 62 seconds, beyond the reuse grace and the SDK's per-process refresh cache, A refreshed successfully and B used the result without another refresh. Shared persistence does not provide a distributed refresh lock. Check rotation under the intended tenant policy, latency and store implementation before deployment.

Narrowing the disposable client's grant to `account:profile:read` via the Management API returned `200` and invalidated the existing grant's tokens. The tenant refused both subsequent profile reads with `401`. Both app processes returned `401 login_required`, `no-store` and no profile or session data. This is distinct from the `403` for an app that did not request the account scopes in the first place.

### Local consent, profile writes and MFA: `7a141af`

Two disposable clients and users exercised the built SDK in a temporary production Next.js app against the local Workers. These were one-off Chromium checks, not CI coverage. The bundled example and `test:tenant` remain read-only.

- **Consent:** Denying the hosted prompt returned a generic `400 authentication_failed` at the callback and left the protected profile signed out (`401`). Approval in a fresh browser context completed the callback (`302`). `listConsents()` included this client and `account:profile:write`; `listIdentities()` also succeeded.
- **Profile:** A `PATCH` without an Origin returned `403 forbidden` and left the field unchanged. A same-origin `patchProfile({ given_name: ... })` succeeded. Both `getProfile()` and a separate Management API read confirmed the new value.
- **Password-only session:** `startTotp()` and `verifyTotp()` enrolled the first authenticator (`200` then `201` at the issuer). The original session could list it, but a rename returned `401 insufficient_user_authentication`. The issuer saw one rename attempt. A subsequent read confirmed the name was unchanged.
- **Separate MFA-required client:** After hosted TOTP enrollment, a fresh browser reached the second-factor challenge. The protected profile returned `401` until verification completed. The signed-in user explicitly renamed the factor (`200`), and `listAuthenticationMethods()` confirmed the change. This did not test resuming the first client's transaction.

Both runs checked `private, no-store` on protected responses and `401` on profile reads and writes after app logout.

### Local account lifecycle: `7a141af`

A separate production build of a temporary Next.js test app used the same local Worker revision, disposable users and Chromium. The test tenant enabled passkey sign-in and self-service export. These checks ran outside CI; they did not contact staging.

| Operation                 | Observed result                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password change           | `changePassword()` succeeded. Profile and session reads in the original browser returned `401 login_required`. A fresh browser signed in with the new password and read the matching profile.                                                                                                                                               |
| Single-session revocation | Two browser contexts had two active sessions. `revokeSession()` removed the other session. Its next profile read returned `401`; the initiating session still read the profile and was the only session listed.                                                                                                                             |
| Email change              | Both challenge and verification returned `200`. The local simulated mailbox received the code. An independent Management API read and a fresh sign-in confirmed the verified replacement address. No external mail delivery was tested.                                                                                                     |
| Recovery codes            | After a fresh hosted TOTP challenge, the issuer returned `201` for replacement codes. The server verified ten distinct nonempty values without returning them to the browser. Redemption was not tested.                                                                                                                                    |
| Web passkeys              | Discovery matched the hosted URLs. The issuer refused direct options for a web client (`403`, surfaced as `400 account_request_failed` by the adapter). Hosted registration with Chromium's virtual authenticator returned `201`; the methods list went from zero passkeys to one. Hardware and subsequent passkey sign-in were not tested. |
| Account export            | With all five account read scopes, the server verified a matching subject, a parseable export timestamp and a nonempty session list. With profile read alone, profile retrieval passed but export returned `403 insufficient_scope`.                                                                                                        |

### Repeatable local checks

The follow-up to `ee2313c` passed `pnpm check` on Node 26.14.0 (60 SDK tests, three staging configuration tests, lint, formatting, both type checks, production example, Chromium and tarball validation). The wiki tests passed separately. Local Node 22.24.0 and 24.19.0 runs also passed all 60 SDK tests, three staging configuration tests and the production replica build and test. The SDK workflow now includes the replica test after `pnpm check`; these local results do not establish hosted CI status.

- `pnpm test:local` passed 12 scenarios against local Sigilen tenant and control-plane Workers at `57b1917c9`. Chromium drove hosted pages; a loopback HTTP harness ran the SDK handlers, not a deployed Next.js app. The private fixture starts fresh databases and clients, uses simulated delivery, and removes the test state afterward. This suite is separate from CI and does not accept staging credentials.
- `pnpm test:replicas` ran two `next start` processes behind a local TLS proxy. The test client trusted only its temporary certificate. Login and callback used different processes. The session cookie had the `__Host-` prefix, `Secure`, `HttpOnly` and `SameSite=Lax`. Concurrent protected requests both returned `200` and the strict test issuer counted one refresh request. After browser logout, both replicas returned `401`.

| Local tenant scenario        | Evidence                                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Two SDK instances            | With `sessionTransaction`, an in-memory test store, zero configured refresh reuse grace and a 70-second token, both instances returned the correct profile inside the renewal window. One refresh succeeded. |
| Profile, export and password | A wrong-origin write was refused. The exported profile reflected the edit. The old app session ended after the password change; fresh sign-in worked.                                                        |
| Limited grant                | A profile-only client could read the profile but not export account data.                                                                                                                                    |
| Email and phone              | Both identifier changes verified and persisted. Email and SMS authenticator enrollment appeared in the methods list. Email used local delivery and SMS used a test outbox, not a carrier.                    |
| Sessions                     | Individual and bulk revocation denied the affected browsers while preserving the current session.                                                                                                            |
| Consent                      | Denial left the app signed out. Approval was listed. Revoking this client's consent ended the app session and the next sign-in required consent.                                                             |
| Secondary identity           | A seeded OIDC link was listed and removed. The old app session ended, and fresh password sign-in confirmed removal. No external identity provider was contacted.                                             |
| Passkey                      | Chromium registered a virtual authenticator on the issuer and signed in with it after browser cookies were cleared. No physical device was used.                                                             |
| Recovery and method removal  | After hosted TOTP enrollment, an additional email factor was enrolled and removed while TOTP remained. A newly generated recovery code completed sign-in on a separate client that did not mandate AAL2.     |
| Account deletion             | The new disposable user was visible to management before deletion, then returned `404`. The app rejected the old session.                                                                                    |

The multi-process test uses SQLite's single-writer lock and a simulated issuer. The real-tenant rotation scenario uses two SDK instances within one process. Neither validates a multi-host database, lock failure during a token exchange, the deployed proxy, physical authenticators, real message delivery or a staging tenant.

### Production store follow-up

On Node 26.14.0, `pnpm check` passed 70 SDK tests, three staging configuration tests, lint, formatting, type checks, the Chromium production example and package checks. The packed artifact now includes the MIT license, optional `/postgres` entry and `postgres.sql`. Store failure tests cover callback, read, refresh persistence and logout. Transaction unit tests simulate failed commit, aborted transaction, rollback failure and connection loss.

`pnpm test:replicas` passed with shared SQLite, different primary session keys on the two processes, one strict rotation, browser logout and signed back-channel logout of two independent sessions. The test checks private non-cacheable responses and the no-referrer policy through the TLS proxy.

[GitHub Actions on `7be9cd2`](https://github.com/Tanver-Hasan/sigilen-nextjs/actions/runs/52871572007) passed `pnpm check`, `pnpm test:replicas` and `pnpm test:postgres` on Node 22, 24 and 26. Each job used a fresh PostgreSQL 17 service. The PostgreSQL checks verified row locking from a second connection, rollback, expiry, issuer and client isolation, and logout by session ID or subject. The HTTPS replica flow passed on PostgreSQL as well as SQLite.

Neither a disposable service nor the local key rollover test establishes production failover, capacity or deployment approval. The staging preflight still lacks the application and issuer origins, disposable user and both read scopes.

### Contention and proxy checks

`pnpm test:replicas` now exercises 24 simultaneous requests for one session across two production Next.js processes. The local SQLite run returned 24 successful responses with one issuer refresh. `pnpm test:postgres` runs the same burst with three connections per process, plus a saturated one-connection pool, a server-side idle transaction disconnect and a blocked session row. Check that the timed-out work never begins, the disconnected write rolls back without replay, and a private `503` during contention is followed by successful reads on both replicas.

The six preflight and policy tests cover both staging modes and synthetic proxy responses. An offline preflight or a local TLS test cannot establish that the deployed proxy forwards every cookie or that the actual tenant grants both reads. The disposable service does not exercise database promotion, sustained capacity or real provider outages.

### Session monitoring and sustained reads

The [CI run on `589bdb4`](https://github.com/Tanver-Hasan/sigilen-nextjs/actions/runs/52873137436) passed the PostgreSQL 17 recovery tests on Node 22, 24 and 26. This is evidence for the disposable service, not the deployment database.

`pnpm bench:replicas` on Node 26.14.0, macOS arm64, shared SQLite and two production-built Next.js processes completed 155,878 checked reads in 60.001 seconds (2,598/s; p50 2.96 ms, p95 5.03 ms, p99 6.62 ms). Eight independent sessions alternated between processes over loopback TLS. An earlier run completed 121,236 reads in the same interval. Both runs had zero failed reads. Treat this variation as a reason to measure the target deployment, not a performance improvement. Timing excludes sign-in, warm-up and initial refresh; no external exporter was active.

Regression checks exercise `onSessionMetric` on misses, store outages, recovery, back-channel deletion and commit failure. A throwing `onEvent` observer previously turned a successful refresh into `503`. Observers can now throw or reject without interrupting persistence. The [OpenTelemetry example](docs/wiki/Session-monitoring.md) was type-checked against the built server entry and exercised with an in-memory meter. Export, alert routing and recovery notifications in an operator's environment remain unverified.

Both pinned Sigilen GitHub release assets were anonymously downloadable and matched the integrity entries in `pnpm-lock.yaml`. Both remain prereleases. This does not establish a maintenance commitment or npm publication approval.

## Release gates

1. **Blocker: tenant integration.** Use an authorized staging client with exact callback, account-return and logout URLs. Grant `account:profile:read account:sessions:read`, set matching environment values and run `pnpm test:staging`. This requires both reads; a denied account API response is not a pass. Verify a changed profile is fetched afresh and revoked access is refused. Test consent, step-up and each enabled write on disposable accounts only. Validate actual token size against the deployment's cookie/header limits.
2. **Blocker: deployment configuration.** Run `pnpm check:deployment` and `pnpm test:deployment` against the authorized HTTPS staging example behind the intended proxy. Review caching, log redaction, client secret and session key rotation, database failover and peak pool utilization. Confirm logout and revocation across replicas. Validate tenant policy supports the server SDK's bearer grants before enabling the direct API.
3. **Blocker: release evidence.** Require successful Node 22/24/26 CI and review the packed artifact from that commit. The SDK is [MIT licensed](LICENSE); the package test verifies both the license text and the manifest. Confirm maintenance and release availability for both alpha dependencies, package owner and version before publishing. No publication credentials are required for this workflow.
4. **Before expansion.** Use hosted self-service for operations outside the tested API surface. Add new scope support upstream rather than accepting an arbitrary resource URL. Pages Router, Edge, custom base paths, DPoP-only deployments and other browsers require their own compatibility checks.

Rollback: disable `SIGILEN_ACCOUNT_SCOPES`, remove custom account mutation routes, redeploy and require fresh sign-in. Revoke the client grant in the tenant if access must end immediately. Existing stored tokens do not become revoked by a configuration change alone. Keep the previous known-good application artifact and compatible session configuration available until the rollout is verified.
