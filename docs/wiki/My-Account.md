**Alpha.1 only.** Use the [candidate checkout](Quickstart.md). My Account has two integration modes. Start with hosted pages unless your app needs a specific piece of account data.

| Need | Integration | Tenant setup |
| --- | --- | --- |
| Let users manage profile, credentials or devices | Link to Sigilen-hosted pages | Register the root return URI. No account API scopes required |
| Display live account data or provide custom controls | Use `account` inside `withAuth` | Grant specific My Account API scopes and sign in again |

## Hosted self-service

Register the application root, including the trailing slash, as an additional redirect URI. For example, register `https://app.example.com/` alongside `https://app.example.com/api/auth/callback`. Keep the post-logout registration separate.

```tsx
// app/account/page.tsx
import { sigilen } from "../../auth";

export default async function Account() {
  const { user } = await sigilen.requireSession("/account");
  return (
    <main>
      <h1>{user.name ?? user.sub}</h1>
      <nav>
        <a href={sigilen.accountUrl("profile")}>Edit profile</a>
        <a href={sigilen.accountUrl("security")}>Manage sign-in methods</a>
        <a href={sigilen.accountUrl("sessions")}>Review active sessions</a>
      </nav>
    </main>
  );
}
```

| `accountUrl` argument | Hosted destination |
| --- | --- |
| Omitted or `"home"` | Account overview |
| `"profile"`, `"email"`, `"phone"` | Profile and verified contact details |
| `"security"`, `"passkey"`, `"password"` | Sign-in methods and credentials |
| `"sessions"`, `"apps"` | Devices, sessions and connected apps |
| `"delete"` | Hosted account deletion flow, not an immediate deletion |

The SDK builds the link from the configured issuer, client ID and return URI. The app session and issuer browser session are separate; Sigilen may ask the user to sign in again.

On return, `accountReturnHint(absoluteUrl)` recognizes known `result` values or returns `null`. `withoutAccountResult(absoluteUrl)` removes that parameter. Treat the hint as display data only. Never rely on it to confirm a change, authorize an operation or delete a local account. Read authoritative state again.

## Read a live profile and session count

1. In the tenant, grant the confidential client `account:profile:read` and `account:sessions:read` on the built-in `my-account` resource. Allow those scopes for the client.
2. Set this server environment variable, or pass the equivalent `accountScopes` array in [explicit configuration](Configuration.md):

```dotenv
SIGILEN_ACCOUNT_SCOPES=account:profile:read account:sessions:read
```

3. Restart the app and sign in again. The adapter requests the `{issuer}/me/` resource automatically. Setting only the generic `scope` option does not enable the account adapter.
4. Create an endpoint that returns only the fields the UI needs:

```ts
// app/api/account/route.ts
import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(async ({ account, session }) => {
  const profile = await account.getProfile();
  if (profile.sub !== session.user.sub) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const sessions = await account.listSessions();
  return Response.json({ username: profile.username, sessionCount: sessions.length });
});
```

The account client belongs to the current request. Never cache it globally. The adapter uses server-side bearer grants and is not intended for DPoP-only or mTLS-bound accounts.

## Scope and method reference

Each API operation requires its specific configured and granted scope. The `ACCOUNT_SCOPES` export lists the supported set; it is not a recommended default grant.

| Scope | Methods |
| --- | --- |
| `account:profile:read` | `getProfile()`, `exportData()` |
| `account:profile:write` | `patchProfile(patch)`, `startEmailChange(email)`, `verifyEmailChange(challengeId, code)`, `startPhoneChange(phoneNumber)`, `verifyPhoneChange(challengeId, code)` |
| `account:authenticators:read` | `listAuthenticationMethods()` |
| `account:authenticators:manage` | `startTotp()`, `verifyTotp(input)`, `startEmailFactor(email?)`, `verifyEmailFactor(input)`, `startSmsFactor(phoneNumber?)`, `verifySmsFactor(input)`, `createRecoveryCodes()`, `startPasskey()`, `verifyPasskey(input)`, `renameAuthenticationMethod(id, name)`, `deleteAuthenticationMethod(id)`, `changePassword(currentPassword, newPassword)` |
| `account:sessions:read` | `listSessions()` |
| `account:sessions:manage` | `revokeSession(sessionId)`, `revokeOtherSessions()` |
| `account:consents:read` | `listConsents()` |
| `account:consents:manage` | `revokeConsent(clientId)` |
| `account:identities:read` | `listIdentities()` |
| `account:identities:manage` | `unlinkIdentity(identityId)` |
| `account:delete` | `deleteAccount()` |

`account.hostedUrl(page)` builds a hosted link in a handler. `account.passkeyEndpoints()` discovers issuer-hosted passkey links. Prefer hosted passkeys unless your app implements the full browser WebAuthn ceremony. OTP verification methods use `{ challengeId, code, name? }`; passkey verification uses `{ challengeId, attestationResponse, name? }`.

## Writes and stronger authentication

- Define a separate same-origin mutation handler for each operation. Validate the exact fields and require confirmation for destructive actions. Do not accept a method name from the browser and dispatch it dynamically.
- Keep credentials, recovery codes, enrollment secrets and data exports out of session snapshots and logs. Use the dedicated verification flows for email and phone changes.
- On `401 insufficient_user_authentication`, direct the user to the hosted flow or a fresh sign-in meeting tenant policy. Do not automatically repeat a mutation. A successful direct password change or account deletion clears the current app session.
- A `403` may mean the scope is missing from configuration, the grant or the current token. See [Troubleshooting](Troubleshooting.md).

**Verification limit:** The bundled demo uses simulated account data. Live profile and session reads still require [staging verification](Testing-and-upgrades.md). The pinned client does not cover every tenant feature, including delegation, push factor management and app passwords.
