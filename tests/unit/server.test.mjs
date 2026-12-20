// Local server contract for the new audio formats: correct media types and
// byte-range handling under /ousgroup/. Fails on the pre-quality codebase
// (no .ogg/.flac types, and the audio files do not exist yet).
import assert from 'node:assert/strict';
import { test } from 'node:test';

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
      const ranged = await fetch(`${server.origin}${path}`, {
        headers: { Range: 'bytes=0-3' },
      });
      assert.equal(ranged.status, 206, `${path}: expected range support (audio file must exist in site/audio/)`);
      assert.equal(ranged.headers.get('content-type'), type, path);
      assert.equal(ranged.headers.get('accept-ranges'), 'bytes', path);
      assert.match(ranged.headers.get('content-range') ?? '', /^bytes 0-3\/\d+$/, path);
      await ranged.body?.cancel();

      const head = await fetch(`${server.origin}${path}`, { method: 'HEAD' });
      assert.equal(head.status, 200, path);
      assert.equal(head.headers.get('content-type'), type, path);
    }
  } finally {
    await server.close();
  }
});
