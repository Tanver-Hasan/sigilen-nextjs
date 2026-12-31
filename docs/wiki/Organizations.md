An authenticated user may have no active organization. Both builds expose `session.organization` and `useAuth().organization`. Alpha.1 adds an organization guard and a dedicated React hook.

## Choose an organization at sign-in

In [explicit configuration](Configuration.md), use `login: { organization: "org_example" }` to request an organization. This is a sign-in preference, not proof of membership. Do not treat an organization slug in a URL, form field or header as authorization.

## Check membership before serving data

**Alpha.1 only.** The second argument of `withAuth` checks the organization ID and optionally an exact role. Replace `org_example` with your application's trusted organization ID.

The guard captures the requirement at registration. Changing the original options object later does not change the handler. A blank ID or explicitly blank role is a configuration error. Omit `role` for membership only.

```ts
// app/api/team/route.ts
import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(
  ({ session }) => Response.json({ subject: session.user.sub }),
  { organizationId: "org_example", role: "member" },
);
```

| Session | Result |
| --- | --- |
| No session | `401` |
| Personal account or different organization | `403` |
| Correct organization without the required role | `403` |
| Correct organization and role | Handler runs |

Omit `role` to require membership only. There is no implied role hierarchy. On alpha.0 check the same conditions in the handler:

```ts
// app/api/team/route.ts (alpha.0 alternative)
import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(({ session }) => {
  const org = session.organization;
  if (org?.id !== "org_example" || !org.roles.includes("member")) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  return Response.json({ subject: session.user.sub });
});
```

For dynamic routes, resolve the target resource on the server and compare its organization with the verified session before returning or modifying it. Scope the database query to that organization. For sensitive actions, verify current membership and role in your authoritative data source; sign-in claims can become stale.

## Display the active organization

**Alpha.1 only.** Render this under [SigilenProvider](React-hooks.md):

```tsx
// app/organization-label.tsx
"use client";

import { useOrganization } from "@sigilen/nextjs/client";

export function OrganizationLabel() {
  const org = useOrganization();
  return <span>{org ? (org.name ?? org.id) : "No active organization"}</span>;
}
```

The hook does not switch organizations or administer members. Those operations are not part of this Next.js adapter.
