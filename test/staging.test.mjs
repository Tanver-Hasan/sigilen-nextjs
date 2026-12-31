import { tenantConfig } from "./tenant-config.mjs";

// Unlike the local tenant smoke test, the release check must exercise both granted APIs.
try {
  tenantConfig(process.env, { staging: true, deployment: process.argv.includes("--deployment") });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
if (!process.exitCode && process.argv.includes("--check-config")) {
  console.log("Staging test settings validated. No tenant requests were made.");
} else if (!process.exitCode) {
  await import("./tenant.test.mjs");
}
