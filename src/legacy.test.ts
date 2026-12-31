import { expect, it, vi } from "vite-plus/test";
import { createSigilen, type SigilenOptions } from "./server.js";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@sigilen/server", async (load) => {
  const core = await load<typeof import("@sigilen/server")>();
  return {
    ...core,
    createSigilenServer(options: Parameters<typeof core.createSigilenServer>[0]) {
      const server = core.createSigilenServer(options);
      // Model the original server API even when the candidate is installed.
      Reflect.deleteProperty(server, "grants");
      return server;
    },
  };
});

it("SV-18 rejects advanced options when the server lacks the grants API", async () => {
  const options: SigilenOptions = {
    baseUrl: "https://app.example.test",
    issuer: "https://issuer.example.test",
    clientId: "fixture",
    clientAuth: { method: "client_secret_basic", clientSecret: crypto.randomUUID() },
    session: { secret: crypto.randomUUID() },
    fetch: vi.fn(() => Promise.reject(new Error("Unexpected network request"))),
  };
  const sdk = createSigilen(options);
  expect(() => createSigilen({ ...options, responseMode: "query.jwt" })).toThrow("server SDK");
  expect(() => sdk.grants()).toThrow("server SDK");
  await expect(sdk.authorize(new Request(options.baseUrl), { authorizationDetails: [{ type: "orders" }] })).rejects.toThrow("server SDK");
  expect(options.fetch).not.toHaveBeenCalled();
});
