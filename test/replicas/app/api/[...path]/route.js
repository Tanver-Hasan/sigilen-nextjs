import { DatabaseSync } from "node:sqlite";
import { createPostgresSessionStore } from "../../../../../dist/postgres.js";
import { createSqliteSessionStore } from "../../../../../dist/sqlite.js";
import { createSigilen } from "../../../../../dist/server.js";
import { testPool } from "../../../pool.mjs";

// One connection per local test process. SQLite's database-wide writer lock
// makes races observable here; it is not a production multi-host store.
function sqliteSessions(namespace) {
  const db = new DatabaseSync(process.env.FIXTURE_DATABASE);
  db.exec("PRAGMA busy_timeout=10000");
  return createSqliteSessionStore(db, namespace);
}

function setup() {
  const namespace = { issuer: process.env.FIXTURE_ISSUER, clientId: process.env.FIXTURE_CLIENT };
  const { store, sessionTransaction } = process.env.SIGILEN_TEST_POSTGRES_PORT
    ? createPostgresSessionStore(testPool(), namespace)
    : sqliteSessions(namespace);
  return createSigilen({
    ...namespace,
    baseUrl: process.env.FIXTURE_ORIGIN,
    clientAuth: { method: "client_secret_basic", clientSecret: process.env.FIXTURE_SECRET },
    session: { secret: JSON.parse(process.env.FIXTURE_SESSION), store },
    sessionTransaction,
    backchannelLogout: true,
    scope: "openid profile offline_access",
  });
}

let sdk;
export function GET(request) {
  sdk ??= setup();
  if (new URL(request.url).pathname === "/api/protected") {
    return sdk.withAuth(async ({ getAccessToken, session }) => {
      await getAccessToken();
      return Response.json({ sub: session.user.sub, replica: process.env.FIXTURE_REPLICA });
    })(request);
  }
  return sdk.handlers.GET(request);
}

export function POST(request) {
  sdk ??= setup();
  return sdk.handlers.POST(request);
}
