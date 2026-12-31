## Request-specific authorization (alpha.2)

These APIs extend `createSigilen` in the [GitHub prerelease](Quickstart.md). The earlier source build at `a5fd8d6` does not have them. They do not require a new browser token store.

### Advanced authorization

This branch pins [server SDK 0.1.0-alpha.1](https://github.com/Tanver-Hasan/sigilen-server-nodejs/releases/tag/v0.1.0-alpha.1). Bearer tokens and query callbacks remain the default. Register matching issuer policies and keys before enabling signed requests, signed responses or DPoP.

```ts
const sigilen = createSigilen({
  ...options,
  usePar: true,
  dpopKey: deploymentProofPair,
  jar: { key: registeredRequestKey, kid: registeredKeyId },
  responseMode: "query.jwt",
});

export const POST = (request: Request) =>
  sigilen.authorize(request, {
    returnTo: "/review",
    authorizationDetails: [{ type: "payment", identifier: "invoice-42" }],
  });
```

Use distinct ES256 keys. The P-256 proof private key must be non-exportable and stable across replicas and restarts. Changing it requires reauthentication. For `form_post.jwt` register an HTTPS POST callback, preserve the request body and allow the cross-site transaction cookie. Prefer `query.jwt` where third-party cookies are restricted. Both modes require ES256 responses. Keep authorization details on the server; enforce the approved limits at the resource server.

With `dpopKey`, `fetchWithAuth`, My Account and the organization client use the shared core proof helper. Organization administration needs `{issuer}/org/` as the sole resource. Do not configure a separate `boundClient` when using native proofs.

`sigilen.grants()` exposes the server's service and delegated grant methods. It is not a user authorization check. Never expose grant methods directly as Server Actions.

```ts
const pending = await sigilen.grants().ciba({
  loginHint: verifiedCustomerReference,
  scope: "openid payments",
  bindingMessage: "Approve invoice 42",
  mode: "poll",
  requestedExpiry: 120,
  authorizationDetails: [{ type: "payment", identifier: "invoice-42" }],
});
```

For a human-approved agent operation, persist the pending object with the exact requested action, authorized requester and expected approver. Expose only an opaque reference. Serialize `poll(pending)` or `notify(pending, request)` per operation in a private store. Save changes even on a lost response. Check the verified subject and approved grant against the requested action before consuming an approval exactly once. Never send tokens to a model or browser. For push use a separate bearer client with a registered notification endpoint. `ApprovalStatus` displays the application's status only.

### Step-up

Return a login response from a Route Handler. Use server-selected values, not an arbitrary query. Keep the original organization requirement when checking access after reauthentication.

```ts
export const POST = (request: Request) =>
  sigilen.stepUp(request, { assuranceLevel: "aal2", maxAge: 300, returnTo: "/billing" });
```

`authorize(request, { organization, connection, loginHint, returnTo })` accepts the core login options per request. A POST needs the exact app origin. For step-up the SDK sends `prompt=login`, the requested ACR and `max_age` (default zero). This is a request, not proof. On the protected route use `withAuth(handler, { assuranceLevel: "aal2", maxAuthenticationAge: 300 })`. Missing, stale or insufficient evidence returns 401. The level order is `aal1`, `aal2`, `aal2-phr`, `aal3`, based on the issuer's `urn:verifyx:aal:*` values. The public React snapshot excludes ACR and authentication time. The account API can impose stricter conditions. For a challenge, ask the user to verify and explicitly confirm the operation again.

### Live permissions

Supply `checkPermission` in explicit configuration. `withAuth(handler, { permissions: ["invoices:read"] })` requires every permission. The server callback receives `{ session, action, resource? }`; only `true` permits access. An absent evaluator denies. A thrown evaluator error produces a private 503 in a protected route. `can` on the SDK reads a fresh session; the request context's `can` reuses the verified snapshot. Use a resource ID resolved and scoped on the server.

```ts
import { createAuthZenCheck } from "@sigilen/nextjs/server";

const checkPermission = createAuthZenCheck({
  issuer: "https://tenant.example.com",
  getToken: getServerEvaluationToken,
  defaultResource: { type: "service", id: "billing" },
});
```

The service token must be issuer-audience with `authzen:evaluate`. Keep it on the server. Without a default resource, supply a resource for each decision. Match the subject type `identity` in your PDP.

```ts
export const GET = sigilen.withAuth(async ({ can }) => {
  if (!(await can({ action: "read", resource: { type: "invoice", id: "7" } }))) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, { status: 204 });
});
```

### Server Actions and pages

```ts
export async function savePreferences(form: FormData) {
  "use server";
  return sigilen.withAction(async (session, input: FormData) => {
    return saveValidatedPreferences(session.user.sub, input);
  }, { maxAuthenticationAge: 300 })(form);
}
```

`withAction` checks origin and session at invocation and passes only the public session. It does not persist token rotation. Use a Route Handler for API grants. `requireSession({ returnTo: "/billing", organizationId: "org_acme" })` redirects anonymous users and throws on an unmet policy. Render an explicit denied or reauthentication path instead of looping through login.

### Organizations

- `organizationPortalUrl({ organizationId, section: "sso", returnTo: "/settings" })` opens the hosted portal. Register the HTTPS return address. Other sections include `members`, `scim`, `roles`, `security` and `audit`. The portal enforces access.
- Provide `listOrganizations(session)` from your authoritative directory. `await sigilen.organizations.list()` returns only `{ id, name }` pairs. The SDK does not give end users a management token.
- Pass these options to `OrganizationSwitcher` with a local `action`. On its same-origin POST, read the `organizationId` form field and call `sigilen.organizations.switch(request, { organizationId })`. A fresh membership lookup is required. The issuer chooses the resulting session. Check its organization before serving data.
- `sigilen.organizations.acceptInvitation(link)` returns a private redirect for a server-held invitation URL on the configured issuer. Keep the link out of logs and query strings. The issuer handles acceptance, account checks and any MFA. A redirect is not proof of membership.
- For an app with an existing `@sigilen/auth/server` DPoP session, `boundClient(session, request)` must return that authenticated server client for this user, session and issuer. Provide `null` if unavailable. Do not share clients between users or use a second automatic sign-in. `organizationApi()` inside `withAuth` exposes the typed client scoped to the current organization, including `listMembers`, `listRoles`, `listInvitations`, `listConnections`, `listProvisioningGroups`, `listAuditEvents` and `listAgentGrants`. Use the sole `{issuer}/org/` audience and required scopes. Keep writes in mutation handlers. There is no bearer fallback.

### Optional UI

Pass a server-selected list of allowed action names in `SigilenProvider`'s optional `permissions` prop. `usePermission("orders:read")` from the client entry and `<Can permission="orders:read">` from components read that display-only list. To refresh a page's session snapshot after an action, use Next.js `router.refresh()`; this is not a token rotation.

Import `SignInButton`, `SignUpButton`, `SignOutButton`, `SignedIn`, `SignedOut`, `UserButton`, `UserProfile`, `OrganizationProfile`, `OrganizationSwitcher`, `Protect`, `RequireStepUp` and `ApprovalStatus` from `@sigilen/nextjs/components`. Use the [session provider](React-hooks.md). Supply portal links from the server. `Protect` checks display conditions (`allowed`, organization and role), `RequireStepUp` takes a server-computed `satisfied` boolean and a local form action, and `ApprovalStatus` displays application state. Components never authorize requests, poll for tokens or perform payments.
