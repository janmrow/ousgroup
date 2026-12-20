import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ROOT = resolve(fileURLToPath(new URL('../site', import.meta.url)));
const PREFIX = '/ousgroup/';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function send(res, status, headers, body, headOnly = false) {
  res.writeHead(status, headers);
  res.end(headOnly ? undefined : body);
}

export function createStaticServer() {
  return createServer((req, res) => {
    const headOnly = req.method === 'HEAD';
    if (req.method !== 'GET' && !headOnly) {
      send(res, 405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Method not allowed\n');
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      send(res, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Bad request\n', headOnly);
      return;
    }

    if (pathname === '/ousgroup') {
      send(res, 301, { Location: PREFIX }, '', headOnly);
      return;
    }
    if (!pathname.startsWith(PREFIX)) {
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not found\n', headOnly);
      return;
    }

    let rel = pathname.slice(PREFIX.length);
    if (rel === '') rel = 'index.html';
    if (rel.includes('\0') || rel.includes('\\')) {
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not found\n', headOnly);
      return;
    }
    const segments = rel.split('/');
    if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not found\n', headOnly);
      return;
    }
    const filePath = resolve(SITE_ROOT, ...segments);
    if (!filePath.startsWith(SITE_ROOT + sep)) {
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not found\n', headOnly);
      return;
    }

    let stat;
    try {
      stat = statSync(filePath);
    } catch {
      stat = null;
    }
    if (!stat || !stat.isFile()) {
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not found\n', headOnly);
      return;
    }

    const size = stat.size;
    const type = TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    const headers = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    };

    let status = 200;
    let start = 0;
    let end = size - 1;
    const range = req.headers.range;

    if (range !== undefined) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match || (match[1] === '' && match[2] === '')) {
        send(res, 416, { ...headers, 'Content-Range': `bytes */${size}` }, '', headOnly);
        return;
      }
      if (match[1] === '') {
        const suffix = Number(match[2]);
        start = Math.max(0, size - suffix);
      } else {
        start = Number(match[1]);
        if (match[2] !== '') end = Math.min(Number(match[2]), size - 1);
      }
      if (!Number.isSafeInteger(start) || start < 0 || start >= size || end < start) {
        send(res, 416, { ...headers, 'Content-Range': `bytes */${size}` }, '', headOnly);
        return;
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }

    headers['Content-Length'] = String(Math.max(0, end - start + 1));
    res.writeHead(status, headers);
    if (headOnly || size === 0) {
      res.end();
      return;
    }
    const stream = createReadStream(filePath, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
}

export function startServer({ port = 4173, host = '127.0.0.1' } = {}) {
  const server = createStaticServer();
  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(port, host, () => {
      server.off('error', rejectPromise);
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      const close = () =>
        new Promise((resolveClose) => {
          server.close(() => resolveClose());
          server.closeAllConnections?.();
        });
      resolvePromise({
        server,
        port: actualPort,
        origin: `http://${host}:${actualPort}`,
        url: `http://${host}:${actualPort}${PREFIX}`,
        close,
      });
    });
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '127.0.0.1';
  const running = await startServer({ port, host });
  console.log(`OusGroup player: ${running.url}`);
  const stop = async () => {
    await running.close();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
