import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("packed SDK is reproducible and contains only the documented runtime and metadata", (t) => {
  const { name, version, exports, dependencies } = JSON.parse(readFileSync("package.json", "utf8"));
  const dir = mkdtempSync(join(tmpdir(), "sigilen-pack-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const archive = join(dir, "first.tgz");
  function pack(path) {
    execFileSync("pnpm", ["pack", "--out", path]);
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  }
  const digest = pack(archive);
  assert.equal(pack(join(dir, "second.tgz")), digest, "Consecutive builds must produce the same tarball");
  t.diagnostic(`${name}@${version} sha256:${digest}`);
  const contents = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split("\n");
  assert.equal(new Set(contents).size, contents.length, "Duplicate archive entries");
  for (const path of contents) {
    assert.match(
      path,
      /^package\/(?:LICENSE|README\.md|SECURITY\.md|package\.json|postgres\.sql|dist\/(?:server|session|account|client|postgres|components|authorization|resources|testing|sqlite)\.(?:js|d\.ts))$/,
    );
  }
  for (const entry of Object.values(exports)) {
    for (const path of Object.values(entry)) assert.ok(contents.includes(path.replace("./", "package/")), path);
  }
  for (const dependency of ["session", "account", "authorization", "resources"]) {
    for (const extension of ["js", "d.ts"]) assert.ok(contents.includes(`package/dist/${dependency}.${extension}`));
  }
  const read = (path) => execFileSync("tar", ["-xOzf", archive, `package/${path}`], { encoding: "utf8" });
  const packed = JSON.parse(read("package.json"));
  assert.equal(packed.license, "MIT");
  assert.equal(packed.name, name);
  assert.equal(packed.version, version);
  const filename = `sigilen-nextjs-${version}.tgz`;
  assert.ok(read("README.md").includes(`https://github.com/Tanver-Hasan/sigilen-nextjs/releases/download/v${version}/${filename}`));
  assert.deepEqual(packed.exports, exports);
  assert.deepEqual(packed.dependencies, dependencies);
  assert.deepEqual(Object.keys(dependencies).sort(), ["@sigilen/auth", "@sigilen/server", "server-only"]);
  assert.match(dependencies["server-only"], /^\d+\.\d+\.\d+$/);
  for (const [entry, repo] of [
    ["auth", "sigilen-js"],
    ["server", "sigilen-server-nodejs"],
  ]) {
    const url = dependencies[`@sigilen/${entry}`];
    const tag = new URL(url).pathname.split("/").at(-2);
    assert.match(tag, /^v\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
    assert.equal(url, `https://github.com/Tanver-Hasan/${repo}/releases/download/${tag}/sigilen-${entry}-${tag.slice(1)}.tgz`);
  }
  for (const script of ["preinstall", "install", "postinstall", "prepare"]) {
    assert.ok(!Object.hasOwn(packed.scripts ?? {}, script), `Unexpected consumer hook: ${script}`);
  }
  assert.ok(contents.includes("package/SECURITY.md"), "Missing security policy");
  assert.equal(read("SECURITY.md"), readFileSync("SECURITY.md", "utf8"));
  assert.equal(read("LICENSE"), readFileSync("LICENSE", "utf8"));
  assert.equal(read("postgres.sql"), readFileSync("postgres.sql", "utf8"));
  assert.match(read("dist/postgres.js"), /^import "server-only";/);
  assert.doesNotMatch(read("dist/postgres.d.ts"), /from ["']pg["']/);
  assert.match(read("dist/server.js"), /^import "server-only";/);
  for (const name of ["client", "components"]) {
    const client = read(`dist/${name}.js`);
    assert.match(client, /^"use client";/);
    assert.doesNotMatch(client, /@sigilen\/(server|auth)|process\.env/);
  }
  if (process.env.SDK_RELEASE_DIR) copyFileSync(archive, join(process.env.SDK_RELEASE_DIR, filename));
});
