## Register a web application

Create a **confidential Web Application** in your Sigilen tenant. Use authorization code flow, `client_secret_basic` and the `openid profile email` scopes for the default setup. Keep the client secret on the server.

For local testing, register these exact values:

| Tenant setting | Value | Why |
| --- | --- | --- |
| OAuth redirect URI | `http://127.0.0.1:3000/api/auth/callback` | Receives the authorization response |
| Post-logout redirect URI | `http://127.0.0.1:3000/` | Receives the browser after logout |
| Additional redirect URI, alpha.1 hosted accounts | `http://127.0.0.1:3000/` | Receives the browser after self-service; register it as a redirect URI, not just a logout URI |

The issuer is the tenant origin, not your app origin, `/authorize` URL or discovery document. For production, use your public HTTPS application origin everywhere. Do not mix hostnames or ports.

## Environment mode

`createSigilen()` reads configuration lazily on first use. Put the following in `.env.local` in your Next.js project, or `example/.env.local` for the bundled example. Replace each placeholder.

```dotenv
SIGILEN_BASE_URL=http://127.0.0.1:3000
SIGILEN_ISSUER=https://YOUR-TENANT.sigilen.com
SIGILEN_CLIENT_ID=YOUR_CLIENT_ID
SIGILEN_CLIENT_SECRET=YOUR_CLIENT_SECRET
SIGILEN_SESSION_SECRET=YOUR_RANDOM_SESSION_SECRET
```

Generate `SIGILEN_SESSION_SECRET` with `openssl rand -hex 32`. Use a new secret per environment, issuer and client; share it across replicas of the same app. The value must have at least 32 characters. Do not commit it or expose it with a `NEXT_PUBLIC_` prefix.

**Alpha.1 only:** the adapter rejects a blank or repeated session key and an exact match with a string client credential, including a retiring key. If you use rotation, check the entire list before deploying. If a credential was reused, replace it with independently generated material. Never include a compromised key in a rollout overlap. See [Deployment and sessions](Deployment-and-sessions.md).

**Alpha.1 only:** `SIGILEN_ACCOUNT_SCOPES` is optional. It is a space-separated list, not JSON. Leave it unset for basic authentication and hosted self-service. See [My Account](My-Account.md) before enabling API access.

Restart Next.js after changing environment values. Sign in again when adding scopes or resources; a previous session does not acquire new permissions.

## Explicit configuration

Passing an options object **replaces** environment mode. It does not merge missing options from the environment. Use this form when you need custom scopes, a session store or login preferences. The example uses a factory so importing the file during a build does not require secrets.

```ts
// configured-auth.ts
import { createSigilen, type SigilenOptions } from "@sigilen/nextjs/server";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

let instance: ReturnType<typeof createSigilen> | undefined;

export function getSigilen() {
  if (instance) return instance;
  const options: SigilenOptions = {
    issuer: required("SIGILEN_ISSUER"),
    baseUrl: required("SIGILEN_BASE_URL"),
    clientId: required("SIGILEN_CLIENT_ID"),
    clientAuth: {
      method: "client_secret_basic",
      clientSecret: required("SIGILEN_CLIENT_SECRET"),
    },
    session: { secret: required("SIGILEN_SESSION_SECRET") },
    scope: "openid profile email",
    login: { uiLocales: ["en"] },
  };
  return (instance = createSigilen(options));
}
```

Use the factory inside request handlers instead of the Quickstart singleton:

```ts
// app/api/auth/[action]/route.ts (alternative)
import { getSigilen } from "../../../../configured-auth";

export const GET = (request: Request) => getSigilen().handlers.GET(request);
export const POST = (request: Request) => getSigilen().handlers.POST(request);
```

In the other examples, replace `sigilen` with `getSigilen()` at request time. Use one configuration consistently throughout your app.

## Option defaults

| Option | Default or constraint |
| --- | --- |
| `issuer`, `clientId`, `clientAuth`, `baseUrl`, `session.secret` | Required. `baseUrl` is an origin with no path. `clientAuth` supports `client_secret_basic` or `private_key_jwt` in explicit mode |
| `scope` | `openid profile email`. Must include `openid`. Add `offline_access` only for a client allowed to obtain refresh tokens |
| `resources` | No explicit resource. Use registered resource identifiers for downstream APIs |
| `login` | Optional `organization`, `connection`, `prompt`, `loginHint`, `maxAge`, `acrValues`, `uiLocales`. The adapter controls `screen` and `returnTo` |
| `usePar` | Uses pushed authorization requests when advertised; an issuer requirement takes precedence |
| `postLogoutRedirectUri` | Application origin plus `/`. Use an absolute registered same-origin URL. Alpha.1 enforces this origin |
| `session.rollingSeconds` / `session.absoluteSeconds` | `86400` / `604800` seconds. Alpha.1 requires positive whole seconds within JavaScript's safe integer range |
| `session.cookieName` / `session.store` | Optional custom name and server-side store. See [Deployment and sessions](Deployment-and-sessions.md) |
| `sessionTransaction` | Optional top-level function for coordinating a shared store across replicas. Requires `session.store`. See [Deployment and sessions](Deployment-and-sessions.md) |
| `onSessionMetric` | Optional alpha.1 observer for shared store and transaction timings. See [Session monitoring](Session-monitoring.md) |
| `timeoutMs` / `clockToleranceSeconds` | `5000` ms / `60` seconds. Clock tolerance accepts `0` through `120` |
| `accountScopes` / `backchannelLogout` | Alpha.1 only. No account API scopes and no back-channel route by default |

Custom `fetch`, `onEvent` and `onError` are advanced server SDK options. Keep errors generic and do not log request headers, authorization queries or tokens. Route path overrides are not exposed by the Next.js adapter.
