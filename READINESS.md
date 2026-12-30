# Next.js SDK production readiness

**Decision: keep the alpha designation.** A real local Sigilen tenant accepted both My Account read scopes and served the profile and session list to the production Next.js build. HTTPS staging and the target deployment store remain unverified. Do not treat the local result as production sign-off.

Review date: 2026-12-30. Baseline: standalone `cb6af64`. Compared with `@sigilen/server` 0.1.0-alpha.0, `@sigilen/auth` 0.1.0-alpha.2, the React provider model and Sigilen tenant source `57b1917c9`. Scope: feature parity, SDK behavior, Next.js integration, package contents, configuration and release operations. This is not a penetration test, independent security certification or review of every upstream dependency.

## Feature audit

| Capability                                               | Baseline                          | Current evidence                                                                                                                                                        | Remaining boundary                                                                                                             |
| -------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Hosted sign-in, signup, PKCE, PAR, callback, return path | Present                           | Local tenant used PAR and signed in; fixture covers signup hint, callback state, issuer and nonce                                                                       | Real signup, consent, external connections and MFA not exercised                                                               |
| Session snapshot and protected handlers                  | Present                           | Chromium: anonymous 401, login, private page, correct identity 200, logout 401; cookie flags and public projection tested                                               | Snapshot is not a live user-directory or permission check                                                                      |
| Refresh, grant selection and errors                      | Partial                           | Rotated and rejected refresh tests, returned scope checks, unknown resource rejected, private responses                                                                 | Multiple resource and distributed refresh behavior need tenant testing; missing refreshed scope fails closed for account calls |
| Organizations                                            | Claims only                       | Organization hook and opt-in server ID/role guard; wrong tenant cannot list or mutate through the adapter                                                               | No organization administration proxy, dynamic switching or live role update subscription                                       |
| Hosted My Account                                        | Missing                           | Ten typed destinations; sample links eight common ones; real local `/account/security` returned 200                                                                     | Register the root return URI separately. Result is only a hint                                                                 |
| My Account API                                           | Missing                           | Opt-in resource and 11 released client scopes. Typed reads, mutations, MFA challenges, identity/consent operations, export and deletion tested with synthetic responses | Not all tenant endpoints are in the released JS client. No general-purpose endpoint forwarding                                 |
| Browser experience                                       | Session tester                    | `/account` and `/api/account` show hosted links and a limited profile projection. Chromium exercises pending, failed and successful requests                            | No duplicate browser sign-in, raw token hook or custom WebAuthn UI                                                             |
| Session termination                                      | Browser logout                    | Signed back-channel event and store invalidation tested. Direct password change/deletion clear local state including after a handler error                              | Needs a shared `deleteBy` store for central revocation. Hosted changes do not make local claims current                        |
| Packaging / CI                                           | Manual, E2E required running demo | Frozen lockfile, pinned GitHub tarballs, package entry and contents checks, automatic production browser test, read-only CI matrix                                      | Require successful CI for the exact revision to ship. No release, npm publication or deployment                                |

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

| Requested My Account scopes | Authenticated `/api/account` |
| --- | --- |
| `account:profile:read account:sessions:read` | `200`, matching username and integer session count |
| `account:profile:read` | `200`, matching username |
| None | `403`, while `/api/me` still returned `200` |

All three runs checked anonymous `401` responses, hosted sign-in, the protected page, private non-cacheable API responses, the issuer's security page, logout and fresh `401` responses. Worker logs confirmed PAR (`201`) and both `/me/v1/profile` and `/me/v1/sessions` (`200`).

### Local replica exercise

A separate test app used the built SDK on two `next start` processes behind one loopback origin, with one shared SQLite session store and a disposable client requesting `offline_access`. Sign-in on A was visible on B. After updating the disposable user's given name through the Management API, both processes read the changed value without another sign-in. Logout on B removed the store entry and both processes returned `401`.

With a 70-second access-token lifetime, concurrent account reads inside the SDK's 60-second refresh margin returned `200` on both replicas. **Two refresh requests reached the issuer**, one per process. Both succeeded with the local tenant's 10-second reuse grace. After another 62 seconds, beyond the reuse grace and the SDK's per-process refresh cache, A refreshed successfully and B used the result without another refresh. Shared persistence does not provide a distributed refresh lock. Check rotation under the intended tenant policy, latency and store implementation before deployment.

Narrowing the disposable client's grant to `account:profile:read` via the Management API returned `200` and invalidated the existing grant's tokens. The tenant refused both subsequent profile reads with `401`. Both app processes returned `401 login_required`, `no-store` and no profile or session data. This is distinct from the `403` for an app that did not request the account scopes in the first place.

## Release gates

1. **Blocker: tenant integration.** Use an authorized staging client with exact callback, account-return and logout URLs. Grant `account:profile:read account:sessions:read`, set matching environment values and run `pnpm test:staging`. This requires both reads; a denied account API response is not a pass. Verify a changed profile is fetched afresh and revoked access is refused. Test consent, step-up and each enabled write on disposable accounts only. Validate actual token size against the deployment's cookie/header limits.
2. **Blocker: deployment configuration.** Exercise HTTPS behind the intended proxy, disabled caching, log redaction, client secret and session key rotation, outage handling and shared storage. Confirm logout and revocation across replicas. Validate tenant policy supports the server SDK's bearer grants before enabling the direct API.
3. **Blocker: release evidence.** Require successful Node 22/24/26 CI and review the packed artifact from that commit. Confirm maintenance and release availability for both alpha dependencies, intended license, package owner and version before publishing. No publication credentials are required for this workflow.
4. **Before expansion.** Use hosted self-service for operations outside the tested API surface. Add new scope support upstream rather than accepting an arbitrary resource URL. Pages Router, Edge, custom base paths, DPoP-only deployments and other browsers require their own compatibility checks.

Rollback: disable `SIGILEN_ACCOUNT_SCOPES`, remove custom account mutation routes, redeploy and require fresh sign-in. Revoke the client grant in the tenant if access must end immediately. Existing stored tokens do not become revoked by a configuration change alone. Keep the previous known-good application artifact and compatible session configuration available until the rollout is verified.
