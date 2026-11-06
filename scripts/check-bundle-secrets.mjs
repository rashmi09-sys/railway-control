#!/usr/bin/env node
// Fails if anything that belongs on the server ends up in the browser bundle.
// Run after `next build`. Checks .next/static (everything shipped to browsers).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = ".next/static";
const forbidden = [
  "Project-Access-Token", // the auth header is built only in server/railway/transport.ts
  "backboard.railway.com", // the browser never talks to Railway directly
  "CONTROL_RAILWAY_TOKEN",
  "SESSION_SECRET",
  "OWNER_PASSPHRASE",
  "serviceInstanceDeployV2", // GraphQL documents are server-only
  "deploymentRemove",
];
// If a real token is in the environment (e.g. CI with secrets), check its value too.
const token = process.env.CONTROL_RAILWAY_TOKEN;
if (token && token !== "replace-me" && token.length >= 8) forbidden.push(token);

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else yield p;
  }
}

let scanned = 0;
const hits = [];
try {
  for (const f of files(root)) {
    scanned++;
    const text = readFileSync(f, "utf8");
    for (const s of forbidden) if (text.includes(s)) hits.push(`${f}: contains ${s === token ? "the Railway token" : JSON.stringify(s)}`);
  }
} catch (err) {
  console.error(`Cannot scan ${root}. Run \`npm run build\` first. (${err.message})`);
  process.exit(2);
}

if (hits.length) {
  console.error(`Server-only material found in the client bundle:\n  ${hits.join("\n  ")}`);
  process.exit(1);
}
console.info(`Client bundle clean: ${scanned} files scanned, ${forbidden.length} forbidden strings absent.`);
