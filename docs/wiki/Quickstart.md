Use the bundled demo to see the complete redirect flow without credentials. For an existing app, skip to step 2. No SDK checkout or local build is required.

## 1. Run the demo (optional)

Use Git, a current Node.js 22, 24 or 26 patch release, and pnpm 12.31.0.

```sh
git clone --branch v0.1.0-alpha.2 --single-branch https://github.com/Tanver-Hasan/sigilen-nextjs.git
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
| Open **My Account** and send a request | A simulated profile and session count |
| Sign out, then send the original request | `401` |

The demo accepts no real credentials. Its issuer signs in a fictional user automatically and creates new keys on restart. Keep it on loopback; never deploy or tunnel it. Stop it with `Ctrl+C`.

## 2. Install the package in an existing app

From an npm-managed Next.js 16 App Router application with React 19 and Node.js 22+, install the built GitHub release asset, not a source archive:

```sh
npm install https://github.com/Tanver-Hasan/sigilen-nextjs/releases/download/v0.1.0-alpha.2/sigilen-nextjs-0.1.0-alpha.2.tgz
```

Commit `package-lock.json`. The npm CLI fetches the SDK from GitHub, not the npm registry. The default pnpm 12 policy blocks this package's nested GitHub dependencies (`ERR_PNPM_EXOTIC_SUBDEP`). For pnpm, use the standalone demo in step 1 rather than disabling that policy or mixing lockfiles.

Import `/server` and `/client`, not the package root. Optional entries include `/components`, `/testing`, `/sqlite` and the [PostgreSQL store](Deployment-and-sessions.md) at `/postgres`. The Sigilen dependencies resolve from pinned GitHub release URLs, so your installer must be able to fetch those assets.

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
