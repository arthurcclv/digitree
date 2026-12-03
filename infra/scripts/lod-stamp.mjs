// build-lod.sh's tree stamps (specs/build-lod.md, *Stamps*):
// lod/<tile>-lod.stamp.json records the tile a tree was built from (its size,
// mtime and SHA-256) and the tool (Spark's tag and the method).
//
//   node lod-stamp.mjs check <ply> <stamp> <tag> <method>
//     exit 0 if the stamp matches the tile and this tool, else 1. The tile is
//     hashed only when its size or mtime differ from the stamp's, and a match
//     by content brings the stamp's mtime up to date.
//   node lod-stamp.mjs write <ply> <stamp> <tag> <method>
//     the tile's stamp, written via a temporary file.
import { readFileSync, statSync } from 'node:fs';
import { fingerprint, writeAtomic } from './file-fingerprint.mjs';

const [mode, ply, stampPath, tag, method] = process.argv.slice(2);
if (!['check', 'write'].includes(mode) || method === undefined) {
  console.error('usage: node lod-stamp.mjs check|write <ply> <stamp> <tag> <method>');
  process.exit(2);
}

const write = (f) => writeAtomic(stampPath, `${JSON.stringify({
  tile_bytes: f.bytes, tile_mtime_ns: f.mtime_ns, tile_sha256: f.sha256, spark_tag: tag, method,
})}\n`);

if (mode === 'write') {
  write(fingerprint(ply));
  process.exit(0);
}
let s;
try { s = JSON.parse(readFileSync(stampPath, 'utf8')); } catch { process.exit(1); }
if (s.spark_tag !== tag || s.method !== method || typeof s.tile_sha256 !== 'string') process.exit(1);
// Another size is another tile: no need to read it.
if (statSync(ply).size !== s.tile_bytes) process.exit(1);
const now = fingerprint(ply, { bytes: s.tile_bytes, mtime_ns: s.tile_mtime_ns, sha256: s.tile_sha256 });
if (now.sha256 !== s.tile_sha256) process.exit(1);
if (now.bytes !== s.tile_bytes || now.mtime_ns !== s.tile_mtime_ns) write(now);
