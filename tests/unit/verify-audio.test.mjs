// tools/verify-audio.mjs pure helpers: AUDIO_SPEC, expectedTags(),
// readTopLevelAtoms() and verifyFastStart(). Synthetic MP4 boxes only —
// no FFmpeg/ffprobe is invoked (the tool may use them only when run
// explicitly as a CLI, never from npm test), and importing the module
// must be side-effect free, which this file also proves by importing it.
// AUDIO_SPEC field names asserted here are the contract:
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { album } from '../../site/album.js';
import { AUDIO_SPEC, expectedTags, readTopLevelAtoms, verifyFastStart } from '../../tools/verify-audio.mjs';

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// One top-level MP4 box. Normal form: 32-bit size + type + payload.
// Extended form: size field 1 + 64-bit largesize + type + payload.
function box(type, payloadBytes = 8, { extended = false } = {}) {
  if (extended) {
    const buffer = Buffer.alloc(16 + payloadBytes);
    buffer.writeUInt32BE(1, 0);
    buffer.write(type, 4, 'ascii');
    buffer.writeBigUInt64BE(BigInt(buffer.length), 8);
    return buffer;
  }
  const buffer = Buffer.alloc(8 + payloadBytes);
  buffer.writeUInt32BE(buffer.length, 0);
  buffer.write(type, 4, 'ascii');
  return buffer;
}

function fixture(...chunks) {
  const dir = mkdtempSync(join(tmpdir(), 'ousgroup-verify-audio-'));
  tempDirs.push(dir);
  const file = join(dir, 'fixture.m4a');
  writeFileSync(file, Buffer.concat(chunks));
  return file;
}

test('AUDIO_SPEC pins the single-format contract: AAC-LC, mp4a in an M4A container, 44100 Hz stereo, 200000-320000 b/s, duration tolerance 0.005', () => {
  assert.equal(AUDIO_SPEC.codec, 'aac');
  assert.equal(AUDIO_SPEC.profile, 'LC');
  assert.equal(AUDIO_SPEC.codecTag, 'mp4a');
  assert.equal(AUDIO_SPEC.container, 'mp4');
  assert.equal(AUDIO_SPEC.majorBrand, 'M4A');
  assert.equal(AUDIO_SPEC.sampleRate, 44100);
  assert.equal(AUDIO_SPEC.channels, 2);
  assert.equal(AUDIO_SPEC.minBitrate, 200000);
  assert.equal(AUDIO_SPEC.maxBitrate, 320000);
  assert.equal(AUDIO_SPEC.durationTolerance, 0.005);
});

test('expectedTags derives artist/album/track/title from the album manifest, including the bonus-track suffix', () => {
  assert.deepEqual(expectedTags(album.tracks[0]), {
    artist: 'Tech',
    album: '19:22',
    track: '1/10',
    title: 'Parabola Lotu',
  });
  assert.deepEqual(expectedTags(album.tracks.at(-1)), {
    artist: 'Tech',
    album: '19:22',
    track: '10/10',
    title: 'Hypnotic-Tattoo (Bonus Track)',
  });
});

test('readTopLevelAtoms tiles the file exactly (including a 64-bit largesize box) and verifyFastStart accepts ftyp, moov before mdat', () => {
  // ftyp: 8-byte header + 8 payload = 16 at offset 0.
  // moov: 16-byte extended header + 8 payload = 24 at offset 16.
  // mdat: 16 at offset 40. Together they tile 56 bytes exactly.
  const file = fixture(box('ftyp'), box('moov', 8, { extended: true }), box('mdat'));
  assert.deepEqual(readTopLevelAtoms(file), [
    { type: 'ftyp', offset: 0, size: 16 },
    { type: 'moov', offset: 16, size: 24 },
    { type: 'mdat', offset: 40, size: 16 },
  ]);
  assert.doesNotThrow(() => verifyFastStart(file));

  // The helpers must also accept the real encoder output already in-tree.
  const realFile = resolve(fileURLToPath(new URL('../../site/audio/01.m4a', import.meta.url)));
  assert.doesNotThrow(() => verifyFastStart(realFile));
});

test('verifyFastStart rejects a missing ftyp, a missing moov or mdat, and moov after mdat (not fast-start)', () => {
  const cases = [
    ['moov before mdat but no leading ftyp', fixture(box('moov'), box('mdat')), /ftyp/i],
    ['mdat without moov', fixture(box('ftyp'), box('mdat')), /moov|fast-start|mdat/i],
    ['moov without mdat', fixture(box('ftyp'), box('moov')), /mdat|fast-start|moov/i],
    ['moov after mdat', fixture(box('ftyp'), box('mdat'), box('moov')), /moov|fast-start/i],
    ['empty file', fixture(), /ftyp/i],
  ];
  for (const [label, file, pattern] of cases) {
    assert.throws(() => verifyFastStart(file), pattern, label);
  }
});

test('readTopLevelAtoms rejects boxes that overrun the file and a truncated trailing header', () => {
  const overrunHeader = Buffer.alloc(16);
  overrunHeader.writeUInt32BE(999, 0);
  overrunHeader.write('mdat', 4, 'ascii');
  const cases = [
    ['declared size beyond end of file', fixture(overrunHeader)],
    ['trailing partial header', fixture(box('ftyp'), Buffer.from([0, 0, 0]))],
  ];
  for (const [label, file] of cases) {
    assert.throws(() => readTopLevelAtoms(file), /atom|truncat|invalid/i, label);
  }
});
