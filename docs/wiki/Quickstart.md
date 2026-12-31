Use the bundled demo to see the complete redirect flow without credentials. To add Sigilen to your own app, build a package from the same checkout and register a confidential web application.

## 1. Choose a checkout

Use Git, a current Node.js 22, 24 or 26 patch release, and pnpm 12.31.0. Pick **one** checkout:

```sh
# Default branch: basic authentication
git clone --branch staging --single-branch https://github.com/Tanver-Hasan/sigilen-nextjs.git
```

```sh
# Alternative: alpha.1 candidate with My Account
git clone --branch feat/account-readiness --single-branch https://github.com/Tanver-Hasan/sigilen-nextjs.git
```

```sh
cd sigilen-nextjs
pnpm install --frozen-lockfile
pnpm demo
```

Open **http://127.0.0.1:3000**. Use that exact host rather than `localhost` throughout the demo.

| Action | Expected result |
| --- | --- |
| Click **Send request** | `GET /api/me` returns `401` |
| Open the protected page | The loopback issuer signs you in as Alex Chen and returns you to `/private` |
| Go back and send the request again | `200` with `subject: "demo-user"` |
| Alpha.1: open **My Account** and send a request | A simulated profile and session count |
| Sign out, then send the original request | `401` |

The demo accepts no real credentials. Its issuer signs in a fictional user automatically and creates new keys on restart. Keep it on loopback; never deploy or tunnel it. Stop it with `Ctrl+C`.

## 2. Install the package in an existing app

From the SDK checkout, build the tarball. Use the filename printed by `pnpm pack`, not a GitHub source archive.

```sh
pnpm pack
```

From your **application** directory, run the matching command, replacing the path with the actual tarball path:

```sh
# Default checkout
pnpm add /path/to/sigilen-nextjs-0.1.0-alpha.0.tgz

# OR the My Account candidate
pnpm add /path/to/sigilen-nextjs-0.1.0-alpha.1.tgz
```

Import `/server` and `/client`, not the package root. Alpha.1 also exports an optional [PostgreSQL store](Deployment-and-sessions.md) at `/postgres`. The Sigilen dependencies resolve from pinned GitHub release URLs, so your installer must be able to fetch those assets.

## 3. Connect your tenant

Follow [Configuration](Configuration.md) to register the callback, logout URL and server environment. To use the **bundled example** instead of your own app, fill in `example/.env.local` and run `pnpm dev` from the SDK checkout. The example already includes the following files.

## 4. Mount authentication

These paths assume an `app/` directory at the project root. If you use `src/app/`, put `auth.ts` inside `src/` as well.

```ts
// auth.ts
import { createSigilen } from "@sigilen/nextjs/server";

export const sigilen = createSigilen();
```

```ts
// app/api/auth/[action]/route.ts
import { sigilen } from "../../../../auth";

export const runtime = "nodejs";
export const { GET, POST } = sigilen.handlers;
```

```tsx
// app/page.tsx
import { sigilen } from "../auth";

export default async function Home() {
  const session = await sigilen.getSession();
  if (!session) return <a href="/api/auth/login">Sign in</a>;
  return (
    <form method="post" action="/api/auth/logout">
      <p>Signed in as {session.user.name ?? session.user.sub}</p>
      <button type="submit">Sign out</button>
    </form>
  );
}
```

Run your application's dev server on the registered origin. Sign in, confirm the name or subject appears, reload the page, then sign out. No Next.js middleware or React provider is required for this server-rendered page.

**Next:** [Protect a page and an API](Protecting-pages-and-APIs.md) or [add React hooks](React-hooks.md).
