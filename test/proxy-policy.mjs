import assert from "node:assert/strict";

export function checkPrivateResponse(headers) {
  const directives = (headers["cache-control"] ?? "")
    .toLowerCase()
    .split(",")
    .map((value) => value.trim());
  assert.ok(directives.includes("private") && directives.includes("no-store"), "Missing private, no-store");
  assert.ok(!directives.some((d) => /^(public|s-maxage)\b/.test(d)), "Conflicting shared cache policy");
  assert.ok(Number(headers.age ?? 0) === 0, "Unexpected cached response age");
  for (const header of ["cf-cache-status", "x-cache", "x-vercel-cache"]) {
    assert.ok(!/\b(hit|stale|revalidated)\b/i.test(headers[header] ?? ""), "Unexpected proxy cache hit");
  }
  assert.ok(headers["referrer-policy"] === "no-referrer", "Missing no-referrer policy");
}

// Retain names and deletion state only. Never include raw headers in assertion errors.
export function checkAuthCookies(action, setCookies, transaction) {
  const sessions = [];
  const transactions = [];
  for (const line of setCookies ?? []) {
    const [pair, ...attributes] = line.split(";");
    const name = pair.split("=")[0];
    const session = /^__Host-sigilen_session(?:\.\d+)?$/.test(name);
    if (!session && !name.startsWith("__Host-sigilen_txn_")) continue;
    const flags = attributes.map((a) => a.trim().toLowerCase());
    assert.ok(
      ["secure", "httponly", "samesite=lax", "path=/"].every((flag) => flags.includes(flag)) &&
        !flags.some((flag) => flag.startsWith("domain=")),
      "Invalid host-only cookie policy",
    );
    const cleared = flags.includes("max-age=0");
    assert.ok(pair.startsWith(`${name}=`) && (pair.length === name.length + 1) === cleared, "Invalid cookie value or expiry");
    (session ? sessions : transactions).push({ name, cleared });
  }
  if (action === "login") {
    const current = transactions.filter((c) => !c.cleared);
    assert.equal(current.length, 1, "Expected a new transaction cookie");
    return current[0].name;
  }
  if (action === "callback") {
    assert.ok(
      transactions.some((c) => c.name === transaction && c.cleared),
      "Callback did not clear the login transaction",
    );
    assert.ok(
      sessions.some((c) => !c.cleared),
      "Callback did not set a session cookie",
    );
  } else {
    assert.ok(action === "logout" && sessions.length > 0 && sessions.every((c) => c.cleared), "Logout did not expire the session");
  }
}
