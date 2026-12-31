import { ACCOUNT_SCOPES, createAccount, myAccountAudience, type AccountApi, type AccountScope } from "@sigilen/auth";
import { SigilenServerError, type RequestAuth, type SigilenServer } from "@sigilen/server";
import { proofFetch } from "./resources.js";

export type ServerAccount = Omit<AccountApi, "openHosted">;

export function accountScopes(values: readonly string[]): AccountScope[] {
  const scopes = values.filter((value): value is AccountScope => ACCOUNT_SCOPES.some((scope) => scope === value));
  if (scopes.length !== values.length) throw new TypeError("Unknown My Account scope");
  return [...new Set(scopes)];
}

export function checkedToken(auth: RequestAuth): RequestAuth["getAccessToken"] {
  return async (options) => {
    const token = await auth.getAccessToken(options);
    const granted = new Set(token.scope.split(/\s+/));
    if (options?.scope?.split(/\s+/).some((scope) => scope && !granted.has(scope))) {
      throw new SigilenServerError("insufficient_scope", 403, "The grant does not cover this operation.");
    }
    return token;
  };
}

/** Bridge the typed account client to this request's encrypted session, never a browser token store. */
export function requestAccount(
  server: SigilenServer,
  request: Request,
  scopes: readonly AccountScope[],
  getAccessToken: RequestAuth["getAccessToken"],
  sessionEnded: () => void,
): ServerAccount {
  const { issuer, clientId, baseUrl, fetch, timeoutMs } = server.options;
  const audience = myAccountAudience(issuer);
  const api = createAccount({
    issuer,
    clientId,
    redirectUri: `${baseUrl}/`,
    fetch,
    sessionEnded,
    navigate() {
      throw new TypeError("Render a link to account.hostedUrl() instead");
    },
    async stepUp() {
      // A server handler cannot complete interactive MFA or safely replay a mutation.
      throw new SigilenServerError("insufficient_user_authentication", 401, "Stronger authentication required.");
    },
    async getGrant({ resource, scope, forceRefresh }) {
      if (resource !== audience || !scope || !scopes.some((allowed) => allowed === scope)) {
        throw new SigilenServerError("insufficient_scope", 403, "My Account access was not configured.");
      }
      if (forceRefresh) throw new SigilenServerError("login_required", 401, "Sign in again.");
      // Do not narrow the whole session to one operation when refreshing a rotated grant.
      const token = await getAccessToken({ resource });
      if (!token.scope.split(/\s+/).includes(scope)) {
        throw new SigilenServerError("insufficient_scope", 403, "My Account scope was not granted.");
      }
      return {
        audience,
        scope: token.scope,
        expiresAt: token.expiresAt,
        accessToken: async () => token.accessToken,
        async fetch(input, init) {
          const url = new URL(input instanceof Request ? input.url : input);
          if (url.origin !== new URL(issuer).origin || !/^\/me\/v1(?:\/|$)/.test(url.pathname)) {
            throw new SigilenServerError("invalid_target", 403, "Unexpected My Account endpoint.");
          }
          if (init?.method && init.method !== "GET" && ["GET", "HEAD"].includes(request.method)) {
            throw new SigilenServerError("forbidden", 403, "Account changes require a mutation handler.");
          }
          const headers = new Headers(init?.headers);
          const send = proofFetch(token);
          if (!send) headers.set("authorization", `Bearer ${token.accessToken}`);
          let response: Response;
          try {
            response = await (send ?? fetch)(url, {
              ...init,
              headers,
              cache: "no-store",
              redirect: "manual",
              signal: AbortSignal.timeout(timeoutMs),
            });
          } catch {
            throw new SigilenServerError("service_unavailable", 503, "My Account is unavailable.");
          }
          if ((response.status >= 300 && response.status < 400) || response.status === 429 || response.status >= 500) {
            await response.body?.cancel();
            throw new SigilenServerError("service_unavailable", 503, "My Account is unavailable.");
          }
          return response;
        },
      };
    },
  });
  return {
    ...api,
    async unlinkIdentity(identityId) {
      await api.unlinkIdentity(identityId);
      // The tenant ends all sign-ins because any one could have used the removed identity.
      sessionEnded();
    },
    async revokeConsent(target) {
      await api.revokeConsent(target);
      if (target.trim() === clientId) sessionEnded();
    },
  };
}
