// A file's fingerprint: its size, its mtime in nanoseconds and its SHA-256,
// the one way the splat tools tell whether a file changed. The hash decides;
// size and mtime only decide whether the file must be read again. Shared by
// build-3dgs-tiles.sh (source stamps, through source-stamps.mjs),
// splat-mosaic.mjs (each clean scan) and build-lod.sh (each tile, through
// lod-stamp.mjs).
import { closeSync, openSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';

// Hashing reads the file once, in chunks of this size
// (specs/build-3dgs-tiles.md, *Which scans need cleaning*).
const HASH_CHUNK = 4 << 20;

// A file's SHA-256, in hex, streamed.
export function sha256(path) {
  const h = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(HASH_CHUNK);
    for (let got; (got = readSync(fd, buf, 0, HASH_CHUNK, null)) > 0;) h.update(buf.subarray(0, got));
  } finally {
    closeSync(fd);
  }
  return h.digest('hex');
}

// The file as it is now: { bytes, mtime_ns, sha256 }. `known`, a fingerprint
// recorded earlier (or undefined), lends its hash, unread, when its size and
// mtime are the file's, unless `rehash`. mtime_ns is a decimal string: it
// exceeds a double's exact range.
export function fingerprint(path, known, { rehash = false } = {}) {
  const st = statSync(path, { bigint: true });
  const bytes = Number(st.size), mtime_ns = String(st.mtimeNs);
  const reuse = !rehash && known && known.bytes === bytes && known.mtime_ns === mtime_ns && typeof known.sha256 === 'string';
  return { bytes, mtime_ns, sha256: reuse ? known.sha256 : sha256(path) };
}

// Writes `text` to `path` through a hidden temporary file beside it, renamed
// into place, so a reader sees the old file or the new one, never half.
export function writeAtomic(path, text) {
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
