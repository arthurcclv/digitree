// The viewer, on one local port: `node viewer/serve.mjs [port]`. See ../spec.md.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const root = join(import.meta.dirname, '..');
const modules = join(root, '../app/node_modules');
const port = Number(process.argv[2] ?? 8099);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/') return res.writeHead(302, { location: '/viewer/index.html' }).end();
  const [base, rest] = path.startsWith('/modules/') ? [modules, path.slice('/modules/'.length)] : [root, path];
  const file = normalize(join(base, rest));
  const size = file.startsWith(base + sep) && statSync(file, { throwIfNoEntry: false });
  if (!size || !size.isFile()) return res.writeHead(404).end();
  const headers = { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  const start = range ? Number(range[1]) : 0;
  const end = Math.min(range?.[2] ? Number(range[2]) : Infinity, size.size - 1);
  if (start > end) return res.writeHead(416, { 'content-range': `bytes */${size.size}` }).end();
  if (range) headers['content-range'] = `bytes ${start}-${end}/${size.size}`;
  res.writeHead(range ? 206 : 200, { ...headers, 'content-length': end - start + 1 });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file, { start, end }).pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`));
