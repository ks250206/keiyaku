#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

for pkg in . examples/booking; do
  shiki fmt --check "$pkg"
  shiki check "$pkg" --locked
  shiki lint "$pkg"
done
shiki test
shiki test examples/booking
node_modules/.bin/tsc --noEmit

generated=$(mktemp -d)
trap 'rm -rf "$generated"' EXIT
node scripts/generate.mjs examples/booking/src/spec.shiki "$generated" --routes --commands
for file in openapi.json client.ts src/client.shiki src/routes.shiki src/commands.shiki; do
  diff -u "examples/booking/$file" "$generated/$file"
done
npm test
