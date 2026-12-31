import { Pool } from "pg";

// Only the disposable loopback service; never use an application connection URL.
export function testPool() {
  const port = Number(process.env.SIGILEN_TEST_POSTGRES_PORT);
  const password = process.env.SIGILEN_TEST_POSTGRES_PASSWORD;
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !password) throw new Error("Missing disposable PostgreSQL test settings");
  return new Pool({
    host: "127.0.0.1",
    port,
    user: "sigilen_test",
    database: "sigilen_test",
    password,
    connectionTimeoutMillis: 3000,
    statement_timeout: 10000,
    idle_in_transaction_session_timeout: 15000,
  });
}
