// Local server contract for the new audio formats: correct media types and
// byte-range handling under /ousgroup/. Fails on the pre-quality codebase
// (no .ogg/.flac types, and the audio files do not exist yet).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { startServer } from '../../tools/serve.mjs';

test('server serves MP3, Ogg/Opus and FLAC with correct types and byte ranges', async () => {
  const server = await startServer({ port: 0 });
  try {
    const cases = [
      ['/ousgroup/audio/01.mp3', 'audio/mpeg'],
      ['/ousgroup/audio/01.ogg', 'audio/ogg'],
      ['/ousgroup/audio/01.flac', 'audio/flac'],
    ];
    for (const [path, type] of cases) {
      const head = await fetch(`${server.origin}${path}`, { method: 'HEAD' });
      assert.equal(head.status, 200, path);
      assert.equal(head.headers.get('content-type'), type, path);
      const total = Number(head.headers.get('content-length'));
      assert.ok(Number.isSafeInteger(total) && total > 3, `${path}: HEAD content-length ${total}`);

      const ranged = await fetch(`${server.origin}${path}`, {
        headers: { Range: 'bytes=0-3' },
      });
      assert.equal(ranged.status, 206, `${path}: expected range support (audio file must exist in site/audio/)`);
      assert.equal(ranged.headers.get('content-type'), type, path);
      assert.equal(ranged.headers.get('accept-ranges'), 'bytes', path);
      // Content-Range must agree with the full size from HEAD, and the
      // returned body must be exactly the four requested bytes.
      assert.equal(ranged.headers.get('content-range'), `bytes 0-3/${total}`, path);
      assert.equal(ranged.headers.get('content-length'), '4', path);
      const body = Buffer.from(await ranged.arrayBuffer());
      const filePath = fileURLToPath(new URL(`../../site${path.slice('/ousgroup'.length)}`, import.meta.url));
      const expected = readFileSync(filePath).subarray(0, 4);
      assert.ok(body.equals(expected), `${path}: range body must be the file's first four bytes`);
    }
  } finally {
    await server.close();
  }
});
