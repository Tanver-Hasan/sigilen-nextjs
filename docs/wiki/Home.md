# Sigilen for Next.js

`@sigilen/nextjs` adds hosted sign-in to a Next.js App Router application. The server handles the OAuth callback and session cookies. React components receive a small user and organization snapshot, not the credentials used to call APIs.

**Start here:** [Run the demo or install the SDK](Quickstart.md) &middot; [Connect a Sigilen tenant](Configuration.md) &middot; [Protect a page and API](Protecting-pages-and-APIs.md)

## Which version are you using?

These guides target the GitHub prerelease, not an npm registry package. The earlier source builds are listed for upgrades.

| Build | Source | Features |
| --- | --- | --- |
| `0.1.0-alpha.2` | [GitHub prerelease](https://github.com/Tanver-Hasan/sigilen-nextjs/releases/tag/v0.1.0-alpha.2) | Adds [advanced authorization](Authorization.md), step-up, organization switching, React components, SQLite and testing helpers |
| `0.1.0-alpha.1` | [Earlier source build](https://github.com/Tanver-Hasan/sigilen-nextjs/tree/a5fd8d69a104e117bbd773721a5ecc5fbc5f826f) | Adds My Account, organization guards, `useOrganization()`, back-channel logout, optional PostgreSQL storage and [session monitoring](Session-monitoring.md) |
| `0.1.0-alpha.0` | [Original source build](https://github.com/Tanver-Hasan/sigilen-nextjs/tree/cb6af648dbef1fe8430d9616a40a281b4f07bc35) | Login, signup, callback, logout, server sessions, protected handlers and React hooks |

See [Testing and upgrades](Testing-and-upgrades.md) for the checks and known limits.

## Choose a guide

| I want to... | Read |
| --- | --- |
| Set redirect URLs, secrets, scopes and session lifetimes | [Configuration](Configuration.md) |
| Start or end a session and return to the right page | [Authentication routes](Authentication-routes.md) |
| Read a session, protect server data or call another API | [Protecting pages and APIs](Protecting-pages-and-APIs.md) |
| Show signed-in state in a Client Component | [React hooks](React-hooks.md) |
| Check organization membership and roles | [Organizations](Organizations.md) |
| Let people edit their profile or manage MFA and sessions | [My Account](My-Account.md) |
| Look up signatures, types and return values | [API reference](API-reference.md) |
| Deploy behind a proxy or revoke stored sessions | [Deployment and sessions](Deployment-and-sessions.md) |
| Diagnose a failed callback, missing scope or stale session | [Troubleshooting](Troubleshooting.md) |

## Runtime support

Use Next.js 16 App Router, React 19, Node.js 22 or newer and ESM imports. The SDK assumes routes are mounted at the origin root. Pages Router, Edge runtime and a Next.js `basePath` are outside this guide.

[Source repository](https://github.com/Tanver-Hasan/sigilen-nextjs) &middot; [Report a reproducible issue](https://github.com/Tanver-Hasan/sigilen-nextjs/issues)
