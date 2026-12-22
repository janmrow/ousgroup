// tools/verify-audio.mjs pure helpers (re-exported from tools/audio-policy.mjs):
// AUDIO_SPEC, expectedTags(album, track), parseTruePeakOutput(),
// readTopLevelAtoms(), validateTruePeak(), verifyFastStart(),
// validateLosslessSource(), validateGainDb(), validateFileSize() and
// encodingArgs(). Synthetic MP4 boxes and ebur128 output text only —
// no FFmpeg/ffprobe is invoked (the tool may use them only when run
// explicitly as a CLI, never from npm test), and importing the module
// must be side-effect free, which this file also proves by importing it.
// AUDIO_SPEC field names asserted here are the contract:
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  AUDIO_SPEC,
  encodingArgs,
  expectedTags,
  parseTruePeakOutput,
  readTopLevelAtoms,
  runAudioTool,
  validateAudioInfo,
  validateFileSize,
  validateGainDb,
  validateLosslessSource,
  validateTruePeak,
  verifyFastStart,
} from '../../tools/verify-audio.mjs';
import {
  bitrateWarnings,
  formatTruePeakDb,
  sourceWarnings,
  validateMeasuredBitrate,
} from '../../tools/audio-policy.mjs';

const album = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../site/albums/19-22/album.json', import.meta.url)), 'utf8'),
);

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

test('AUDIO_SPEC pins the version-1 contract: AAC-LC, mp4a in an M4A container, preserved 44100/48000 Hz stereo, 256000 target with 280000 measured-bitrate ceiling and 240000 low-bitrate warning threshold (no mandatory lower threshold), duration tolerance 0.001, true-peak ceiling -1.0 dBTP, 0.1 dB gain grid capped at 12 dB', () => {
  assert.equal(AUDIO_SPEC.version, 1);
  assert.equal(AUDIO_SPEC.codec, 'aac');
  assert.equal(AUDIO_SPEC.profile, 'LC');
  assert.equal(AUDIO_SPEC.encoderProfile, 'aac_low');
  assert.equal(AUDIO_SPEC.codecTag, 'mp4a');
  assert.equal(AUDIO_SPEC.container, 'mp4');
  assert.equal(AUDIO_SPEC.majorBrand, 'M4A');
  assert.deepEqual([...AUDIO_SPEC.sampleRates], [44100, 48000]);
  assert.equal(AUDIO_SPEC.sampleRate, undefined, 'no single fixed sample rate anymore (source rate is preserved)');
  assert.equal(AUDIO_SPEC.channels, 2);
  assert.equal(AUDIO_SPEC.targetBitrate, 256000);
  assert.equal(AUDIO_SPEC.maxMeasuredBitrate, 280000);
  assert.equal(AUDIO_SPEC.lowBitrateWarningThreshold, 240000);
  assert.equal(AUDIO_SPEC.minBitrate, undefined, 'measured AAC bitrate is content-dependent; no mandatory floor');
  assert.equal(AUDIO_SPEC.maxBitrate, undefined, 'renamed to maxMeasuredBitrate');
  assert.equal(AUDIO_SPEC.durationTolerance, 0.001);
  assert.equal(AUDIO_SPEC.maxTruePeakDb, -1.0);
  assert.equal(AUDIO_SPEC.gainStepDb, 0.1);
  assert.equal(AUDIO_SPEC.maxGainReductionDb, 12.0);
  assert.ok(Object.isFrozen(AUDIO_SPEC), 'spec is frozen');
});

