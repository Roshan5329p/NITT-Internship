import http from 'http';
import fs from 'fs';
import path from 'path';

const PUBLIC_ROOT = path.resolve(process.cwd(), 'public');
const PORT = Number(process.env.E2E_PORT || 4173);

const vercelCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8'));
const cspHeader = (vercelCfg.headers || [])
  .flatMap((rule) => rule.headers || [])
  .find((h) => String(h.key || '').toLowerCase() === 'content-security-policy')?.value || '';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm'
};

const server = http.createServer((req, res) => {
  const pathname = (req.url || '/').split('?')[0];
  if (pathname === '/api/papers') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ papers: [] }));
    return;
  }
  const rel = pathname === '/' ? 'process_windows_dashboard.html' : pathname;
  const resolved = path.resolve(PUBLIC_ROOT, rel.replace(/^\/+/, ''));
  if (resolved !== PUBLIC_ROOT && !resolved.startsWith(PUBLIC_ROOT + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
  if (ext === '.html' && cspHeader) {
    headers['Content-Security-Policy'] = cspHeader;
  }
  res.writeHead(200, headers);
  fs.createReadStream(resolved).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`E2E static server listening on http://127.0.0.1:${PORT}`);
});
