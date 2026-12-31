import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { DatabaseSync } from "node:sqlite";
import type { SessionStore } from "@sigilen/server";
import { validSession } from "./session.js";

// All callers sharing one SQLite connection must queue behind its open transaction,
// including callback writes and back-channel logout outside sessionTransaction.
const queues = new WeakMap<DatabaseSync, Promise<void>>();
const active = new AsyncLocalStorage<{ db: DatabaseSync; open: boolean }>();

export function createSqliteSessionStore(db: DatabaseSync, options: { issuer: string; clientId: string }) {
  const issuer = new URL(options.issuer).toString().replace(/\/+$/, "");
  if (!options.clientId.trim()) throw new TypeError("clientId is required");
  const namespace = [issuer, options.clientId] as const;
  db.exec(`CREATE TABLE IF NOT EXISTS sigilen_sessions (
    issuer TEXT NOT NULL, client TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, expiry INTEGER NOT NULL,
    PRIMARY KEY (issuer, client, id))`);

  async function run<T>(work: () => T | Promise<T>): Promise<T> {
    const context = active.getStore();
    if (context?.db === db) {
      if (!context.open) throw new Error("SQLite transaction ended");
      return work();
    }
    const task = (queues.get(db) ?? Promise.resolve()).then(work);
    queues.set(
      db,
      task.then(
        () => undefined,
        () => undefined,
      ),
    );
    return task;
  }
  const store: SessionStore = {
    get: (id) =>
      run(() => {
        const row = db
          .prepare("SELECT data FROM sigilen_sessions WHERE issuer=? AND client=? AND id=? AND expiry>unixepoch()")
          .get(...namespace, id);
        if (typeof row?.data !== "string") return null;
        const data: unknown = JSON.parse(row.data);
        return validSession(data, id, issuer) ? data : null;
      }),
    set: (id, data, expiry) =>
      run(() => {
        if (!validSession(data, id, issuer) || !Number.isSafeInteger(expiry)) throw new TypeError("Invalid stored session");
        db.prepare("INSERT OR REPLACE INTO sigilen_sessions VALUES(?,?,?,?,?)").run(...namespace, id, JSON.stringify(data), expiry);
      }),
    delete: (id) =>
      run(() => {
        db.prepare("DELETE FROM sigilen_sessions WHERE issuer=? AND client=? AND id=?").run(...namespace, id);
      }),
    deleteBy: ({ sub, sid }) =>
      run(() => {
        db.prepare(`DELETE FROM sigilen_sessions WHERE issuer=? AND client=?
        AND (json_extract(data,'$.sub')=? OR json_extract(data,'$.oidcSid')=?)`).run(...namespace, sub ?? null, sid ?? null);
      }),
  };
  function sessionTransaction<T>(work: () => Promise<T>) {
    return run(async () => {
      const context = { db, open: true };
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = await active.run(context, work);
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      } finally {
        context.open = false;
      }
    });
  }
  return { store, sessionTransaction };
}