test('expectedTags(album, track) derives artist/album/track/title per album, including the bonus-track suffix and Unicode', () => {
  assert.deepEqual(expectedTags(album, album.tracks[0]), {
    artist: 'Tech',
    album: '19:22',
    track: '1/10',
    title: 'Parabola Lotu',
  });
  assert.deepEqual(expectedTags(album, album.tracks.at(-1)), {
    artist: 'Tech',
    album: '19:22',
    track: '10/10',
    title: 'Hypnotic-Tattoo (Bonus Track)',
  });

  const unicodeAlbum = {
    artist: 'Björk Łódź',
    title: 'Æther · 19:22',
    tracks: [
      { number: 1, title: 'Środek — część 1' },
      { number: 2, title: 'Drugi (żart)', bonus: true },
    ],
  };
  assert.deepEqual(expectedTags(unicodeAlbum, unicodeAlbum.tracks[0]), {
    artist: 'Björk Łódź',
    album: 'Æther · 19:22',
    track: '1/2',
    title: 'Środek — część 1',
  });
  assert.deepEqual(expectedTags(unicodeAlbum, unicodeAlbum.tracks[1]), {
    artist: 'Björk Łódź',
    album: 'Æther · 19:22',
    track: '2/2',
    title: 'Drugi (żart) (Bonus Track)',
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
  const realFile = resolve(fileURLToPath(new URL('../../site/albums/19-22/audio/01.m4a', import.meta.url)));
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
  const options = { album, track, sourceDuration: track.duration };
  assert.deepEqual(validateAudioInfo(validProbeInfo(), options), []);

  // Content-dependent measured bitrates far below the 256 kb/s target are
  // legitimate (pure tone ~220 kb/s, digital silence ~2 kb/s): only the
  // 280000 b/s upper safeguard rejects, never a lower floor.
  for (const bitrate of ['220000', '2109', '1']) {
    const info = validProbeInfo();
    info.streams[0].bit_rate = bitrate;
    assert.deepEqual(validateAudioInfo(info, options), [], `measured bitrate ${bitrate} b/s is accepted`);
  }

  const cases = [
    ['missing stream', (info) => { info.streams = []; }, /exactly one stream/i],
    ['multiple format streams', (info) => { info.format.nb_streams = 2; }, /exactly one stream/i],
    ['wrong stream type', (info) => { info.streams[0].codec_type = 'video'; }, /stream is/i],
    ['wrong codec', (info) => { info.streams[0].codec_name = 'mp3'; }, /codec is/i],
    ['wrong profile', (info) => { info.streams[0].profile = 'HE-AAC'; }, /profile is/i],
    ['wrong codec tag', (info) => { info.streams[0].codec_tag_string = 'avc1'; }, /codec tag is/i],
    ['wrong container', (info) => { info.format.format_name = 'ogg'; }, /container is/i],
    ['wrong brand', (info) => { info.format.tags.major_brand = 'isom'; }, /major brand is/i],
    ['unsupported sample rate 22050', (info) => { info.streams[0].sample_rate = '22050'; }, /sample rate is/i],
    ['wrong channels', (info) => { info.streams[0].channels = 1; }, /channels is/i],
    ['bitrate above the measured ceiling', (info) => { info.streams[0].bit_rate = '280001'; }, /bitrate/i],
    ['zero bitrate', (info) => { info.streams[0].bit_rate = '0'; }, /bitrate/i],
    ['negative bitrate', (info) => { info.streams[0].bit_rate = '-5'; }, /bitrate/i],
    ['non-numeric bitrate', (info) => { info.streams[0].bit_rate = 'abc'; }, /bitrate/i],
    ['missing bitrate', (info) => { delete info.streams[0].bit_rate; delete info.format.bit_rate; }, /bitrate/i],
    ['duration drift', (info) => { info.format.duration = '112.4205'; }, /duration/i],
    ['wrong tag', (info) => { info.streams[0].tags.title = 'Wrong'; }, /tag title/i],
  ];
  for (const [label, mutate, pattern] of cases) {
    const info = validProbeInfo();
    mutate(info);
    assert.match(validateAudioInfo(info, options).join('; '), pattern, label);
  }

  // Missing album metadata is an error, never a silent pass on tags.
  assert.match(validateAudioInfo(validProbeInfo(), { track }).join('; '), /metadata are required/i);
});

test('validateAudioInfo: 48000 Hz is valid when the source rate is not pinned, a pinned source rate must match exactly', () => {
  const track = album.tracks[0];
  const at48k = validProbeInfo();
  at48k.streams[0].sample_rate = '48000';
  assert.deepEqual(
    validateAudioInfo(at48k, { album, track, sourceDuration: track.duration }),
    [],
    '48 kHz source preserved without a pin',
  );
  assert.deepEqual(
    validateAudioInfo(at48k, { album, track, sourceDuration: track.duration, sampleRate: 48000 }),
    [],
    '48 kHz matches a pinned 48 kHz source',
  );
  assert.match(
    validateAudioInfo(at48k, { album, track, sourceDuration: track.duration, sampleRate: 44100 }).join('; '),
    /sample rate is 48000, expected source rate 44100/i,
    'resampled/mismatched rate against the pin fails',
  );
  const at22050 = validProbeInfo();
  at22050.streams[0].sample_rate = '22050';
  assert.match(
    validateAudioInfo(at22050, { album, track, sourceDuration: track.duration }).join('; '),
    /sample rate is/i,
    '22050 Hz is outside the supported rates',
  );
});

function assertTruePeakDbClose(actual, expected, label) {
  assert.ok(Number.isFinite(actual), `${label}: expected finite dBTP, got ${actual}`);
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: expected ${expected} dBTP, got ${actual}`);
}

// Real FFmpeg 8.0.1 ebur128 output: per-frame metadata lines plus a summary
// block (`True peak:` / `  Peak:  <dB> dBFS`) on stderr. The measurement
// combines stdout+stderr; both halves are required to certify a result.
function truePeakOutput(metadataLines, summaryPeak) {
  return [...metadataLines, 'True peak:', `  Peak:      ${summaryPeak} dBFS`].join('\n');
}

test('parseTruePeakOutput returns the cumulative maximum linear peak converted to dBTP, tolerating unrelated lines, CRLF/whitespace and scientific notation', () => {
  const peak = (value) => `lavfi.r128.true_peak=${value}`;
  const cases = [
    ['single frame', truePeakOutput([peak(0.1)], '-20.0'), -20],
    ['leading zero placeholder frame, metadata wins over rounded summary', truePeakOutput([peak(0), peak(0.5)], '-6.0'), -6.020599913279624],
    ['maximum is not the final frame', truePeakOutput([peak(0.1), peak(0.5), peak(0.25)], '-6.0'), -6.020599913279624],
    ['maximum is the final frame', truePeakOutput([peak(0.1), peak(0.25), peak(0.5)], '-6.0'), -6.020599913279624],
    ['zero frame after a nonzero frame keeps the maximum', truePeakOutput([peak(0.5), peak(0)], '-6.0'), -6.020599913279624],
    ['unrelated lines, CRLF and whitespace around the value', `${truePeakOutput(['frame:1024\r', 'lavfi.r128.loudness=-23.0\r', 'lavfi.r128.true_peak= 0.01 \r', 'frame:2048\r', 'lavfi.r128.true_peak=1e-3\r'], '-40.0')}\r\n`, -40],
    ['scientific notation', truePeakOutput([peak('1e-1')], '-20.0'), -20],
    ['scientific notation with uppercase exponent', truePeakOutput([peak('1E-1')], '-20.0'), -20],
    ['small scientific value', truePeakOutput([peak('1e-3')], '-60.0'), -60],
    ['unity', truePeakOutput([peak(1)], '0.0'), 0],
    ['above unity', truePeakOutput([peak(2)], '6.0'), 6.020599913279624],
    ['ten times unity', truePeakOutput([peak(10)], '20.0'), 20],
    ['linear value at the -1.0 dBTP ceiling', truePeakOutput([peak('0.8912509381337456')], '-1.0'), -1],
    // FFmpeg rounds very quiet peaks to 0.000 in metadata; the finite
    // summary value is the measurement then.
    ['quiet audio, metadata rounded to zero falls back to summary', truePeakOutput([peak('0.000'), peak('0.000')], '-73.9'), -73.9],
    ['quiet audio, single rounded-zero frame', truePeakOutput([peak('0.000')], '-73.9'), -73.9],
    // Valid digital silence: all-zero metadata and a -inf summary is a
    // successful measurement, represented as null (no finite log peak).
    ['digital silence', truePeakOutput([peak('0.000'), peak('0.000')], '-inf'), null],
    ['digital silence, single zero frame', truePeakOutput([peak(0)], '-inf'), null],
  ];
  for (const [label, output, expected] of cases) {
    const actual = parseTruePeakOutput(output);
    if (expected === null) {
      assert.equal(actual, null, `${label}: measured silence returns explicit null`);
    } else {
      assertTruePeakDbClose(actual, expected, label);
    }
  }
});

test('parseTruePeakOutput fails closed on missing/malformed/contradictory measurements, even alongside a valid frame', () => {
  const peak = (value) => `lavfi.r128.true_peak=${value}`;
  const valid = peak(0.5);
  const withSummary = (lines) => truePeakOutput(lines, '-6.0');
  const cases = [
    ['empty output', ''],
    ['whitespace only', '  \n\r\n'],
    ['unrelated lines only, with summary', withSummary(['frame:1024', 'lavfi.r128.loudness=-23.0'])],
    ['metadata only, missing summary', valid],
    ['summary only, missing metadata', truePeakOutput([], '-20.0')],
    ['silence summary only, missing metadata', truePeakOutput([], '-inf')],
    ['summary header without a Peak line', `${valid}\nTrue peak:\n`],
    ['malformed summary Peak value', truePeakOutput([valid], 'abc')],
    ['empty summary Peak value', `${valid}\nTrue peak:\n  Peak:       dBFS\n`],
    ['NaN summary Peak value', truePeakOutput([valid], 'NaN')],
    ['+Infinity summary Peak value', truePeakOutput([valid], 'Infinity')],
    ['multiple summary Peak blocks', `${valid}\nTrue peak:\n  Peak:      -6.0 dBFS\nTrue peak:\n  Peak:      -20.0 dBFS\n`],
    ['nonzero metadata contradicts -inf summary', truePeakOutput([valid], '-inf')],
    ['empty value', withSummary([peak('')])],
    ['empty value with whitespace', withSummary(['lavfi.r128.true_peak=   '])],
    ['non-numeric value', withSummary([peak('abc')])],
    ['trailing garbage after the value', withSummary([peak('0.5abc')])],
    ['NaN value', withSummary([peak('NaN')])],
    ['Infinity value', withSummary([peak('Infinity')])],
    ['negative Infinity value', withSummary([peak('-Infinity')])],
    ['value overflowing to Infinity', withSummary([peak('1e309')])],
    ['negative value', withSummary([peak('-0.5')])],
    ['negative zero value', withSummary([peak('-0')])],
    ['valid frame then empty value', withSummary([valid, peak('')])],
    ['valid frame then NaN value', withSummary([valid, peak('NaN')])],
    ['valid frame then Infinity value', withSummary([valid, peak('Infinity')])],
    ['valid frame then negative value', withSummary([valid, peak('-0.5')])],
    ['valid frame then non-numeric value', withSummary([valid, peak('abc')])],
    ['null output', null],
    ['undefined output', undefined],
    ['numeric output', 42],
  ];
  for (const [label, output] of cases) {
    assert.throws(() => parseTruePeakOutput(output), Error, label);
  }
});

test('validateTruePeak accepts finite peaks at or below the ceiling (exactly -1.0 dBTP by default), explicit null (measured digital silence), and rejects peaks above it', () => {
  for (const value of [-1.0, -1, -1.000001, -20, -60]) {
    assert.deepEqual(validateTruePeak(value), [], `${value} dBTP`);
  }
  assert.deepEqual(validateTruePeak(null), [], 'null is a measured silence, within any ceiling');
  assert.deepEqual(validateTruePeak(null, -3), []);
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
  // null is the one non-number accepted (measured silence, above); missing
  // or malformed measurements must still fail closed.
  const cases = [NaN, Infinity, -Infinity, undefined, '-2', 'peak', true, {}];
  for (const value of cases) {
    const errors = validateTruePeak(value);
    assert.ok(errors.length > 0, `${String(value)} should fail`);
    assert.match(errors.join('; '), /true.?peak|dBTP/i, String(value));
  }
  assert.ok(validateTruePeak().length > 0);
});

test('formatTruePeakDb renders finite peaks and a clear silent representation for measured silence (null) without throwing', () => {
  assert.match(formatTruePeakDb(-27.123), /-27\./);
  assert.match(formatTruePeakDb(-1), /-1/);
  const silent = formatTruePeakDb(null);
  assert.equal(typeof silent, 'string');
  assert.match(silent, /silence|silent|-inf/i, 'null renders as measured silence, not a number');
});

test('validateMeasuredBitrate (error-array contract, like validateTruePeak) accepts any finite positive bitrate up to 280000 and rejects invalid or above-ceiling values', () => {
  for (const value of [1, 2109, 220000, 239999, 240000, 256000, 280000]) {
    assert.deepEqual(validateMeasuredBitrate(value), [], `${value} b/s`);
  }
  for (const value of [0, -1, NaN, Infinity, -Infinity, null, undefined, '256000', {}, true, 280001]) {
    const errors = validateMeasuredBitrate(value);
    assert.ok(errors.length > 0, `${String(value)} should fail`);
    assert.ok(errors.every((error) => typeof error === 'string' && error.length > 0), String(value));
    assert.match(errors.join('; '), /bitrate/i, String(value));
  }
});

test('bitrateWarnings warns diagnostically below 240000 b/s and stays silent at/above it or for invalid values', () => {
  for (const value of [2109, 220000, 239999]) {
    const warnings = bitrateWarnings(value);
    assert.ok(warnings.length > 0, `${value} b/s should warn`);
    assert.match(warnings.join('; '), /bitrate/i, `${value} b/s`);
  }
  for (const value of [240000, 256000, 280000]) {
    assert.deepEqual(bitrateWarnings(value), [], `${value} b/s`);
  }
  for (const value of [0, -1, NaN, Infinity, null, undefined, '220000']) {
    assert.deepEqual(bitrateWarnings(value), [], `${String(value)}: invalid values warn about nothing`);
  }
});

function losslessInfo({ codec = 'pcm_s16le', container = 'wav', sampleRate = '44100', channels = 2 } = {}) {
  return {
    streams: [{ codec_type: 'audio', codec_name: codec, sample_rate: sampleRate, channels }],
    format: { format_name: container, duration: '2.000000', nb_streams: 1 },
  };
}

test('validateLosslessSource accepts stereo 44.1/48 kHz WAV and FLAC, and rejects codec/container/extension mismatches, mono, resampling and extra streams', () => {
  assert.deepEqual(validateLosslessSource(losslessInfo(), '01.wav'), []);
  assert.deepEqual(validateLosslessSource(losslessInfo({ codec: 'pcm_s24le' }), '01.WAV'), []);
  assert.deepEqual(validateLosslessSource(losslessInfo({ codec: 'flac', container: 'flac', sampleRate: '48000' }), '02.flac'), []);

  const cases = [
    ['lossy codec in a .wav name', losslessInfo({ codec: 'mp3' }), '01.wav', /actual codec is "mp3"/i],
    ['FLAC payload in a .wav name', losslessInfo({ codec: 'flac', container: 'flac' }), '01.wav', /actual codec/i],
    ['WAV payload in a .flac name', losslessInfo({ codec: 'pcm_s16le', container: 'wav' }), '01.flac', /actual codec/i],
    ['wrong container for extension', losslessInfo({ container: 'mov,mp4' }), '01.wav', /container is/i],
    ['unsupported extension', losslessInfo({ codec: 'mp3', container: 'mp3' }), '01.mp3', /unsupported source extension/i],
    ['mono source (no downmix)', losslessInfo({ channels: 1 }), '01.wav', /channels is 1, expected stereo/i],
    ['22050 Hz source (no resampling)', losslessInfo({ sampleRate: '22050' }), '01.wav', /sample rate is 22050/i],
    ['96000 Hz source (no resampling)', losslessInfo({ sampleRate: '96000' }), '01.wav', /supported rates are 44100\/48000/i],
  ];
  for (const [label, info, filename, pattern] of cases) {
    assert.match(validateLosslessSource(info, filename).join('; '), pattern, label);
  }

  const twoStreams = losslessInfo();
  twoStreams.streams.push({ codec_type: 'audio', codec_name: 'pcm_s16le', sample_rate: '44100', channels: 2 });
  twoStreams.format.nb_streams = 2;
  assert.match(validateLosslessSource(twoStreams, '01.wav').join('; '), /exactly one audio stream/i);
});

test('validateGainDb pins the bounded search grid: 0 and -12.0 valid, off-grid/positive/over-cap/non-finite rejected', () => {
  for (const gain of [0, -0.1, -3.7, -12.0]) {
    assert.deepEqual(validateGainDb(gain), [], `${gain} dB`);
  }
  const cases = [
    [0.1, /outside 0 to -12/i],
    [-12.1, /outside 0 to -12/i],
    [-3.75, /not on the 0\.1 dB grid/i],
    [-0.05, /not on the 0\.1 dB grid/i],
    [NaN, /not a finite number/i],
    [Infinity, /not a finite number/i],
    ['-1', /not a finite number/i],
    [undefined, /not a finite number/i],
  ];
  for (const [gain, pattern] of cases) {
    assert.match(validateGainDb(gain).join('; '), pattern, `${String(gain)} dB`);
  }
});

test('validateFileSize keeps only the upper safeguard (280 kb/s based) and accepts legitimate silence/low-complexity sizes', () => {
  // Upper cap for 2 s: ceil(2*280000/8*1.25 + 65536) = 153036 bytes.
  assert.deepEqual(validateFileSize(64000, 2), []);
  assert.deepEqual(validateFileSize(153036, 2), []);
  // No lower floor: a 4 s digital-silence M4A is 2527 bytes (~2 kb/s) and a
  // pure tone encodes far below the 256 kb/s target; both must pass.
  assert.deepEqual(validateFileSize(2527, 4), [], '4 s silence at ~2 kb/s measured');
  assert.deepEqual(validateFileSize(1000, 2), [], 'tiny positive size is not rejected for low bitrate');
  assert.match(validateFileSize(153037, 2).join('; '), /outside the expected|exceeds/i);
  assert.match(validateFileSize(0, 2).join('; '), /file size is invalid/i);
  assert.match(validateFileSize(-5, 2).join('; '), /file size is invalid/i);
  assert.match(validateFileSize(NaN, 2).join('; '), /file size is invalid/i);
  assert.match(validateFileSize(Infinity, 2).join('; '), /file size is invalid/i);
  assert.match(validateFileSize('64000', 2).join('; '), /file size is invalid/i);
  assert.match(validateFileSize(64000, 0).join('; '), /cannot validate file size/i);
  assert.match(validateFileSize(64000, NaN).join('; '), /cannot validate file size/i);
});

test('encodingArgs applies the uniform gain (0.0dB included, never a hard-coded value), AAC-LC 256k faststart ipod output and per-album Unicode tags', () => {
  const unicodeAlbum = {
    artist: 'Björk Łódź',
    title: 'Æther · 19:22',
    tracks: [
      { number: 1, title: 'Środek' },
      { number: 2, title: 'Koniec', bonus: true },
    ],
  };
  const zeroGain = encodingArgs({
    input: 'in.wav',
    output: 'out.m4a',
    gainDb: 0,
    album: unicodeAlbum,
    track: unicodeAlbum.tracks[1],
  });
  assert.ok(zeroGain.includes('volume=0.0dB'), 'a quiet album encodes at 0.0 dB, not a baked-in -3.7');
  assert.ok(zeroGain.includes('aac_low'), 'AAC-LC encoder profile');
  assert.ok(zeroGain.includes('256k'), '256 kb/s target');
  assert.ok(zeroGain.includes('+faststart'), 'faststart');
  assert.ok(zeroGain.includes('ipod'), 'M4A (ipod) muxer');
  assert.equal(zeroGain.at(-1), 'out.m4a');
  const metadata = [];
  for (let i = 0; i < zeroGain.length - 1; i += 1) {
    if (zeroGain[i] === '-metadata') metadata.push(zeroGain[i + 1]);
  }
  assert.deepEqual(metadata, [
    'artist=Björk Łódź',
    'album=Æther · 19:22',
    'track=2/2',
    'title=Koniec (Bonus Track)',
  ]);

  const reduced = encodingArgs({ input: 'in.wav', output: 'out.m4a', gainDb: -3.7, album, track: album.tracks[0] });
  assert.ok(reduced.includes('volume=-3.7dB'), 'explicit candidate gain is applied verbatim');
  assert.throws(
    () => encodingArgs({ input: 'in.wav', output: 'out.m4a', gainDb: 1, album, track: album.tracks[0] }),
    /outside 0 to -12/i,
    'positive gain is refused',
  );
});

test('sourceWarnings (exported from audio-policy) warns only for finite source peaks above the ceiling, naming the track', () => {
  assert.deepEqual(sourceWarnings([{ number: 1, truePeakDb: -2 }, { number: 2, truePeakDb: -1.0 }]), []);
  // Measured silence (null) is quiet, never a clipping warning.
  assert.deepEqual(sourceWarnings([{ number: 1, truePeakDb: null }]), []);
  const warnings = sourceWarnings([
    { number: 1, truePeakDb: -0.3 },
    { number: 2, truePeakDb: 1.562 },
    { number: 3, truePeakDb: NaN },
    { number: 4, truePeakDb: 'hot' },
    { number: 5, truePeakDb: null },
  ]);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /Source master for track 01 peaks at -0\.300 dBTP/);
  assert.match(warnings[1], /Source master for track 02 peaks at 1\.562 dBTP/);
  assert.ok(warnings.every((warning) => warning.includes('does not repair clipping')));
});

test('runAudioTool captures more than Node\'s 1 MiB default maxBuffer without ENOBUFS (bounded 64 MiB regression)', () => {
  // ebur128 true-peak output on long tracks exceeds the 1 MiB execFileSync
  // default; runAudioTool must use its bounded larger capture instead.
  // FFmpeg-free: the child is this Node binary writing 2 MiB of 'x'.
  const out = runAudioTool(process.execPath, ['-e', "process.stdout.write('x'.repeat(2 * 1024 * 1024))"]);
  assert.equal(out.length, 2 * 1024 * 1024);
  assert.equal(out[0], 'x');
  assert.equal(out.at(-1), 'x');
});
