import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { startIssuer } from "./issuer.mjs";

const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const production = process.argv.includes("--production");
const port = production ? "3217" : (process.env.PORT ?? "3000");
const demo = await startIssuer(`http://127.0.0.1:${port}`);
const app = spawn(process.execPath, [next, production ? "start" : "dev", "--hostname", "127.0.0.1", "--port", port], {
  cwd: new URL("../example/", import.meta.url),
  stdio: "inherit",
  env: {
    ...process.env,
    SIGILEN_DEMO: "1",
    SIGILEN_ACCOUNT_SCOPES: "account:profile:read account:sessions:read",
    SIGILEN_BASE_URL: demo.baseUrl,
    SIGILEN_ISSUER: demo.issuer,
    SIGILEN_CLIENT_ID: demo.clientId,
    SIGILEN_CLIENT_SECRET: demo.clientSecret,
    SIGILEN_SESSION_SECRET: demo.secret,
  },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.kill(signal));
app.once("exit", (code) => {
  demo.close();
  process.exitCode = code ?? 1;
});
