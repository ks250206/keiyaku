import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { clients, commands } from "./sdk.mjs";

const [source, out] = process.argv.slice(2);
if (!source || !out) throw new Error("Usage: node scripts/generate.mjs spec.shiki output-directory [--routes] [--commands]");
const raw = execFileSync("shiki", ["run", source], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const doc = JSON.parse(raw, (key, value) => {
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error("Integer outside the TypeScript safe range at " + key);
  }
  return value;
});
const sdk = clients(doc);
await mkdir(join(out, "src"), { recursive: true });
await writeFile(join(out, "openapi.json"), JSON.stringify(doc, null, 2) + "\n");
await writeFile(join(out, "client.ts"), sdk.typescript);
if (process.argv.includes("--routes")) {
  const routes = join(out, "src/routes.shiki");
  await writeFile(routes, sdk.routes);
  execFileSync("shiki", ["fmt", routes], { stdio: "inherit" });
}
if (process.argv.includes("--commands")) {
  const file = join(out, "src/commands.shiki");
  await writeFile(file, commands(doc));
  execFileSync("shiki", ["fmt", file], { stdio: "inherit" });
}
const path = join(out, "src/client.shiki");
await writeFile(path, sdk.shiki);
execFileSync("shiki", ["fmt", path], { stdio: "inherit" });
