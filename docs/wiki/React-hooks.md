Use React hooks for a sign-in button, greeting or organization label. They read the snapshot supplied by a Server Component; they do not make a second authentication request.

## 1. Supply the snapshot

This example adds a `/settings` page to the [Quickstart](Quickstart.md) app. Wrap just the subtree that needs the session.

```tsx
// app/settings/page.tsx
import { SigilenProvider } from "@sigilen/nextjs/client";
import { sigilen } from "../../auth";
import { AccountMenu } from "./account-menu";

export default async function Settings() {
  const session = await sigilen.getSession();
  return (
    <SigilenProvider session={session}>
      <AccountMenu />
    </SigilenProvider>
  );
}
```

## 2. Read it in a Client Component

```tsx
// app/settings/account-menu.tsx
"use client";

import { useAuth, useSession } from "@sigilen/nextjs/client";

export function AccountMenu() {
  const { user, organization, isAuthenticated } = useAuth();
  const session = useSession();
  if (!isAuthenticated || !user || !session) {
    return <a href="/api/auth/login?returnTo=%2Fsettings">Sign in</a>;
  }

  return (
    <section>
      <h2>{user.name ?? user.sub}</h2>
      <p>{organization?.name ?? "Personal account"}</p>
      <p>Session expires: {new Date(session.expiresAt * 1000).toISOString()}</p>
      <form action="/api/auth/logout" method="post">
        <button type="submit">Sign out</button>
      </form>
    </section>
  );
}
```

## Hook behavior

| Hook | When signed in | When signed out |
| --- | --- | --- |
| `useSession()` | `Session` including expiry in Unix seconds | `null` |
| `useAuth()` | `{ isAuthenticated: true, user, organization }` | `{ isAuthenticated: false, user: null, organization: null }` |
| `useOrganization()` (alpha.1 only) | Organization or `null` when none is active | `null` |

All hooks require `SigilenProvider`. A missing provider throws; a provider with `session={null}` is the correct signed-out state.

The snapshot does not poll, rotate credentials or update other tabs. After a server-side change, request a fresh server render or navigate normally. Reloading the page does not replace old sign-in claims with a live directory lookup. For current profile data, use [My Account](My-Account.md).

**Authorization belongs on the server.** Hiding a control is not sufficient. Use [protected handlers](Protecting-pages-and-APIs.md) for the underlying operation. Do not import `@sigilen/nextjs/server` into a `"use client"` file.
