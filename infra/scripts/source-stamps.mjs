// build-3dgs-tiles.sh's source stamps (specs/build-3dgs-tiles.md, *Which
// scans need cleaning*): which scans of original/ need cleaning, and each
// scan folder's listing, clean/<scan>.source.json. In node for nanosecond
// mtimes and hashing, which differ between GNU and BSD tools.
//
//   node source-stamps.mjs plan --original <dir> --clean <dir> --lists <dir>
//                               [--rebuild] [--rehash] [--dry-run]
//     Prints one "<label> <scan>" line per scan (new, changed, adopted,
//     current, or under --rebuild new and rebuild; then gone), in byte order. Leaves the listing of each scan to
//     clean in <lists>/<scan>.json, and of each adopted scan in
//     <lists>/<scan>.adopted.json, for the wrapper to stamp after it prints
//     the plan. Brings a current stamp's mtimes up to date (unless --dry-run).
//   node source-stamps.mjs snapshot --folder <dir> --scan <name>
//                                   --reference <json> --out <json>
//     The folder's listing now, reusing <reference>'s hashes for files whose
//     size and mtime it records, written to <out>.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fingerprint, writeAtomic } from './file-fingerprint.mjs';
import { byteOrder, cleanScans, originalScans } from './scan-folders.mjs';

// Every file under dir, at any depth, by its path inside it; a file or folder
// whose name starts with '.' is skipped.
function walk(dir, rel = '') {
  const out = [];
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

// The folder as it is: { scan, files: [{ path, sha256, bytes, mtime_ns }] },
// each file hashed only when `ref` has no entry of the same size and mtime.
function listing(dir, scan, ref, rehash) {
  const known = new Map((ref?.files ?? []).map((f) => [f.path, f]));
  const files = walk(dir).sort(byteOrder).map((p) => {
    const f = fingerprint(join(dir, p), known.get(p), { rehash });
    return { path: p, sha256: f.sha256, bytes: f.bytes, mtime_ns: f.mtime_ns };
  });
  return { scan, files };
}

const sameFiles = (a, b) => a.files.length === b.files.length
  && a.files.every((f, i) => f.path === b.files[i].path && f.sha256 === b.files[i].sha256);
const sameMtimes = (a, b) => a.files.every((f, i) => f.bytes === b.files[i].bytes && f.mtime_ns === b.files[i].mtime_ns);

function plan({ original, clean, lists, rebuild, rehash, 'dry-run': dry }) {
  const scans = originalScans(original);
  for (const scan of scans) {
    const stampPath = join(clean, `${scan}.source.json`);
    const hasClean = existsSync(join(clean, `${scan}.ply`));
    const pending = existsSync(join(clean, `${scan}.source.pending`));
    const stamp = readJson(stampPath);
    const now = listing(join(original, scan), scan, stamp, rehash);
    let label;
    if (!hasClean) label = 'new';
    else if (rebuild) label = 'rebuild';
    else if (pending) label = 'changed';
    else if (!stamp) label = 'adopted';
    else if (!sameFiles(now, stamp)) label = 'changed';
    else label = 'current';
    if (label !== 'adopted' && label !== 'current') writeFileSync(join(lists, `${scan}.json`), JSON.stringify(now));
    if (label === 'adopted') writeFileSync(join(lists, `${scan}.adopted.json`), `${JSON.stringify(now)}\n`);
    if (label === 'current' && !dry && !sameMtimes(now, stamp)) writeAtomic(stampPath, `${JSON.stringify(now)}\n`);
    console.log(`${label} ${scan}`);
  }
  for (const scan of cleanScans(clean).filter((n) => !scans.includes(n))) console.log(`gone ${scan}`);
}

function snapshot({ folder, scan, reference, out }) {
  writeFileSync(out, `${JSON.stringify(listing(folder, scan, readJson(reference), false))}\n`);
}

const [mode, ...rest] = process.argv.slice(2);
const options = {
  plan: { original: {}, clean: {}, lists: {}, rebuild: { type: 'boolean' }, rehash: { type: 'boolean' }, 'dry-run': { type: 'boolean' } },
  snapshot: { folder: {}, scan: {}, reference: {}, out: {} },
}[mode];
if (!options) { console.error(`usage: node source-stamps.mjs plan|snapshot …, not '${mode ?? ''}'`); process.exit(2); }
const { values } = parseArgs({
  args: rest,
  options: Object.fromEntries(Object.entries(options).map(([k, o]) => [k, { type: 'string', ...o }])),
  strict: true,
});
for (const [k, o] of Object.entries(options)) {
  if (o.type !== 'boolean' && values[k] === undefined) { console.error(`source-stamps.mjs ${mode}: --${k} is required`); process.exit(2); }
}
if (mode === 'plan') plan(values); else snapshot(values);
