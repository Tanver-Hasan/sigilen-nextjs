import { EventEmitter } from "node:events";
import { Pool } from "pg";
import { describe, expect, it, vi } from "vite-plus/test";
import { createPostgresSessionStore } from "./postgres.js";

vi.mock("server-only", () => ({}));

const namespace = { issuer: "https://tenant.example.test", clientId: "web" };

describe("PostgreSQL session transactions", () => {
  it("requires a complete namespace before checking out a client", async () => {
    const pool = new Pool();
    try {
      expect(() => createPostgresSessionStore(pool, { ...namespace, clientId: "" })).toThrow("clientId");
      expect(() => createPostgresSessionStore(pool, { ...namespace, issuer: "" })).toThrow("issuer");
      expect(pool.totalCount).toBe(0);
    } finally {
      await pool.end();
    }
  });

  it.each(["commit", "aborted", "rollback", "disconnect"])("SV-10 never retries a rotation after %s failure", async (fault) => {
    const release = vi.fn();
    const query = vi.fn(async (sql: string) => {
      if (sql === "COMMIT" && fault === "aborted") return { command: "ROLLBACK", rows: [] };
      if (sql.toLowerCase() === fault) throw new Error("database failure");
      return { command: sql, rows: [] };
    });
    const client = Object.assign(new EventEmitter(), { query, release });
    const pool = { query, connect: async () => client };
    const { sessionTransaction } = createPostgresSessionStore(pool, namespace);
    const rotate = vi.fn(async () => {
      if (fault === "rollback") throw new Error("rotation failed");
      if (fault === "disconnect") client.emit("error", new Error("connection closed"));
      return "result";
    });
    await expect(sessionTransaction(rotate)).rejects.toThrow();
    expect(rotate).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    if (fault === "rollback" || fault === "disconnect") expect(release).toHaveBeenCalledWith(true);
    expect(client.listenerCount("error")).toBe(0);
  });
});
