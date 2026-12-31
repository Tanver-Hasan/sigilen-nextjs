import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vite-plus/test";
import { createSqliteSessionStore } from "./sqlite.js";
import { sessionFixture } from "./testing.js";

vi.mock("server-only", () => ({}));

it("SV-16 isolates SQLite sessions and rolls back a failed rotation before a queued read", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const issuer = "https://issuer.example.test";
    const one = createSqliteSessionStore(db, { issuer, clientId: "one" });
    const two = createSqliteSessionStore(db, { issuer, clientId: "two" });
    const session = sessionFixture({ issuer, sub: "test" });
    const expires = session.createdAt + 600;
    await one.store.set(session.id, session, expires);
    expect(await two.store.get(session.id)).toBeNull();
    await two.store.set(session.id, session, expires);
    const rotation = one.sessionTransaction(async () => {
      await one.store.delete(session.id);
      expect(await one.store.get(session.id)).toBeNull();
      throw Error("rollback");
    });
    const read = one.store.get(session.id);
    await expect(rotation).rejects.toThrow("rollback");
    expect(await read).toEqual(session);
    await one.store.deleteBy?.({ sub: "test" });
    expect(await one.store.get(session.id)).toBeNull();
    expect(await two.store.get(session.id)).toEqual(session);
    await two.store.set(session.id, session, session.createdAt - 1);
    expect(await two.store.get(session.id)).toBeNull();
  } finally {
    db.close();
  }
});
