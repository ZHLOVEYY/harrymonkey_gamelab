// Release build: vite build (no debug tools), brotli + gzip copies of every file (servers send
// the .br / .gz as is), size report against budget.json, and a check that no debug code shipped.
//   node tools/release/build_release.mjs [--no-build]     exit 1 = over budget or debug code found
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(import.meta.dirname, "../..");
const DIST = path.join(ROOT, "dist");
const budget = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "budget.json"), "utf8"));
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);

if (!process.argv.includes("--no-build"))
  execSync("node tools/licenses/third_party.mjs && npx vite build", {
    cwd: ROOT,
    stdio: ["ignore", "ignore", "inherit"],
  });

const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (!/\.(br|gz)$/.test(e.name)) files.push(p);
  }
};
walk(DIST);

const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
const initialRefs = new Set([...html.matchAll(/(?:src|href)="\.?\/?([^"]+)"/g)].map((m) => path.join(DIST, m[1])));
initialRefs.add(path.join(DIST, "index.html"));

let initial = 0;
let total = 0;
let lazy = 0;
const rows = [];
const leaks = [];
for (const f of files) {
  const raw = fs.readFileSync(f);
  const br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
  const gz = zlib.gzipSync(raw, { level: 9 });
  fs.writeFileSync(`${f}.br`, br);
  fs.writeFileSync(`${f}.gz`, gz);
  const name = path.relative(DIST, f);
  const isLazy = budget.lazy.some((g) => globRe(g).test(path.basename(f)));
  if (isLazy) lazy += br.length;
  else total += br.length;
  if (initialRefs.has(f)) initial += br.length;
  rows.push({
    name,
    raw: raw.length,
    gz: gz.length,
    br: br.length,
    tag: initialRefs.has(f) ? "initial" : isLazy ? "lazy" : "",
  });
  if (/\.(js|html)$/.test(f)) {
    const text = raw.toString();
    for (const s of budget.forbidden) if (text.includes(s)) leaks.push(`${name} contains "${s}"`);
  }
}

const kb = (n) => (n / 1024).toFixed(1).padStart(8);
console.log(`${"file".padEnd(48)}      raw       gz       br`);
for (const r of rows.sort((a, b) => b.br - a.br))
  console.log(`${r.name.padEnd(48)} ${kb(r.raw)} ${kb(r.gz)} ${kb(r.br)}  ${r.tag}`);
console.log(`\ninitial ${kb(initial)} KB br (budget ${budget.initial_br_kb})`);
console.log(`total   ${kb(total)} KB br (budget ${budget.total_br_kb}), lazy extra ${kb(lazy)} KB br`);
const problems = [
  ...(initial / 1024 > budget.initial_br_kb ? ["initial over budget"] : []),
  ...(total / 1024 > budget.total_br_kb ? ["total over budget"] : []),
  ...leaks.map((l) => `debug code in release: ${l}`),
];
for (const p of problems) console.log(`FAIL ${p}`);
const failed = problems.length;
console.log(failed ? `RELEASE FAIL: ${failed}` : "RELEASE PASS");
process.exit(failed ? 1 : 0);
