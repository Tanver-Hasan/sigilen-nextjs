# Sigilen for Next.js

`@sigilen/nextjs` adds hosted sign-in to a Next.js App Router application. The server handles the OAuth callback and session cookies. React components receive a small user and organization snapshot, not the credentials used to call APIs.

**Start here:** [Run the demo or install the SDK](Quickstart.md) &middot; [Connect a Sigilen tenant](Configuration.md) &middot; [Protect a page and API](Protecting-pages-and-APIs.md)

## Which version are you using?

These guides cover two **source builds**. Neither is a stable npm release. Check the version in the SDK's `package.json` before copying an example.

| Build | Source | Features |
| --- | --- | --- |
| `0.1.0-alpha.0` | [Default branch at cb6af64](https://github.com/Tanver-Hasan/sigilen-nextjs/tree/cb6af648dbef1fe8430d9616a40a281b4f07bc35) | Login, signup, callback, logout, server sessions, protected handlers and React hooks |
| `0.1.0-alpha.1` | [Draft candidate](https://github.com/Tanver-Hasan/sigilen-nextjs/tree/feat/account-readiness) | Adds My Account, organization guards, `useOrganization()`, back-channel logout, optional PostgreSQL storage and [session monitoring](Session-monitoring.md) |

Unmarked examples work with both builds. **Alpha.1 only** means you need the candidate, not the default branch. See [Testing and upgrades](Testing-and-upgrades.md) for the checks and known limits.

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
