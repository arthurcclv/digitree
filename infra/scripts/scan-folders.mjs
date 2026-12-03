// Which scans there are, as the splat tools all read them: the folders of
// original/ and the clean files of clean/. A name starting with '.' is never
// a scan (a .DS_Store, or a temporary file of process-splat.sh's). Shared by
// splat-mosaic.mjs and build-3dgs-tiles.sh (through source-stamps.mjs).
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Byte order of the UTF-8 names, the order every listing is in.
export const byteOrder = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };

// The scans of original/: its folders, in byte order; none if it is missing.
export function originalScans(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => !f.startsWith('.') && isDir(join(dir, f))).sort(byteOrder);
}

// The scans of clean/: each <scan>.ply, by name, in byte order; none if it is missing.
export function cleanScans(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.ply') && !f.startsWith('.')).map((f) => f.slice(0, -4)).sort(byteOrder);
}
