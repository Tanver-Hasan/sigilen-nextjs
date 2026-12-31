import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { SessionStore } from "@sigilen/server";
import { validSession } from "./session.js";

// Accept a node-postgres Pool without making its driver or types runtime requirements.
interface Connection {
  query(sql: string, values?: unknown[]): Promise<{ command: string; rows: Record<string, unknown>[] }>;
}

interface Client extends Connection {
  on(event: "error", listener: () => void): void;
  off(event: "error", listener: () => void): void;
  release(destroy?: boolean): void;
}

export interface PostgresPool extends Connection {
  connect(): Promise<Client>;
}

/** Create once for one issuer and client. Supply both returned values to createSigilen. */
export function createPostgresSessionStore(pool: PostgresPool, { issuer, clientId }: { issuer: string; clientId: string }) {
  if (!issuer?.trim() || !clientId?.trim()) throw new TypeError("issuer and clientId are required");
  const namespace = [new URL(issuer).toString().replace(/\/+$/, ""), clientId] as const;
  const active = new AsyncLocalStorage<{ client: Client | null }>();
  const db = () => {
    const context = active.getStore();
    if (!context) return pool;
    if (!context.client) throw new Error("Session transaction has ended");
    return context.client;
  };
  const store: SessionStore = {
    async get(id) {
      const { rows } = await db().query(
        `SELECT session_data FROM public.sigilen_sessions
         WHERE issuer = $1 AND client_id = $2 AND id = $3 AND expires_at > clock_timestamp()
         FOR UPDATE`,
        [...namespace, id],
      );
      const data = rows[0]?.session_data;
      return validSession(data, id, namespace[0]) ? data : null;
    },
    async set(id, data, expiresAtSec) {
      if (!validSession(data, id, namespace[0]) || !Number.isSafeInteger(expiresAtSec)) throw new TypeError("Invalid stored session");
      await db().query(
        `INSERT INTO public.sigilen_sessions (issuer, client_id, id, session_data, expires_at)
         VALUES ($1, $2, $3, $4::jsonb, to_timestamp($5))
         ON CONFLICT (issuer, client_id, id) DO UPDATE
         SET session_data = EXCLUDED.session_data, expires_at = EXCLUDED.expires_at`,
        [...namespace, id, JSON.stringify(data), expiresAtSec],
      );
    },
    async delete(id) {
      await db().query("DELETE FROM public.sigilen_sessions WHERE issuer = $1 AND client_id = $2 AND id = $3", [...namespace, id]);
    },
    async deleteBy({ sub, sid }) {
      if (!sub && !sid) return;
      await db().query(
        `DELETE FROM public.sigilen_sessions WHERE issuer = $1 AND client_id = $2
         AND (session_data->>'sub' = $3 OR session_data->>'oidcSid' = $4)`,
        [...namespace, sub ?? null, sid ?? null],
      );
    },
  };

  async function sessionTransaction<T>(work: () => Promise<T>): Promise<T> {
    const client = await pool.connect();
    const context: { client: Client | null } = { client };
    let discard = false;
    // A checked-out pg client can disconnect while the issuer request is in flight.
    const disconnected = () => {
      discard = true;
      context.client = null;
    };
    client.on("error", disconnected);
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '5s'");
      const result = await active.run(context, work);
      context.client = null;
      if (discard) throw new Error("Session connection lost");
      // An earlier SQL error can abort a transaction even when the caller handled it.
      if ((await client.query("COMMIT")).command !== "COMMIT") throw new Error("Session transaction aborted");
      return result;
    } catch (error) {
      try {
        if (!discard) await client.query("ROLLBACK");
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      context.client = null;
      client.off("error", disconnected);
      client.release(discard);
    }
  }

  return { store, sessionTransaction };
}
