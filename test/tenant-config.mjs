function validOrigin(value, allowLoopback) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  const local = allowLoopback && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
  return url.origin === value && (url.protocol === "https:" || local);
}

export function tenantConfig(env, { staging = false } = {}) {
  const { SIGILEN_BASE_URL: baseURL, SIGILEN_ISSUER: issuer, SIGILEN_TEST_USERNAME: username, SIGILEN_TEST_PASSWORD: password } = env;
  const scopes = new Set(env.SIGILEN_ACCOUNT_SCOPES?.split(/\s+/));
  const errors = [];
  if (!validOrigin(baseURL, true)) errors.push("SIGILEN_BASE_URL must be an HTTPS or loopback HTTP origin");
  if (!validOrigin(issuer, !staging)) {
    errors.push(`SIGILEN_ISSUER must be an ${staging ? "HTTPS" : "HTTPS or loopback HTTP"} origin`);
  }
  if (!username?.trim()) errors.push("Set SIGILEN_TEST_USERNAME for a disposable user");
  if (!password?.trim()) errors.push("Set SIGILEN_TEST_PASSWORD for that user");
  if (staging) {
    for (const scope of ["account:profile:read", "account:sessions:read"]) {
      if (!scopes.has(scope)) errors.push(`SIGILEN_ACCOUNT_SCOPES must include ${scope}`);
    }
  }
  // Never interpolate configuration values: even a malformed URL can contain a secret.
  if (errors.length) throw new Error(`Check the test environment:\n- ${errors.join("\n- ")}`);
  return { baseURL, issuer, username, password, scopes };
}
