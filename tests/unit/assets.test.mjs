// Every album entry must reference existing, non-empty audio assets.
// Metadata comes from site/album.js (no second manifest); this needs no
// FFmpeg and no WAV masters.
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { album } from '../../site/album.js';

const SITE_ROOT = resolve(fileURLToPath(new URL('../../site', import.meta.url)));

test('all ten album tracks reference existing, non-empty MP3, Opus and FLAC assets', () => {
  assert.equal(album.tracks.length, 10);
  for (const track of album.tracks) {
    for (const format of ['mp3', 'opus', 'flac']) {
      const rel = track.sources?.[format];
      assert.equal(typeof rel, 'string', `track ${track.number}: missing ${format} source`);
      const filePath = resolve(SITE_ROOT, rel);
      assert.ok(existsSync(filePath), `track ${track.number}: ${format} asset missing: ${rel} (resolved ${filePath})`);
      const stat = statSync(filePath);
      assert.ok(stat.isFile(), `track ${track.number}: ${format} asset is not a file: ${rel}`);
      assert.ok(stat.size > 0, `track ${track.number}: ${format} asset is empty: ${rel}`);
    }
  }
});
