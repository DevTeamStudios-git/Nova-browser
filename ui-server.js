const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

// Serve only public UI assets, never application code, profiles or credentials.
async function startUIServer(root, port = 47531) {
  // The UI shows the packaged version; substitute it from package.json when
  // serving index.html so package.json stays the single source of truth.
  let appVersion = '';
  try { appVersion = String(JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version || ''); } catch {}
  const assets = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
    ['/index.html', ['index.html', 'text/html; charset=utf-8']],
    ['/i18n.js', ['i18n.js', 'text/javascript; charset=utf-8']],
    ['/nova-cloud.js', ['nova-cloud.js', 'text/javascript; charset=utf-8']],
    ['/live.js', ['live.js', 'text/javascript; charset=utf-8']],
    ['/agent.js', ['agent.js', 'text/javascript; charset=utf-8']],
    ['/mcp-ui.js', ['mcp-ui.js', 'text/javascript; charset=utf-8']],
    ['/vendor/supabase.js', ['node_modules/@supabase/supabase-js/dist/umd/supabase.js', 'text/javascript; charset=utf-8']],
    // OAuth lands here; main.js reads the code from the auth window first.
    ['/auth/callback', ['storage-migration.html', 'text/html; charset=utf-8']],
    ['/auth/confirmed', ['auth-confirmed.html', 'text/html; charset=utf-8']],
    // Document viewer/editor (file:// PDFs and text files open here)
    ['/doc-viewer.html', ['doc-viewer.html', 'text/html; charset=utf-8']],
  ]);
  // pdf.js (Mozilla's PDF engine) — only its build, viewer, fonts and cmaps
  const PDFJS_ROOT = path.join(root, 'node_modules', 'pdfjs-dist');
  const PDFJS_DIRS = ['legacy/build/', 'legacy/web/', 'cmaps/', 'standard_fonts/'];
  const TYPES = { '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
                  '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png' };
  function pdfjsAsset(pathname) {
    if (!pathname.startsWith('/vendor/pdfjs/')) return null;
    const rel = decodeURIComponent(pathname.slice('/vendor/pdfjs/'.length));
    if (!PDFJS_DIRS.some(d => rel.startsWith(d)) || rel.includes('..') || rel.includes('\\')) return null;
    const type = TYPES[path.extname(rel).toLowerCase()];
    if (!type) return null;
    const file = path.join(PDFJS_ROOT, rel);
    if (!file.startsWith(PDFJS_ROOT + path.sep)) return null;
    return [path.relative(root, file), type];
  }
  const server = http.createServer(async (request, response) => {
    const boundPort = server.address().port;
    if (![`localhost:${boundPort}`, `127.0.0.1:${boundPort}`].includes(request.headers.host)) {
      response.writeHead(403).end(); return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return; }
    const pathname = new URL(request.url, 'http://localhost').pathname;
    let asset = assets.get(pathname);
    try { asset ||= pdfjsAsset(pathname); } catch { asset = null; }
    if (!asset) { response.writeHead(404).end(); return; }
    try {
      let data = await fs.readFile(path.join(root, asset[0]));
      if (asset[0] === 'index.html' && appVersion) {
        data = Buffer.from(data.toString('utf8').split('__NOVA_VERSION__').join(appVersion), 'utf8');
      }
      response.writeHead(200, {
        'Content-Type': asset[1], 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      });
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch (err) {
      if (err && err.code === 'ENOENT') { response.writeHead(404).end(); return; }
      response.writeHead(500).end('Unable to load Nova interface.');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  server.unref();
  return {
    origin: `http://localhost:${server.address().port}`,
    close() { server.close(); server.closeAllConnections(); },
  };
}

module.exports = { startUIServer };
