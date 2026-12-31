import { fileURLToPath } from "node:url";

export default {
  turbopack: { root: fileURLToPath(new URL("../../", import.meta.url)) },
  logging: { incomingRequests: false },
  devIndicators: false,
};
