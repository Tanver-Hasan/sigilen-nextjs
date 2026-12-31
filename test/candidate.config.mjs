import { resolve } from "node:path";
import { defineConfig } from "vite-plus";

const candidate = process.env.SIGILEN_SERVER_CANDIDATE;
if (!candidate) throw Error("Set SIGILEN_SERVER_CANDIDATE to the built server SDK checkout");
export default defineConfig({
  resolve: { alias: { "@sigilen/server": resolve(candidate, "dist/index.js") } },
});
