Choose the helper by what should happen when the visitor is signed out.

| Situation | Helper | Signed-out behavior |
| --- | --- | --- |
| Public page with an optional greeting | `getSession()` | Returns `null` |
| Private page | `requireSession("/private")` | Redirects through sign-in and back to `/private` |
| JSON endpoint | `withAuth(handler)` | Returns `401` without running the handler |

The examples use the `auth.ts` singleton from [Quickstart](Quickstart.md). Use the Node.js runtime.

## Private page

```tsx
// app/private/page.tsx
import { sigilen } from "../../auth";

export default async function PrivatePage() {
  const { user, organization } = await sigilen.requireSession("/private");
  return (
    <main>
      <h1>Welcome, {user.name ?? user.sub}</h1>
      <p>{organization?.name ?? "Personal account"}</p>
    </main>
  );
}
```

Check access where data is read or changed, not only in a shared layout. Server Actions must check identity and permissions independently. With Cache Components, put request-specific reads under a `Suspense` boundary. Never put a session in a cross-request cache.

## Protected JSON endpoint

```ts
// app/api/me/route.ts
import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(({ session }) =>
  Response.json({
    subject: session.user.sub,
    organization: session.organization?.id ?? null,
  }),
);
```

Visit `/api/me` in the same browser before and after signing in. Expect `401`, then `200`. Use `(issuer, sub)` as your user key if you support multiple issuers. Do not use an email address or a user ID supplied in the request as proof of ownership.

For a mutation, export `POST`, `PATCH` or `DELETE` with `withAuth`. The browser must send the application's exact `Origin`. Validate the request body, verify ownership of the target record, and return a `Response`. Authentication alone is not permission to edit that record.

## Call a downstream API

First configure the application's grant in the tenant. In [explicit configuration](Configuration.md), set `resources: ["https://api.example.com/"]` and `scope: "openid profile email orders:read"` using your registered values. Sign in again.

```ts
// app/api/orders/route.ts
import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(async ({ getAccessToken }) => {
  const grant = await getAccessToken({
    resource: "https://api.example.com/",
    scope: "orders:read",
  });
  if (!grant.scope.split(/\s+/).includes("orders:read")) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const response = await fetch("https://api.example.com/orders/count", {
    headers: { Authorization: `Bearer ${grant.accessToken}` },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return Response.json({ error: "orders_unavailable" }, { status: 502 });
  const data: unknown = await response.json();
  if (!data || typeof data !== "object" || !("count" in data) || typeof data.count !== "number") {
    return Response.json({ error: "unexpected_orders_response" }, { status: 502 });
  }
  return Response.json({ count: data.count });
});
```

Replace the example URL with a fixed, trusted HTTPS endpoint. The resource server still checks the bearer token and authorizes the operation. Never take a destination URL from the browser or return the token to it.

`getSession()` and `requireSession()` are read-only. `withAuth` commits pending cookie updates to the response, including refresh rotation or session deletion. Prefer returning a `Response` rather than throwing a redirect from a token-using handler. See [Deployment and sessions](Deployment-and-sessions.md).
