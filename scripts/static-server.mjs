// Tiny static server for tests that behaves like Cloudflare Pages:
// clean URLs (/about → about.html), 404.html with status 404, and the path rules of _headers.
// Usage: node scripts/static-server.mjs <dir> <port>
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? 'dist');
const port = Number(process.argv[3] ?? 4322);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm', '.json': 'application/json', '.ttf': 'font/ttf', '.pfb': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
};

async function headerRules() {
  const rules = [];
  let text;
  try { text = await readFile(join(root, '_headers'), 'utf8'); } catch { return rules; }
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      const path = line.trim();
      const re = path.startsWith('/') ? new RegExp('^' + path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$') : /$^/;
      rules.push({ re, headers: {} });
      continue;
    }
    const at = line.indexOf(':');
    if (at > 0 && rules.length) rules.at(-1).headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return rules;
}

async function tryRead(path) {
  try { return await readFile(path); } catch { return null; }
}

createServer(async (req, res) => {
  const rules = await headerRules();
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  const safe = normalize(path).replace(/^([/\\])+/, '');
  const candidates = path.endsWith('/') ? [join(safe, 'index.html')] : [safe, `${safe}.html`];
  let status = 200;
  let file = null;
  let name = '';
  for (const c of candidates) {
    const full = join(root, c);
    if (!full.startsWith(root)) break;
    file = await tryRead(full);
    if (file) { name = full; break; }
  }
  if (!file) {
    status = 404;
    name = join(root, '404.html');
    file = (await tryRead(name)) ?? Buffer.from('Not found');
  }
  const headers = { 'content-type': TYPES[extname(name)] ?? 'application/octet-stream', 'cache-control': 'no-cache' };
  for (const rule of rules) if (rule.re.test(path)) Object.assign(headers, rule.headers);
  res.writeHead(status, headers);
  res.end(file);
}).listen(port, () => console.log(`static server: ${root} on http://localhost:${port}`));
