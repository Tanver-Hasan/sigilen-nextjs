## Start with the failing request

Record the SDK version, Node and Next.js versions, request **path**, method, status and any `requestId`. Do not copy full callback URLs, cookies, authorization headers, passwords or tokens into an issue.

| Symptom | What to check |
| --- | --- |
| `Cannot find module @sigilen/nextjs` | Install the built tarball, not an unbuilt source archive. Import `/server` or `/client`, not the package root |
| `accountUrl is not a function`, missing `useOrganization` or unknown `accountScopes` | These require alpha.1 or later. Check the installed version and [upgrade steps](Testing-and-upgrades.md) |
| `Set SIGILEN_... on the server` | Supply all five environment values to the running Next.js server. The example uses `example/.env.local`. Restart after edits |
| `404` on `/api/auth/login` | Check `app/api/auth/[action]/route.ts`, the root path, and the `GET` export |
| Login works but signup is unavailable | Verify that self-registration is enabled for the tenant and connection. The SDK only requests the signup screen |
| `400 authentication_failed` at callback | Compare the exact registered callback and public origin, preserve transaction cookies and start a fresh login. Do not replay a callback URL |
| `401 login_required` | Confirm a session exists on the current host. Sign in again after expiry, revocation or a refused refresh. Check whether the application received and forwarded all cookie updates |
| `403 forbidden` on a form or API | Check the browser `Origin` against `SIGILEN_BASE_URL`. For guarded routes check the verified organization and role. Do not remove the origin check |
| `405 method_not_allowed` during logout | Use a same-origin form with `method="post"`; logout is not a link |
| `503 service_unavailable` | Check issuer availability, network timeouts and [session pool and lock waits](Deployment-and-sessions.md). On account calls, upstream rate limits and unexpected redirects can also result in `503` |
| `Wrap this component in <SigilenProvider>` | Render the Client Component under the [provider](React-hooks.md), passing `null` when signed out |

## Login keeps redirecting

1. Use exactly one origin. `127.0.0.1` and `localhost` do not share cookies.
2. Check that the app cookie is set after callback and sent on the next protected request. An HttpOnly cookie is intentionally absent from `document.cookie`.
3. Confirm every replica uses the same session configuration and can access the same store. Verify proxy header size limits and that the callback and login routes are not themselves protected.
4. In demo mode, restart sign-in if the issuer has restarted. Each run uses fresh keys.

## My Account opens but the API fails

The hosted portal uses an issuer browser session. Direct API calls require a separate grant.

- **Hosted return refused:** register the app root, including `/`, as an additional redirect URI. Registering only the OAuth callback or a post-logout URL is not enough.
- **`403 insufficient_scope` or `invalid_target`:** compare the client scopes, the `my-account` grant and `SIGILEN_ACCOUNT_SCOPES`. In explicit mode check `accountScopes`. Restart and sign in again. Use the configured issuer's `{issuer}/me/` audience.
- **`401 insufficient_user_authentication`:** let the user complete stronger authentication through the tenant. Never retry a write automatically.
- **`400 account_request_failed`:** check the selected operation, profile field policy, inputs and tenant support. Do not display raw upstream errors.
- **Profile changes are not visible:** sign-in claims are a snapshot. Read the current profile through the API rather than trusting a `result` query parameter.

## Still stuck?

Reproduce with [the demo](Quickstart.md) to separate an app integration issue from a tenant configuration issue. For non-sensitive bugs, [open an issue](https://github.com/Tanver-Hasan/sigilen-nextjs/issues) with a minimal reproduction, expected behavior and redacted diagnostics. For security reports, use the [private reporting instructions](https://github.com/Tanver-Hasan/sigilen-nextjs/security) instead. If private reporting is unavailable, request a private contact without including any details.
