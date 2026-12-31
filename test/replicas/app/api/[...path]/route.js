import { DatabaseSync } from "node:sqlite";
import { createPostgresSessionStore } from "../../../../../dist/postgres.js";
import { createSigilen } from "../../../../../dist/server.js";
import { testPool } from "../../../pool.mjs";

// One connection per local test process. SQLite's database-wide writer lock
// makes races observable here; it is not a production multi-host store.
function sqliteSessions() {
  const db = new DatabaseSync(process.env.FIXTURE_DATABASE);
  db.exec("PRAGMA busy_timeout=10000; CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, data TEXT, expiry INTEGER)");
  const store = {
    async get(id) {
      const row = db.prepare("SELECT data FROM sessions WHERE id=? AND expiry>unixepoch()").get(id);
      return row ? JSON.parse(row.data) : null;
    },
    async set(id, data, expiry) {
      db.prepare("INSERT OR REPLACE INTO sessions VALUES(?,?,?)").run(id, JSON.stringify(data), expiry);
    },
    async delete(id) {
      db.prepare("DELETE FROM sessions WHERE id=?").run(id);
    },
    async deleteBy({ sub, sid }) {
      db.prepare("DELETE FROM sessions WHERE json_extract(data, '$.sub')=? OR json_extract(data, '$.oidcSid')=?").run(
        sub ?? null,
        sid ?? null,
      );
    },
  };
  let queue = Promise.resolve();
  return {
    store,
    sessionTransaction(work) {
      const task = queue.then(async () => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const result = await work();
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      });
      queue = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },
  };
}

function setup() {
  const namespace = { issuer: process.env.FIXTURE_ISSUER, clientId: process.env.FIXTURE_CLIENT };
  const { store, sessionTransaction } = process.env.SIGILEN_TEST_POSTGRES_PORT
    ? createPostgresSessionStore(testPool(), namespace)
    : sqliteSessions();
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
