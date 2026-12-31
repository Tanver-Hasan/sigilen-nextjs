Import from `@sigilen/nextjs/server` in Server Components and Route Handlers. Import from `@sigilen/nextjs/client` for the provider and React hooks. There is no package-root export.

## Server

`createSigilen(options?: SigilenOptions)` returns one app-specific helper object. Create it once per application configuration, never once per user. Without arguments it reads runtime environment variables lazily. With arguments it validates the supplied [configuration](Configuration.md).

| Member | Returns | Behavior |
| --- | --- | --- |
| `handlers.GET(request)` and `handlers.POST(request)` | `Promise<Response>` | Dispatch [authentication routes](Authentication-routes.md) based on the URL path and method |
| `getSession(request?: Request)` | `Promise<Session \| null>` | Reads from the supplied request or Next.js headers. No redirect |
| `requireSession(returnTo?: string)` | `Promise<Session>` | Redirects anonymous visitors through login. Default return path: `/` |
| `withAuth(handler)` | `(request: Request) => Promise<Response>` | Protects an API handler and commits updated cookies |
| `withAuth(handler, { organizationId, role? })` | Same as above | Alpha.1 only. Rejects a mismatched [organization or role](Organizations.md) before the handler runs |
| `accountUrl(page?: HostedAccountPage)` | `string` | Alpha.1 only. Builds a [hosted self-service link](My-Account.md) without navigating |
| `grants()` | `GrantApi` | Server-only service, delegation and [approval operations](Authorization.md). Does not establish a browser session |

### `SessionMetric` (alpha.1)

The `/server` entry exports the type received by `onSessionMetric`. Each observation contains `operation` (`get`, `set`, `delete`, `deleteBy` or `transaction`), `outcome` (`success`, `miss` or `error`) and `durationMs` (number). Only `get` returning `null` yields `miss`. See [Session monitoring](Session-monitoring.md) for timing boundaries and examples.

### `ProtectedContext`

The handler signature is `(context: ProtectedContext, request: Request) => Response | Promise<Response>`. The second argument is the request, **not** the Next.js dynamic route parameters object.

| Context field | Meaning |
| --- | --- |
| `session` | Non-null public snapshot |
| `getAccessToken({ resource?, scope? }?)` | Server-only grant with `accessToken`, `tokenType` (`Bearer` or `DPoP`), `expiresAt`, `scope`, `fetch` and optional `authorizationDetails` |
| `fetchWithAuth(url, { resource, scope?, ...init })` | Uses a configured resource and the correct token type. See [protected API requests](Protecting-pages-and-APIs.md) |
| `account` | Alpha.1 only. Request-scoped `ServerAccount`; see [methods and scopes](My-Account.md) |

If a resource requires refresh, the server needs a valid refresh grant. Return a `Response` so updated cookies reach the browser. Do not serialize the context itself.

### `Session`

Both entries export the `Session` type. The following is the shape, not a second type you need to define:

```ts
type Session = {
  readonly user: {
    readonly sub: string;
    readonly name: string | null;
    readonly email: string | null;
  };
  readonly organization: {
    readonly id: string;
    readonly name: string | null;
    readonly roles: readonly string[];
  } | null;
  readonly expiresAt: number; // Unix seconds
};
```

`user.sub` is the subject within the configured issuer. There is no access token, refresh token, ID token or arbitrary claim bag in this object.

### Additional alpha.1 server exports

| Export | Purpose |
| --- | --- |
| `ACCOUNT_SCOPES` | Supported My Account scope strings |
| `myAccountAudience(issuer)` | Canonical resource identifier ending in `/me/` |
| `accountReturnHint(href)` | Known result hint or `null`; never proof of a change |
| `withoutAccountResult(href)` | Absolute URL with the `result` parameter removed |
| `SessionStore`, `StoredSession` | Server-side storage types, not public session data |
| `ServerAccount`, `AccountScope`, `HostedAccountPage` | Account client and configuration types |
| `AccountProfile`, `AccountSession`, `AuthenticationMethod`, `AccountConsent`, `AccountIdentity` | Typed account responses |

## PostgreSQL (alpha.1)

`createPostgresSessionStore(pool, { issuer, clientId })` from `@sigilen/nextjs/postgres` returns `{ store, sessionTransaction }`. Supply both to the same `createSigilen` instance. See [Deployment and sessions](Deployment-and-sessions.md) for the schema and pool configuration.

## Client

`SigilenProvider` takes `{ session: Session | null, children: ReactNode }`. Hooks must be used inside its tree.

| Hook | Result |
| --- | --- |
| `useSession()` | `Session` or `null` |
| `useAuth()` | `{ isAuthenticated, user, organization }` |
| `useOrganization()` | Alpha.1 only. Active organization or `null` |

[React examples](React-hooks.md) show how to pass the snapshot across the Server Component boundary.

## Failure behavior

Page protection redirects; API protection returns HTTP responses. Adapter-generated JSON failures normally include an `error` code and a `requestId`. Issuer responses, signed logout event responses and errors produced by your handler can differ. Unexpected application exceptions are not a substitute for returning your own error response. See [Troubleshooting](Troubleshooting.md).
