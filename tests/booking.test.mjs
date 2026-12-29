import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Validator } from "@seriousme/openapi-schema-validator";
import Ajv2020 from "ajv/dist/2020.js";
import { listBookings, createBooking } from "../examples/booking/client.ts";
import doc from "../examples/booking/openapi.json" with { type: "json" };

const { get, post } = doc.paths["/rooms/{room}/bookings"];
const ajv = new Ajv2020();
const body = { title: "研修", kind: "training", tags: ["A", "B"], note: null };

function validate(content, payload) {
  const ref = content["application/json"].schema.$ref;
  const model = ref.split("/").at(-1);
  return ajv.validate(doc.components.schemas[model], payload);
}

test("OpenAPI 3.1 and kensa constraints", async () => {
  const result = await new Validator().validate(doc);
  assert.ok(result.valid, JSON.stringify(result.errors));
  assert.equal(doc.openapi, "3.1.0");
  assert.equal(get.operationId, "listBookings");
  assert.equal(post.operationId, "createBooking");
  assert.equal(post.requestBody.required, true);
  assert.deepEqual(get.parameters.map(p => [p.in, p.name, p.required]),
    [["path", "room", true], ["query", "limit", false]]);
  assert.deepEqual(get.parameters[1].schema, { type: "integer", minimum: 1, maximum: 50 });
  const { content } = post.requestBody;
  assert.ok(validate(content, body));
  assert.ok(validate(content, { ...body, notify: false, note: "受付" }));
  const { note, ...missing } = body;
  for (const invalid of [missing, { ...body, notify: null }, { ...body, title: "" },
    { ...body, kind: "other" }, { ...body, tags: [1] }, { ...body, extra: 1 }]) {
    assert.equal(validate(content, invalid), false);
  }
});

async function startSample(t) {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const addr = "127.0.0.1:" + probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const dir = await mkdtemp(join(tmpdir(), "keiyaku-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const policy = join(dir, "policy.json");
  await writeFile(policy, JSON.stringify({ listen: [addr] }));
  const child = spawn("shiki", ["run", "examples/booking", "--locked", "--policy", policy, "--", addr],
    { stdio: ["ignore", "pipe", "inherit"], timeout: 120_000 });
  t.after(() => child.kill());
  const closed = once(child, "close");
  let log = "";
  await Promise.race([
    new Promise(resolve => child.stdout.on("data", chunk => {
      log += chunk;
      if (log.includes("ready")) resolve();
    })),
    closed.then(([code, signal]) => { throw new Error("Sample exited before ready: " + (signal || code) + " " + log); }),
  ]);
  assert.match(log, /Shiki SDK OK/);
  return { base: "http://" + addr, closed };
}

test("both SDKs and the michi sample agree with declared responses", async t => {
  const { base, closed } = await startSample(t);
  const room = "桜 A";
  function check(operation, response, status) {
    assert.equal(response.status, status);
    assert.equal(response.ok, status < 300);
    const value = response.ok ? response.data : response.error;
    assert.ok(validate(operation.responses[status].content, value), ajv.errorsText());
    return value;
  }
  const rows = check(get, await listBookings(base, { room, limit: 1 }), 200);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].room, room);
  assert.deepEqual(check(get, await listBookings(base, { room, limit: 0 }), 422),
    { path: "/limit", code: "minimum" });
  assert.deepEqual(check(post, await createBooking(base, { room }, body), 201), { id: 3, room, ...body });
  assert.deepEqual(check(post, await createBooking(base, { room }, { ...body, title: "" }), 422),
    { path: "/title", code: "min_length" });
  assert.deepEqual(await closed, [0, null]);
});
