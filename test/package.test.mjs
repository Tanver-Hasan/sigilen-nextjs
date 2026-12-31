import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

test("packed SDK contains public entry points and the PostgreSQL schema, not the demo", () => {
  const { name, version, exports } = JSON.parse(readFileSync("package.json", "utf8"));
  execFileSync("pnpm", ["pack"]);
  const archive = `${name.slice(1).replace("/", "-")}-${version}.tgz`;
  const contents = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split("\n");
  for (const path of contents) {
    assert.match(
      path,
      /^package\/(?:LICENSE|README\.md|package\.json|postgres\.sql|dist\/(?:server|session|account|client|postgres)\.(?:js|d\.ts))$/,
    );
  }
  for (const entry of Object.values(exports)) {
    for (const path of Object.values(entry)) assert.ok(contents.includes(path.replace("./", "package/")), path);
  }
  for (const dependency of ["session", "account"]) {
    for (const extension of ["js", "d.ts"]) assert.ok(contents.includes(`package/dist/${dependency}.${extension}`));
  }
  const read = (path) => execFileSync("tar", ["-xOzf", archive, `package/${path}`], { encoding: "utf8" });
  assert.equal(JSON.parse(read("package.json")).license, "MIT");
  assert.equal(read("LICENSE"), readFileSync("LICENSE", "utf8"));
  assert.equal(read("postgres.sql"), readFileSync("postgres.sql", "utf8"));
  assert.match(read("dist/postgres.js"), /^import "server-only";/);
  assert.doesNotMatch(read("dist/postgres.d.ts"), /from ["']pg["']/);
  assert.match(read("dist/server.js"), /^import "server-only";/);
  const client = read("dist/client.js");
  assert.match(client, /^"use client";/);
  assert.doesNotMatch(client, /@sigilen\/(server|auth)|process\.env/);
});
