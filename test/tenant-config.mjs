import { BlockList, isIP } from "node:net";

const localAddresses = new BlockList();
localAddresses.addSubnet("127.0.0.0", 8);
localAddresses.addAddress("0.0.0.0");
localAddresses.addAddress("::", "ipv6");
localAddresses.addAddress("::1", "ipv6");

function validOrigin(value, allowLoopback) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  const local = allowLoopback && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
  return url.origin === value && (url.protocol === "https:" || local);
}

function deployedOrigin(value) {
  if (!validOrigin(value, false)) return false;
  const host = new URL(value).hostname.replace(/^\[|\]$|\.$/g, "");
  if (isIP(host)) return !localAddresses.check(host, isIP(host) === 6 ? "ipv6" : "ipv4");
  return host !== "localhost" && !host.endsWith(".localhost");
}

export function tenantConfig(env, { staging = false, deployment = false } = {}) {
  const { SIGILEN_BASE_URL: baseURL, SIGILEN_ISSUER: issuer, SIGILEN_TEST_USERNAME: username, SIGILEN_TEST_PASSWORD: password } = env;
  const scopes = new Set(env.SIGILEN_ACCOUNT_SCOPES?.split(/\s+/));
  const errors = [];
  if (deployment) {
    if (!deployedOrigin(baseURL)) errors.push("SIGILEN_BASE_URL must be a non-loopback HTTPS origin");
    if (!deployedOrigin(issuer)) errors.push("SIGILEN_ISSUER must be a non-loopback HTTPS origin");
  } else {
    if (!validOrigin(baseURL, true)) errors.push("SIGILEN_BASE_URL must be an HTTPS or loopback HTTP origin");
    if (!validOrigin(issuer, !staging)) {
      errors.push(`SIGILEN_ISSUER must be an ${staging ? "HTTPS" : "HTTPS or loopback HTTP"} origin`);
    }
  }
  if (!username?.trim()) errors.push("Set SIGILEN_TEST_USERNAME for a disposable user");
  if (!password?.trim()) errors.push("Set SIGILEN_TEST_PASSWORD for that user");
  if (staging || deployment) {
    for (const scope of ["account:profile:read", "account:sessions:read"]) {
      if (!scopes.has(scope)) errors.push(`SIGILEN_ACCOUNT_SCOPES must include ${scope}`);
    }
  }
  // Never interpolate configuration values: even a malformed URL can contain a secret.
  if (errors.length) throw new Error(`Check the test environment:\n- ${errors.join("\n- ")}`);
  return { baseURL, issuer, username, password, scopes };
}
