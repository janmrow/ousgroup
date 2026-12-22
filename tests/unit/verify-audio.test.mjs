// tools/verify-audio.mjs pure helpers: AUDIO_SPEC, expectedTags(),
// parseTruePeakOutput(), readTopLevelAtoms(), validateTruePeak() and
// verifyFastStart(). Synthetic MP4 boxes and ebur128 output text only —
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
import {
  AUDIO_SPEC,
  expectedTags,
  parseTruePeakOutput,
  readTopLevelAtoms,
  validateAudioInfo,
  validateTruePeak,
  verifyFastStart,
} from '../../tools/verify-audio.mjs';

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

test('AUDIO_SPEC pins the single-format contract: AAC-LC, mp4a in an M4A container, 44100 Hz stereo, 240000-280000 b/s, duration tolerance 0.001, true-peak ceiling -1.0 dBTP', () => {
  assert.equal(AUDIO_SPEC.codec, 'aac');
  assert.equal(AUDIO_SPEC.profile, 'LC');
  assert.equal(AUDIO_SPEC.codecTag, 'mp4a');
  assert.equal(AUDIO_SPEC.container, 'mp4');
  assert.equal(AUDIO_SPEC.majorBrand, 'M4A');
  assert.equal(AUDIO_SPEC.sampleRate, 44100);
  assert.equal(AUDIO_SPEC.channels, 2);
  assert.equal(AUDIO_SPEC.minBitrate, 240000);
  assert.equal(AUDIO_SPEC.maxBitrate, 280000);
  assert.equal(AUDIO_SPEC.durationTolerance, 0.001);
  assert.equal(AUDIO_SPEC.maxTruePeakDb, -1.0);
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

function validProbeInfo() {
  return {
    streams: [
      {
        codec_type: 'audio',
        codec_name: 'aac',
        profile: 'LC',
        codec_tag_string: 'mp4a',
        sample_rate: '44100',
        channels: 2,
        bit_rate: '262000',
        tags: {
          artist: 'Tech',
          album: '19:22',
          track: '1/10',
          title: 'Parabola Lotu',
        },
      },
    ],
    format: {
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      duration: '112.419002',
      nb_streams: 1,
      bit_rate: '263000',
      tags: { major_brand: 'M4A ' },
    },
  };
}

test('validateAudioInfo accepts a valid probe fixture and reports each contract mismatch without FFmpeg', () => {
  const track = album.tracks[0];
  const options = { track, sourceDuration: track.duration };
  assert.deepEqual(validateAudioInfo(validProbeInfo(), options), []);

  const cases = [
    ['missing stream', (info) => { info.streams = []; }, /exactly one stream/i],
    ['multiple format streams', (info) => { info.format.nb_streams = 2; }, /exactly one stream/i],
    ['wrong stream type', (info) => { info.streams[0].codec_type = 'video'; }, /stream is/i],
    ['wrong codec', (info) => { info.streams[0].codec_name = 'mp3'; }, /codec is/i],
    ['wrong profile', (info) => { info.streams[0].profile = 'HE-AAC'; }, /profile is/i],
    ['wrong codec tag', (info) => { info.streams[0].codec_tag_string = 'avc1'; }, /codec tag is/i],
    ['wrong container', (info) => { info.format.format_name = 'ogg'; }, /container is/i],
    ['wrong brand', (info) => { info.format.tags.major_brand = 'isom'; }, /major brand is/i],
    ['wrong sample rate', (info) => { info.streams[0].sample_rate = '48000'; }, /sample rate is/i],
    ['wrong channels', (info) => { info.streams[0].channels = 1; }, /channels is/i],
    ['bitrate below band', (info) => { info.streams[0].bit_rate = '230000'; }, /bitrate/i],
    ['bitrate above band', (info) => { info.streams[0].bit_rate = '290000'; }, /bitrate/i],
    ['duration drift', (info) => { info.format.duration = '112.4205'; }, /duration/i],
    ['wrong tag', (info) => { info.streams[0].tags.title = 'Wrong'; }, /tag title/i],
  ];
  for (const [label, mutate, pattern] of cases) {
    const info = validProbeInfo();
    mutate(info);
    assert.match(validateAudioInfo(info, options).join('; '), pattern, label);
  }
});

function assertTruePeakDbClose(actual, expected, label) {
  assert.ok(Number.isFinite(actual), `${label}: expected finite dBTP, got ${actual}`);
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: expected ${expected} dBTP, got ${actual}`);
}

test('parseTruePeakOutput returns the cumulative maximum linear peak converted to dBTP, tolerating unrelated lines, CRLF/whitespace and scientific notation', () => {
  const peak = (value) => `lavfi.r128.true_peak=${value}`;
  const cases = [
    ['single frame', `${peak(0.1)}\n`, -20],
    ['leading zero placeholder frame', [peak(0), peak(0.5)].join('\n'), -6.020599913279624],
    ['maximum is not the final frame', [peak(0.1), peak(0.5), peak(0.25)].join('\n'), -6.020599913279624],
    ['maximum is the final frame', [peak(0.1), peak(0.25), peak(0.5)].join('\n'), -6.020599913279624],
    ['unrelated lines, CRLF and whitespace around the value', 'frame:1024\r\nlavfi.r128.loudness=-23.0\r\nlavfi.r128.true_peak= 0.01 \r\nframe:2048\r\nlavfi.r128.true_peak=1e-3\r\n', -40],
    ['scientific notation', peak('1e-1'), -20],
    ['scientific notation with uppercase exponent', peak('1E-1'), -20],
    ['small scientific value', peak('1e-3'), -60],
    ['unity', peak(1), 0],
    ['above unity', peak(2), 6.020599913279624],
    ['ten times unity', peak(10), 20],
    ['linear value at the -1.0 dBTP ceiling', peak('0.8912509381337456'), -1],
  ];
  for (const [label, output, expected] of cases) {
    assertTruePeakDbClose(parseTruePeakOutput(output), expected, label);
  }
});

test('parseTruePeakOutput rejects missing, malformed and non-positive measurements, even alongside a valid frame', () => {
  const peak = (value) => `lavfi.r128.true_peak=${value}`;
  const valid = peak(0.5);
  const cases = [
    ['empty output', ''],
    ['whitespace only', '  \n\r\n'],
    ['unrelated lines only', 'frame:1024\nlavfi.r128.loudness=-23.0\n'],
    ['empty value', peak('')],
    ['empty value with whitespace', 'lavfi.r128.true_peak=   \r\n'],
    ['non-numeric value', peak('abc')],
    ['trailing garbage after the value', peak('0.5abc')],
    ['NaN value', peak('NaN')],
    ['Infinity value', peak('Infinity')],
    ['negative Infinity value', peak('-Infinity')],
    ['value overflowing to Infinity', peak('1e309')],
    ['zero value', peak(0)],
    ['zero decimal value', peak('0.000000')],
    ['negative value', peak('-0.5')],
    ['negative zero value', peak('-0')],
    ['valid frame then empty value', `${valid}\n${peak('')}\n`],
    ['valid frame then NaN value', `${valid}\n${peak('NaN')}\n`],
    ['valid frame then Infinity value', `${valid}\n${peak('Infinity')}\n`],
    ['valid frame then zero value', `${valid}\n${peak(0)}\n`],
    ['valid frame then negative value', `${valid}\n${peak('-0.5')}\n`],
    ['valid frame then non-numeric value', `${valid}\n${peak('abc')}\n`],
    ['null output', null],
    ['undefined output', undefined],
    ['numeric output', 42],
  ];
  for (const [label, output] of cases) {
    assert.throws(() => parseTruePeakOutput(output), Error, label);
  }
});

test('validateTruePeak accepts finite peaks at or below the ceiling (exactly -1.0 dBTP by default) and rejects peaks above it', () => {
  for (const value of [-1.0, -1, -1.000001, -20, -60]) {
    assert.deepEqual(validateTruePeak(value), [], `${value} dBTP`);
  }
  for (const value of [-0.999999, -0.99, -0.3, 0, 4.2]) {
    const errors = validateTruePeak(value);
    assert.ok(errors.length > 0, `${value} dBTP should fail the default ceiling`);
    assert.ok(
      errors.every((error) => typeof error === 'string' && error.length > 0),
      `${value} dBTP should produce string errors`,
    );
    assert.match(errors.join('; '), /true.?peak|dBTP/i, `${value} dBTP`);
  }
  assert.deepEqual(validateTruePeak(-3, -3), []);
  assert.deepEqual(validateTruePeak(-3.1, -3), []);
  assert.match(validateTruePeak(-2.9, -3).join('; '), /true.?peak|dBTP/i);
  assert.match(validateTruePeak(-0.9999).join('; '), /-0\.9999 dBTP/);
});

test('validateTruePeak rejects invalid measurements instead of silently passing them', () => {
  const cases = [NaN, Infinity, -Infinity, null, undefined, '-2', 'peak', true, {}];
  for (const value of cases) {
    const errors = validateTruePeak(value);
    assert.ok(errors.length > 0, `${String(value)} should fail`);
    assert.match(errors.join('; '), /true.?peak|dBTP/i, String(value));
  }
  assert.ok(validateTruePeak().length > 0);
});
