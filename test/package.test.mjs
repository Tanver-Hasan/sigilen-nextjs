import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

test("packed SDK contains the runtime and types for both public entry points, not the demo", () => {
  const { name, version, exports } = JSON.parse(readFileSync("package.json", "utf8"));
  execFileSync("pnpm", ["pack"]);
  const archive = `${name.slice(1).replace("/", "-")}-${version}.tgz`;
  const contents = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split("\n");
  for (const path of contents) {
    assert.match(path, /^package\/(?:README\.md|package\.json|dist\/(?:server|session|account|client)\.(?:js|d\.ts))$/);
  }
  for (const entry of Object.values(exports)) {
    for (const path of Object.values(entry)) assert.ok(contents.includes(path.replace("./", "package/")), path);
  }
  for (const dependency of ["session", "account"]) {
    for (const extension of ["js", "d.ts"]) assert.ok(contents.includes(`package/dist/${dependency}.${extension}`));
  }
  const read = (name) => execFileSync("tar", ["-xOzf", archive, `package/dist/${name}.js`], { encoding: "utf8" });
  assert.match(read("server"), /^import "server-only";/);
  assert.match(read("client"), /^"use client";/);
  assert.doesNotMatch(read("client"), /@sigilen\/(server|auth)|process\.env/);
});
