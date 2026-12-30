import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { clients, commands } from "../scripts/sdk.mjs";

const text = { type: "string" };
const json = name => ({ "application/json": { schema: { $ref: "#/components/schemas/" + name } } });
const query = (name, schema, required = false) => ({ in: "query", name, required, schema });

const note = { type: "object", required: ["body"], properties: { body: { anyOf: [text, { type: "null" }] }, pin: { type: "boolean" } } };

const doc = {
  components: {
    schemas: {
      Note: note,
      Notes: { type: "array", items: note },
      Maybe: { anyOf: [note, { type: "null" }] },
      Label: text,
    },
    securitySchemes: { key: { type: "http", scheme: "bearer" } },
  },
  paths: {
    "/notes/{id}/{part}": {
      get: {
        operationId: "findNotes",
        parameters: [
          { in: "path", name: "id", required: true, schema: { type: "integer" } },
          { in: "path", name: "part", required: true, schema: text },
          query("tag", { type: "array", items: text }), query("flags", { type: "array", items: { type: "boolean" } }, true),
          query("limit", { type: "integer" }), query("word", text, true),
        ],
        responses: { 200: { content: json("Notes") }, 404: { content: json("Label") } },
      },
      put: {
        operationId: "saveNotes", security: [{ key: [] }],
        parameters: [
          { in: "path", name: "id", required: true, schema: { type: "integer" } },
          { in: "path", name: "part", required: true, schema: text },
          { in: "header", name: "If-Match", required: true, schema: text },
        ],
        requestBody: { content: json("Notes") },
        responses: { 200: { content: json("Label") }, 201: { content: json("Note") } },
      },
    },
    "/maybe": {
      post: { operationId: "sendMaybe", parameters: [], requestBody: { content: json("Maybe") }, responses: { 204: {} } },
    },
  },
};

test("commands send the same requests as the TypeScript client", async t => {
  const dir = await mkdtemp(join(tmpdir(), "keiyaku-commands-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "src"));
  const miyabi = (await readFile("examples/booking/shiki.toml", "utf8")).match(/^miyabi = .*$/m)[0];
  await writeFile(join(dir, "shiki.toml"), `[package]\nname = "app"\nversion = "0.1.0"\nedition = "2026"\n\n[dependencies]\n${miyabi}\n`);
  await writeFile(join(dir, "src/lib.shiki"), commands(doc));
  await writeFile(join(dir, "client.ts"), clients(doc).typescript);
  const shiki = (...args) => execFileSync("shiki", args, { cwd: dir, stdio: "pipe" });
  shiki("lock");
  shiki("build", "src/lib.shiki", "--target", "js", "-o", "commands.mjs");
  const sent = await import(pathToFileURL(join(dir, "commands.mjs")));
  const sdk = await import(pathToFileURL(join(dir, "client.ts")));

  const base = "https://example.com";
  const same = async (command, send, status) => {
    let expected;
    await send(async (url, { method, headers, body }) => {
      expected = { method, url: url.href, headers: headers ?? {}, body: body ?? "" };
      return status === 204 ? new Response(null, { status }) : Response.json("", { status });
    });
    // The browser applies the same rules to both URLs. "+" and "%20" are the same in a query.
    const url = new URL(command.url, base);
    const plain = value => [new URL(value).pathname, [...new URL(value).searchParams]];
    assert.deepEqual(plain(url), plain(expected.url));
    assert.equal(command.name, expected.method);
    assert.deepEqual(Object.fromEntries(command.headers), expected.headers);
    assert.deepEqual(command.body && JSON.parse(command.body), expected.body && JSON.parse(expected.body));
  };
  const some = value => ({ tag: "Some", value }), none = { tag: "None" };
  const path = { id: 3, part: "a/b {id}" };
  const words = ["赤 +", "A&B=", "赤 +"];
  await same(
    sent.findNotes({ ...path, id: 3n, tag: some(words), flags: [true, false], limit: some(5n), word: "#?" }),
    send => sdk.findNotes(base, { ...path, tag: words, flags: [true, false], limit: 5, word: "#?" }, send), 200);
  await same(
    sent.findNotes({ ...path, id: 3n, tag: none, flags: [], limit: none, word: "" }),
    send => sdk.findNotes(base, { ...path, flags: [], word: "" }, send), 200);
  await same(
    sent.saveNotes({ ...path, id: 3n }, { If_Match: "v1", credential: "demo" }, [{ body: none, pin: none }, { body: some("\"桜\""), pin: some(true) }]),
    send => sdk.saveNotes(base, path, [{ body: null }, { body: "\"桜\"", pin: true }], { If_Match: "v1", credential: "demo" }, send), 200);
  await same(sent.sendMaybe(none), send => sdk.sendMaybe(base, null, send), 204);
  await same(sent.sendMaybe(some({ body: none, pin: none })), send => sdk.sendMaybe(base, { body: null }, send), 204);

  // Two kinds of success have a reader for each status. An empty response has none.
  assert.deepEqual(Object.keys(sent).filter(name => name.startsWith("read")).sort(), ["readFindNotes", "readSaveNotes200", "readSaveNotes201"]);
  assert.deepEqual(sent.readFindNotes('[{"body":null}]').value, [{ body: none, pin: none }]);
  assert.equal(sent.readFindNotes('{"body":null}').tag, "Err");
});
