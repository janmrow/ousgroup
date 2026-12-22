// Local server contract for the canonical format: .m4a served as
// audio/mp4 with byte-range support (206/Content-Range), invalid ranges
// rejected with 416, legacy extensions gone, and path traversal refused.
// Raw http requests are used for the traversal cases because fetch()/URL
// would normalise dot segments client-side before the server sees them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { startServer } from '../../tools/serve.mjs';

const TRACK = '/ousgroup/audio/01.m4a';
const fileBytes = readFileSync(fileURLToPath(new URL('../../site/audio/01.m4a', import.meta.url)));
const playerBytes = readFileSync(fileURLToPath(new URL('../../site/player.js', import.meta.url)));

function rawGet(origin, path) {
  return new Promise((resolvePromise, rejectPromise) => {
    const { hostname, port } = new URL(origin);
    const req = request({ hostname, port, path, method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolvePromise({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
      );
    });
    req.once('error', rejectPromise);
    req.end();
  });
}

test('server serves .m4a as audio/mp4: HEAD, bounded/open-ended/suffix/oversized-suffix ranges agree with the file', async () => {
  const server = await startServer({ port: 0 });
  try {
    const head = await fetch(`${server.origin}${TRACK}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-type'), 'audio/mp4');
    assert.equal(head.headers.get('accept-ranges'), 'bytes');
    const total = Number(head.headers.get('content-length'));
    assert.equal(total, fileBytes.length, 'HEAD content-length must be the file size');
    assert.ok(total > 4);

    const cases = [
      // [Range, expected start, expected end]
      ['bytes=0-3', 0, 3],
      ['bytes=10-', 10, total - 1],
      [`bytes=-4`, total - 4, total - 1],
      // Suffix larger than the file serves the whole file from byte 0.
      [`bytes=-${total + 100}`, 0, total - 1],
      // End beyond EOF clamps to the last byte.
      [`bytes=${total - 5}-999999999`, total - 5, total - 1],
    ];
    for (const [range, start, end] of cases) {
      const res = await fetch(`${server.origin}${TRACK}`, { headers: { Range: range } });
      assert.equal(res.status, 206, range);
      assert.equal(res.headers.get('content-type'), 'audio/mp4', range);
      assert.equal(res.headers.get('accept-ranges'), 'bytes', range);
      assert.equal(res.headers.get('content-range'), `bytes ${start}-${end}/${total}`, range);
      assert.equal(res.headers.get('content-length'), String(end - start + 1), range);
      const body = Buffer.from(await res.arrayBuffer());
      assert.ok(body.equals(fileBytes.subarray(start, end + 1)), `${range}: body must be the file slice`);
    }

    // Full GET body is the file, unchanged.
    const full = await fetch(`${server.origin}${TRACK}`);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-type'), 'audio/mp4');
    assert.ok(Buffer.from(await full.arrayBuffer()).equals(fileBytes));
  } finally {
    await server.close();
  }
});

test('server rejects invalid ranges with 416 and a */size Content-Range', async () => {
  const server = await startServer({ port: 0 });
  try {
    const total = fileBytes.length;
    const invalid = [
      'bytes=9999999999-', // start beyond EOF
      `bytes=${total}-`, // start exactly at EOF
      'bytes=5-3', // end before start
      'bytes=-', // neither bound
      'bytes=-0', // zero-length suffix
      'bytes=abc-def', // non-numeric
      'bytes=0-3,10-13', // multi-range unsupported
      'items=0-3', // wrong unit
    ];
    for (const range of invalid) {
      const res = await fetch(`${server.origin}${TRACK}`, { headers: { Range: range } });
      assert.equal(res.status, 416, range);
      assert.equal(res.headers.get('content-range'), `bytes */${total}`, range);
    }
  } finally {
    await server.close();
  }
});

test('server no longer serves legacy audio extensions and refuses path traversal', async () => {
  const server = await startServer({ port: 0 });
  try {
    for (const legacy of ['01.mp3', '01.ogg', '01.flac']) {
      const res = await fetch(`${server.origin}/ousgroup/audio/${legacy}`);
      assert.equal(res.status, 404, legacy);
    }

    const escapes = [
      // Dot segments (raw paths: fetch would normalise these away).
      '/ousgroup/../tools/serve.mjs',
      '/ousgroup/%2e%2e/tools/serve.mjs',
      // Encoded separators that decode into traversal segments.
      '/ousgroup/audio/%2e%2e%2fplayer.js',
      '/ousgroup/audio/..%2f..%2fplayer.js',
      '/ousgroup/audio/%2e%2e%5cplayer.js',
      // Encoded backslash separators (a raw one is normalised to '/' by
      // the URL parser before routing, so probe the encoded form).
      '/ousgroup/audio/%5c..%5cplayer.js',
      // Empty segment / double slash.
      '/ousgroup//audio/01.m4a',
      // Outside the /ousgroup/ prefix entirely.
      '/site/audio/01.m4a',
      '/../site/album.js',
    ];
    for (const path of escapes) {
      const res = await rawGet(server.origin, path);
      assert.equal(res.status, 404, path);
      const text = res.body.toString('utf8');
      assert.doesNotMatch(text, /createPlayer|export const album|createStaticServer/, `${path}: must not leak source`);
    }

    // A literal dot segment never reaches routing as traversal: WHATWG
    // URL parsing normalises /ousgroup/audio/../player.js to
    // /ousgroup/player.js first, and that is an in-scope public site
    // file. Serving it is correct; containment means the response is
    // exactly that in-scope file and never anything outside site/ (the
    // 404 probes above cover inputs that survive parsing as traversal).
    const normalized = await rawGet(server.origin, '/ousgroup/audio/../player.js');
    assert.equal(normalized.status, 200, 'parser-normalised in-scope path');
    assert.ok(normalized.body.equals(playerBytes), 'normalised path must serve exactly site/player.js, nothing outside site/');
  } finally {
    await server.close();
  }
});
