import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile, copyFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { clients } from "../scripts/sdk.mjs";
import spec from "../examples/booking/openapi.json" with { type: "json" };

async function project(t) {
  const dir = await mkdtemp(join(tmpdir(), "typed-routes-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "src"));
  await writeFile(join(dir, "shiki.toml"), '[package]\nname = "demo"\nversion = "0.1.0"\nedition = "2026"\n');
  return dir;
}

test("registration checks the operation input and response types", async t => {
  const dir = await project(t);
  for (const file of ["client.shiki", "routes.shiki"]) {
    await copyFile("examples/booking/src/" + file, join(dir, "src", file));
  }
  const src = `
import routes
import client

struct Sample {}
impl routes.Handlers for Sample {
  fn listBookings(self: Self, input: routes.ListBookingsInput) -> client.ListBookingsResult {
    client.ListBookingsOk200([])
  }
  fn createBooking(self: Self, input: routes.CreateBookingInput) -> client.CreateBookingResult {
    client.CreateBookingError422(client.Problem { path: "/title", code: "invalid" })
  }
}
fn main() {
  let table = routes.routes(Sample {})
  assert table.len() == 2 && table[1].0 == "POST" && table[1].1 == "/rooms/{room}/bookings"
}
`;
  async function run(source, command) {
    await writeFile(join(dir, "src/main.shiki"), source);
    return spawnSync("shiki", [command, dir], { encoding: "utf8" });
  }
  const good = await run(src, "run");
  assert.equal(good.status, 0, good.stderr);
  const bad = await run(src.replace("routes.CreateBookingInput", "routes.ListBookingsInput"), "check");
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr + bad.stdout, /createBooking|CreateBookingInput/);
});

test("local and loopback transports preserve encoded paths, repeated values and failures", async t => {
  const doc = structuredClone(spec);
  doc.paths["/rooms/{room}/bookings"].get.parameters.push({
    in: "query", name: "tag", required: false, schema: { type: "array", items: { type: "string" } }
  });
  const generated = clients(doc);
  assert.deepEqual(generated, clients(doc));
  const dir = await project(t);
  await writeFile(join(dir, "client.ts"), generated.typescript);
  const { listBookings } = await import(pathToFileURL(join(dir, "client.ts")));
  const calls = [];
  function reply(url) {
    calls.push([decodeURIComponent(url.pathname), url.searchParams.getAll("tag")]);
    return url.searchParams.get("limit") === "0"
      ? [422, { path: "/limit", code: "minimum" }] : [200, []];
  }
  const server = createServer((req, res) => {
    const [status, value] = reply(new URL(req.url, "http://localhost"));
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const local = async url => {
    const [status, value] = reply(url);
    return Response.json(value, { status });
  };
  const base = "http://127.0.0.1:" + server.address().port;
  for (const limit of [1, 0]) {
    const params = { room: "桜 A", tag: ["赤 +", "A&B", "赤 +"], limit };
    const r = await listBookings(base, params, local);
    assert.deepEqual(r, await listBookings(base, params));
    assert.equal(r.status, limit ? 200 : 422);
    assert.deepEqual(calls.splice(0), Array(2).fill(["/rooms/桜 A/bookings", params.tag]));
  }
  await writeFile(join(dir, "src/client.shiki"), generated.shiki);
  await writeFile(join(dir, "src/main.shiki"), `
import client
import std.http
async fn send(req: http.Request) -> Result[http.Response, String] effects { Async } {
  let tags = req.query()?
  assert tags == [("tag", "赤 +"), ("tag", "A&B"), ("tag", "赤 +")]
  http.json(200, "[]")
}
async fn main() -> Result[Unit, String] effects { Async } {
  let _ = await client.listBookings(send, client.ListBookingsParams { room: "桜 A", limit: None, tag: Some(["赤 +", "A&B", "赤 +"]) })?
  Ok(())
}
`);
  const run = spawnSync("shiki", ["run", dir], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
