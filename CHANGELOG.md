# Changelog

## Unreleased

- Validate a clean npm consumer build and publish the verified archive with its checksum only after the complete tag matrix passes.

## 0.1.0-alpha.2

Install the built GitHub prerelease in a Next.js 16 App Router project with React 19 and Node.js 22 or newer. There is no npm registry release.

```sh
npm install https://github.com/Tanver-Hasan/sigilen-nextjs/releases/download/v0.1.0-alpha.2/sigilen-nextjs-0.1.0-alpha.2.tgz
```

This command is for npm-managed applications. pnpm 12 blocks the nested GitHub tarball dependencies by default (`ERR_PNPM_EXOTIC_SUBDEP`). The source demo uses pnpm with a frozen lockfile instead.

- Pin `@sigilen/server@0.1.0-alpha.1` from GitHub for opt-in JAR, JARM, RAR, DPoP and standalone grants. Use `fetchWithAuth` instead of assuming `getAccessToken()` always returns a bearer token.
- Add request-scoped login, step-up and policy guards, AuthZEN checks, a Server Action wrapper, resource-bound fetch, organization helpers and optional React components.
- Add `/sqlite` for single-host session storage and `/testing` for session fixtures and React snapshots.

Bearer tokens and query callbacks remain the defaults. Configure matching issuer policies before enabling advanced options. This alpha is not a production certification: HTTPS staging and the target deployment store remain unverified. See the [authorization guide](https://github.com/Tanver-Hasan/sigilen-nextjs/blob/v0.1.0-alpha.2/docs/wiki/Authorization.md) and [upgrade notes](https://github.com/Tanver-Hasan/sigilen-nextjs/blob/v0.1.0-alpha.2/docs/wiki/Testing-and-upgrades.md).

## 0.1.0-alpha.1 (source only)

- Reject blank or duplicate session keys, reuse of a string client credential as a session key, and lifetimes that are not positive whole seconds. Check all keys before rolling out this change.
- Bind the organization and optional role when registering a protected handler. Blank requirements now throw at registration.
- Include `SECURITY.md` in the package and compare consecutive local packs during verification. Use `pnpm pack` to retain a tarball.
- Add optional `onSessionMetric` timings for shared stores and transactions. Exceptions and rejected promises from `onEvent` and `onSessionMetric` no longer disrupt authentication. Do not use observers for access control.
- Add an optional Node.js PostgreSQL store and schema for shared sessions, coordinated refresh and back-channel logout. Applications supply the pool.
- Report storage outages as private `503` responses in the default callback, protected API and logout handlers without returning driver details.
- Link to hosted My Account pages with `accountUrl()` and use the request-scoped `account` API inside `withAuth`. API scopes are opt-in.
- Require an organization and optional role in protected handlers. Read the organization snapshot with `useOrganization()`.
- Enable signed back-channel logout with a shared session store that supports `deleteBy`.
- Coordinate token renewal across replicas with an optional store-backed `sessionTransaction`. Without it, refresh deduplication remains process-local.
- End the local session after successful identity unlinking or revocation of the current application's consent.
- Exercise the hosted portal and a limited profile projection in the Next.js example. Add production browser, package and opt-in staging tests.

**Upgrade:** Register the application root with its trailing slash as a redirect URI for hosted account returns. Keep the OAuth callback registered separately. Custom post-logout redirects must stay on the application origin. Requests for ungranted scopes or resources now return `403`. The adapter adds the pinned `@sigilen/auth` GitHub release as a server dependency.

**Compatibility:** Next.js 16 App Router, React 19, Node.js, ESM. The account bridge uses bearer grants. See `READINESS.md` for the supported scope subset and outstanding release checks.
