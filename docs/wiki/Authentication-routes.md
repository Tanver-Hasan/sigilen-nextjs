The [Quickstart](Quickstart.md) mounts one dynamic Route Handler at `app/api/auth/[action]/route.ts`. Export both `GET` and `POST`. Use the exact root-mounted paths below.

| Method | Path | Caller | Result |
| --- | --- | --- | --- |
| GET | `/api/auth/login` | Browser link | Starts hosted sign-in |
| GET | `/api/auth/signup` | Browser link | Requests the signup screen when the tenant permits it |
| GET | `/api/auth/callback` | Sigilen redirect | Validates the default query or configured `query.jwt` response, establishes a session and redirects to the app |
| POST | `/api/auth/callback` | Sigilen form | Replaces GET only when [signed `form_post.jwt`](Authorization.md) is configured over HTTPS |
| POST | `/api/auth/logout` | Same-origin form | Ends the app session and starts issuer logout when available |
| POST | `/api/auth/backchannel-logout` | Issuer only | Opt-in. Validates a signed logout event and removes stored sessions |

## Send someone back to a page

Use a native anchor, not a prefetched link. Encode the entire local path and its query as one value:

```tsx
// app/sign-in/page.tsx
export default function SignIn() {
  const target = encodeURIComponent("/private?tab=settings");
  return (
    <nav>
      <a href={`/api/auth/login?returnTo=${target}`}>Sign in</a>
      <a href={`/api/auth/signup?returnTo=${target}`}>Create account</a>
    </nav>
  );
}
```

`returnTo` is an app path, not a second OAuth redirect URI. The SDK sanitizes the value and uses `/` for a missing or rejected target. Keep secrets out of URLs. For protected pages, `requireSession("/private")` starts this flow automatically.

## What the callback does

1. The SDK starts an authorization code transaction with PKCE. If the issuer supports pushed authorization requests, the SDK can send the authorization parameters directly to the issuer before redirecting.
2. The browser completes hosted sign-in and returns to the registered callback. The server SDK checks the transaction and verifies the resulting ID token.
3. The application sets an encrypted HttpOnly session cookie or a cookie referencing a configured server store. The browser returns to the requested path.

Do not implement a second callback in React or send authorization codes to a Client Component.

## Sign out

```tsx
// app/sign-out-button.tsx
export function SignOutButton() {
  return (
    <form method="post" action="/api/auth/logout">
      <button type="submit">Sign out</button>
    </form>
  );
}
```

A normal browser form supplies the origin and follows the redirect. `GET` logout returns `405`. Missing or foreign origins on browser logout return `403`. Signed back-channel logout is a different, server-to-server flow; see [Deployment and sessions](Deployment-and-sessions.md).

**Next:** [Protect server data](Protecting-pages-and-APIs.md) or [diagnose callback errors](Troubleshooting.md).
