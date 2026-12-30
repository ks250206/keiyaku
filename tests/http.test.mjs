import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { Validator } from "@seriousme/openapi-schema-validator";

test("bodyless responses, declared headers and credentials in both clients", async t => {
  const dir = await mkdtemp(join(tmpdir(), "keiyaku-http-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  execFileSync(process.execPath, ["scripts/generate.mjs", "examples/booking/src/http_spec.shiki", dir]);
  const doc = JSON.parse(await readFile(join(dir, "openapi.json")));
  const result = await new Validator().validate(doc);
  assert.ok(result.valid, JSON.stringify(result.errors));
  assert.equal(doc.paths["/items"].delete.responses["204"].content, undefined);
  assert.equal(doc.components.securitySchemes.clearAuth.scheme, "bearer");
  const sdk = await import(pathToFileURL(join(dir, "client.ts")));
  for (const status of [204, 205, 304]) {
    t.mock.method(globalThis, "fetch", async (url, { headers }) => {
      if (status === 304) assert.equal(headers["X-Key"], "demo");
      else assert.deepEqual(headers, { "X-Request": "a", Authorization: "Bearer demo" });
      return new Response(null, { status, headers: { etag: "v1" } });
    });
    const res = status === 304 ? await sdk.readCache("https://example.com", { credential: "demo" })
      : await sdk.clear("https://example.com", { credential: "demo", X_Request: "a" });
    assert.deepEqual(res, { ok: status < 300, status, ...(status === 204 ? { headers: { ETag: "v1" } } : {}) });
    t.mock.restoreAll();
  }
  await writeFile(join(dir, "shiki.toml"), '[package]\nname = "demo"\nversion = "0.1.0"\nedition = "2026"\n');
  await writeFile(join(dir, "src/main.shiki"), `
import client
import std.http

async fn send(req: http.Request) -> Result[http.Response, String] effects { Async } {
  if req.method == "GET" {
    assert req.header("X-Key") == Some("demo")
    return Ok(http.empty(304))
  }
  assert req.header("authorization") == Some("Bearer demo")
  if req.header("x-request") == Some("reset") { return Ok(http.empty(205)) }
  Ok(http.empty(204).with_header("etag", "v1"))
}

async fn main() -> Result[Unit, String] effects { Async } {
  let args = client.ClearHeaders { X_Request: "a", credential: "demo" }
  let client.ClearOk204(headers) = await client.clear(send, args)? else { return Err("204") }
  assert headers[0].1 == Some("v1")
  let client.ClearOk205 = await client.clear(send, client.ClearHeaders { X_Request: "reset", ..args })? else { return Err("205") }
  let _ = await client.readCache(send, client.ReadCacheHeaders { credential: "demo" })?
  Ok(())
}
`);
  execFileSync("shiki", ["run", dir], { stdio: "inherit" });
});
