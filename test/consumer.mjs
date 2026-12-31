import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("an isolated npm consumer builds the verified archive with Next.js", (t) => {
  const { version, devDependencies } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.ok(process.env.SDK_RELEASE_DIR, "Run test:package with SDK_RELEASE_DIR first");
  const archive = join(process.env.SDK_RELEASE_DIR, `sigilen-nextjs-${version}.tgz`);
  const cwd = mkdtempSync(join(tmpdir(), "sigilen-next-consumer-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  const peers = ["next", "react", "react-dom"].map((name) => `${name}@${devDependencies[name]}`);
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", archive, ...peers], { cwd, stdio: "inherit" });
  const lock = JSON.parse(readFileSync(join(cwd, "package-lock.json"), "utf8"));
  const installed = lock.packages["node_modules/@sigilen/nextjs"];
  assert.equal(installed.version, version);
  assert.equal(installed.integrity, "sha512-" + createHash("sha512").update(readFileSync(archive)).digest("base64"));
  mkdirSync(join(cwd, "app", "api", "auth", "[action]"), { recursive: true });
  writeFileSync(join(cwd, "app/layout.jsx"), "export default function Layout({children}) { return <html><body>{children}</body></html>; }");
  writeFileSync(
    join(cwd, "app/page.jsx"),
    `import { SigilenProvider } from "@sigilen/nextjs/client";
     import { SignInButton } from "@sigilen/nextjs/components";
     export default function Page() { return <SigilenProvider session={null}><SignInButton /></SigilenProvider>; }`,
  );
  writeFileSync(
    join(cwd, "app/api/auth/[action]/route.js"),
    `import { createSigilen } from "@sigilen/nextjs/server";
     export const { GET, POST } = createSigilen().handlers;`,
  );
  execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build", "--webpack"], { cwd, stdio: "inherit" });
});
