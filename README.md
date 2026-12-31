# @sigilen/nextjs

Open source under the [MIT License](LICENSE).

[SDK Wiki](https://github.com/Tanver-Hasan/sigilen-nextjs/wiki) | [Quickstart](docs/wiki/Quickstart.md) | [API reference](docs/wiki/API-reference.md) | [My Account (alpha.1)](docs/wiki/My-Account.md) | [Troubleshooting](docs/wiki/Troubleshooting.md)

Next.js 16 App Router, React 19, Node.js 22+. This alpha is available from source, not published on npm. It adapts the [Sigilen server SDK](https://github.com/Tanver-Hasan/sigilen-server-nodejs) for a confidential web application. No middleware, client secret in the browser, or second SPA session.

## Try it without credentials

Run from the root of this repository with pnpm 12:

```sh
pnpm install --frozen-lockfile
pnpm demo
```

Open **http://127.0.0.1:3000** (not `localhost`). Send a request while signed out: `/api/me` returns `401`. Open the protected page. The local test issuer signs you in as Alex Chen and returns you to `/private`. Go back and send another request: `200`. Sign out and check for `401` again.

`pnpm demo` starts an ephemeral issuer and Next dev server on loopback. It uses the actual SDK, redirects, PKCE, JWKS verification and encrypted cookies, **not** a live Sigilen tenant. It does not authenticate real people. Never expose it via a tunnel or use the fixture in production. Stop with Ctrl+C. Restarting creates fresh keys.

## Use a Sigilen tenant

1. Register a confidential Web Application with `client_secret_basic` and scopes `openid profile email`. Use **`http://127.0.0.1:3000/api/auth/callback`** as the exact redirect URI and **`http://127.0.0.1:3000/`** as the post-logout redirect URI.
2. Copy `example/.env.example` to `example/.env.local`. Fill in the issuer, client ID, client secret and a fresh session secret (`openssl rand -hex 32`). Do not reuse session secrets across issuers, clients or deployments. Never use `NEXT_PUBLIC_` for secrets.
3. Stop demo mode, run `pnpm dev`, and visit the registered origin. Sign in or create an account if your tenant permits signup. Use HTTPS and update both registered URLs for production. Keep authorization query strings and cookies out of access logs.

## Add to another App Router app

Run `pnpm pack` here and install the resulting `.tgz` in your app with `pnpm add /path/to/sigilen-nextjs-0.1.0-alpha.0.tgz`. The runtime dependency `@sigilen/server` currently comes from its pinned GitHub release. Set `SIGILEN_ISSUER`, `SIGILEN_BASE_URL` (public origin only), `SIGILEN_CLIENT_ID`, `SIGILEN_CLIENT_SECRET` and `SIGILEN_SESSION_SECRET` in your server environment.

```ts
// auth.ts
import { createSigilen } from "@sigilen/nextjs/server";

export const sigilen = createSigilen();
```

```ts
// app/api/auth/[action]/route.ts
import { sigilen } from "../../../../auth";

export const { GET, POST } = sigilen.handlers;
```

Use native links for `GET /api/auth/login` and `GET /api/auth/signup`, not a prefetched Next link. Append `?returnTo=%2Fprivate` to return to an app path. The SDK owns `GET /api/auth/callback`. Sign out with a same-origin form; GET logout is rejected.

```tsx
// app/page.tsx
import { sigilen } from "../auth";

export default async function Home() {
  const session = await sigilen.getSession();
  if (!session) return <a href="/api/auth/login">Sign in</a>;
  return (
    <form action="/api/auth/logout" method="post">
      {session.user.name ?? session.user.sub}
      <button type="submit">Sign out</button>
    </form>
  );
}
```

- `await sigilen.requireSession("/private")` returns a session or redirects to login. Check access in **each** protected page, action and data operation, not just a shared layout. With Cache Components, put request-time reads under `Suspense`.
- `await sigilen.getSession(request?)` reads the encrypted cookie. Server Components cannot persist renewal or deletion cookies. To renew sessions or request API tokens, use `withAuth` in a Route Handler.
- `SigilenProvider` from `@sigilen/nextjs/client` accepts `session={session}`. Descendants can use `useSession()` and `useAuth()` to render the **last server snapshot** (user, organization, expiry in epoch seconds). No polling or browser token storage. Re-render from the server after auth changes. Client state is never authorization.

```ts
// app/api/me/route.ts
import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(({ session }) =>
  Response.json({ subject: session.user.sub, organization: session.organization?.id ?? null }),
);
```

`withAuth` verifies the application session, requires a matching `Origin` for mutations, returns 401 for anonymous requests, and commits pending cookies on the response. It does **not** authorize a particular resource. Check organization membership, role and ownership on the server. Use the verified subject, not email, as identity within your issuer.

For custom configuration pass a complete `SigilenOptions` object **instead** of relying on environment defaults: `issuer`, `baseUrl`, `clientId`, `clientAuth`, `session`, and optionally `resources`, `scope`, `login: { organization, connection }`, `usePar` or other server options. Login hints are not authorization. Use `scope: "openid profile email offline_access"` only when refresh is needed and enabled. Inside `withAuth`, `await getAccessToken({ resource })` retrieves a server-side grant for a configured resource. Never serialize it or send it to a user-supplied URL. Return a `Response` from the handler so rotated cookies reach the browser.

## Checks

```sh
pnpm typecheck
pnpm test
pnpm build:example
pnpm --filter sigilen-nextjs-example typecheck
pnpm exec playwright install chromium  # if needed
pnpm test:e2e                          # with pnpm demo running in another terminal
```

See `DESIGN.md` in the source tree for the competitor comparison and integration boundaries. This version targets the root-mounted App Router on Node.js, not Pages Router, Edge, or a Next `basePath`.
