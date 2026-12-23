// Real-FFmpeg importer integration (npm run test:integration only; the
// standard suite never requires FFmpeg). Generates small synthetic lossless
// sources (~4 s: a hot WAV 44.1 kHz master above the true-peak ceiling, a
// quiet FLAC 48 kHz master, a digital-silence WAV and a very quiet 1 kHz
// tone WAV) and PNG/JPEG artwork, then runs the full importAlbum pipeline
// against a minimal temp site and verifies the published result with the
// real verify-audio tooling. The hot master forces a bounded uniform gain
// search; the silence/quiet tracks prove content-dependent measured AAC
// bitrates far below 240 kb/s (silence ~2 kb/s) publish, record diagnostic
// warnings, and report null (silence) / finite (quiet) true peaks. A second
// test proves a mono source is rejected with the site, reports and source
// byte-identical and no staging left behind.
// Skipped with an explicit reason when ffmpeg/ffprobe are unavailable.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { importAlbum } from '../../tools/import-album.mjs';
import { measureDecodedTruePeak, verifyAlbumAudio, verifyFastStart } from '../../tools/verify-audio.mjs';
import { verifySiteCatalog } from '../../tools/verify-catalog.mjs';
import { snapshotTree, writeMinimalSite, writeSourceAlbum } from '../unit/test-helpers.mjs';

function toolAvailable(name) {
  const result = spawnSync(name, ['-version'], { encoding: 'utf8' });
  return result.status === 0;
}

const hasFfmpeg = toolAvailable('ffmpeg');
const hasFfprobe = toolAvailable('ffprobe');

function skipMissingTools(t, missing, message) {
  if (!missing) return false;
  if (process.env.REQUIRE_FFMPEG === '1') {
    assert.fail(`REQUIRE_FFMPEG=1 but FFmpeg is unavailable: ${message}`);
  }
  t.skip(message);
  return true;
}

test('real import: hot/quiet/silence/quiet-tone synthetic sources encode with bounded uniform gain, verify and publish end to end', (t) => {
  if (
    skipMissingTools(
      t,
      !hasFfmpeg || !hasFfprobe,
      `ffmpeg/ffprobe not available (ffmpeg=${hasFfmpeg}, ffprobe=${hasFfprobe}); install FFmpeg to run the real-encoding integration test — unit orchestration tests use the fake toolchain instead`,
    )
  ) {
    return;
  }

  const root = mkdtempSync(join(tmpdir(), 'ousgroup-integration-'));
  try {
    const { siteRoot, reportsDir } = writeMinimalSite(root);
    const sourceDir = join(root, 'source');
    writeSourceAlbum(sourceDir, {
      tracks: [
        { number: 1, title: 'First Łódź', source: '01.wav' },
        { number: 2, title: 'Second', source: '02.flac', bonus: true, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
        { number: 3, title: 'Silence', source: '03.wav' },
        { number: 4, title: 'Quiet Tone', source: '04.wav' },
      ],
    });
    const sourceBefore = snapshotTree(sourceDir);

    const run = (args) => execFileSync('ffmpeg', ['-y', ...args], { stdio: 'pipe' });
    // ~4 s masters from two independent mono channels merged into stereo.
    // Track 01 is hot (amplitude 0.98, source true peak above -1 dBTP) so the
    // importer must actually search a uniform gain reduction; track 02 is
    // quiet noise (0.05 + volume=-6dB). Track 03 is valid digital silence
    // (anullsrc) and track 04 a very quiet 1 kHz tone (volume=0.0002,
    // about -74 dBFS): both encode at content-dependent measured bitrates
    // far below 240 kb/s (silence ~2 kb/s, tone well under 240 kb/s) and
    // must publish with low-bitrate warnings; track 03 reports null true
    // peaks (source and output), track 04 finite ones via the ebur128
    // summary. Developer-measured on the hot/quiet noise recipe: uniform
    // gain about -7.1 dB in about 7 attempts.
    run([
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:sample_rate=44100:duration=4:amplitude=0.98',
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:sample_rate=44100:duration=4:amplitude=0.98',
      '-filter_complex', '[0:a][1:a]amerge=inputs=2',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', join(sourceDir, '01.wav'),
    ]);
    run([
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:sample_rate=48000:duration=4:amplitude=0.05',
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:sample_rate=48000:duration=4:amplitude=0.05',
      '-filter_complex', '[0:a][1:a]amerge=inputs=2,volume=-6dB',
      '-ac', '2', '-ar', '48000', '-c:a', 'flac', join(sourceDir, '02.flac'),
    ]);
    run([
      '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-t', '4', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', join(sourceDir, '03.wav'),
    ]);
    run([
      '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=44100:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=44100:duration=4',
      '-filter_complex', '[0:a][1:a]amerge=inputs=2,volume=0.0002',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', join(sourceDir, '04.wav'),
    ]);
    run(['-f', 'lavfi', '-i', 'color=c=0x336699:s=800x600', '-frames:v', '1', join(sourceDir, 'cover.png')]);
    run(['-f', 'lavfi', '-i', 'color=c=0x995533:s=1000x500', '-frames:v', '1', '-q:v', '3', join(sourceDir, 'back.jpg')]);

    const sourceGenerated = snapshotTree(sourceDir);
    const result = importAlbum({ sourceDir, siteRoot, reportsDir, log: () => {} });
    assert.equal(result.dryRun, false);
    assert.equal(result.albumId, 'new-album');
    assert.ok(
      result.report.encoding.uniformGainDb < 0 && result.report.encoding.uniformGainDb >= -12,
      `hot master forces a bounded gain reduction (got ${result.report.encoding.uniformGainDb} dB)`,
    );
    assert.ok(
      result.report.encoding.gainSearchAttempts > 1 && result.report.encoding.gainSearchAttempts <= 121,
      `gain search took multiple bounded attempts (got ${result.report.encoding.gainSearchAttempts})`,
    );

    const albumDir = join(siteRoot, 'albums', 'new-album');
    const manifest = JSON.parse(readFileSync(join(albumDir, 'album.json'), 'utf8'));
    assert.equal(manifest.audioStandard, 1);
    assert.equal(manifest.tracks.length, 4);
    for (const track of manifest.tracks) {
      assert.ok(Math.abs(track.duration - 4) < 0.05, `track ${track.number}: encoded duration ~4 s (got ${track.duration})`);
      const file = join(albumDir, ...track.src.split('/'));
      assert.ok(existsSync(file), `${track.src} published`);
      assert.doesNotThrow(() => verifyFastStart(file), `${track.src}: fast-start MP4`);
    }

    // Full real verification: decode, AAC-LC/M4A checks, tags, true peak.
    const audio = verifyAlbumAudio(albumDir, manifest, () => {});
    assert.deepEqual(audio.failures, []);
    assert.equal(audio.passed, manifest.tracks.length);

    // Artwork derivatives from the real converter.
    assert.deepEqual([manifest.artwork.cover.width, manifest.artwork.cover.height], [800, 600]);
    assert.deepEqual(
      manifest.artwork.cover.variants.map((variant) => [variant.width, variant.height]),
      [
        [128, 96],
        [320, 240],
        [640, 480],
      ],
    );
    assert.deepEqual([manifest.artwork.back.width, manifest.artwork.back.height], [1000, 500]);

    const reportRaw = readFileSync(join(reportsDir, 'new-album.json'), 'utf8');
    assert.equal(reportRaw.includes(root), false, 'report contains no absolute paths');
    const report = JSON.parse(reportRaw);
    assert.deepEqual(
      report.tracks.map((track) => track.source.sampleRateHz),
      [44100, 48000, 44100, 44100],
      'source sample rates are preserved per track (no resampling)',
    );
    assert.equal(report.encoding.maxMeasuredBitrateBps, 280000);
    assert.equal(report.encoding.lowBitrateWarningThresholdBps, 240000);
    assert.equal(report.encoding.bitrateRangeBps, undefined, 'new reports use the two new fields, not the legacy range');
    assert.ok(
      report.tracks[0].source.truePeakDb > -1.0,
      `hot track 01 source peaks above the ceiling (got ${report.tracks[0].source.truePeakDb} dBTP)`,
    );
    assert.ok(
      report.warnings.some((warning) => /Source master for track 01/.test(warning)),
      'report carries the hot-source clipping warning for track 01',
    );
    for (const track of report.tracks) {
      assert.ok(
        track.output.bitrateBps > 0 && track.output.bitrateBps <= 280000,
        `track ${track.number}: measured bitrate finite positive at/under the 280 kb/s safeguard (got ${track.output.bitrateBps})`,
      );
      assert.ok(
        track.output.truePeakDb === null || track.output.truePeakDb <= -1.0,
        `track ${track.number}: decoded true peak at/under ceiling or null (silence)`,
      );
    }
    // Low-complexity tracks: content-dependent measured bitrates far below
    // the 256 kb/s target are valid output, kept in the report with a
    // diagnostic low-bitrate warning — never rejected for being < 240 kb/s.
    assert.ok(report.tracks[2].output.bitrateBps < 240000, `silence track 03 measured bitrate below 240 kb/s (got ${report.tracks[2].output.bitrateBps})`);
    assert.ok(report.tracks[3].output.bitrateBps < 240000, `quiet tone track 04 measured bitrate below 240 kb/s (got ${report.tracks[3].output.bitrateBps})`);
    assert.ok(report.warnings.some((warning) => /bitrate/i.test(warning)), 'report records a low-bitrate diagnostic warning');
    assert.equal(report.tracks[2].source.truePeakDb, null, 'track 03 source is measured digital silence (null)');
    assert.equal(report.tracks[2].output.truePeakDb, null, 'track 03 output is measured digital silence (null)');
    assert.ok(
      Number.isFinite(report.tracks[3].source.truePeakDb) && report.tracks[3].source.truePeakDb < -50,
      `track 04 quiet source peak is finite via the ebur128 summary (got ${report.tracks[3].source.truePeakDb})`,
    );
    assert.ok(
      Number.isFinite(report.tracks[3].output.truePeakDb) && report.tracks[3].output.truePeakDb < -50,
      `track 04 quiet output peak is finite (got ${report.tracks[3].output.truePeakDb})`,
    );

    assert.deepEqual(
      JSON.parse(readFileSync(join(siteRoot, 'catalog.json'), 'utf8')).albums,
      ['existing-1', 'new-album'],
    );
    assert.deepEqual(verifySiteCatalog(siteRoot, { reportsDir }).errors, []);
    assert.deepEqual(snapshotTree(sourceDir), sourceGenerated, 'source masters untouched by encoding/publication');
    assert.notDeepEqual(sourceGenerated, sourceBefore, 'sanity: fixtures were really generated');
    assert.equal(existsSync(join(root, '.staging')), false, 'staging cleaned up');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real True Peak measurement fails closed on a corrupt audio file', (t) => {
  if (skipMissingTools(t, !hasFfmpeg, `ffmpeg not available (ffmpeg=${hasFfmpeg}); install FFmpeg to run the real measurement failure test`)) {
    return;
  }
  const root = mkdtempSync(join(tmpdir(), 'ousgroup-integration-corrupt-'));
  try {
    const corrupt = join(root, 'corrupt.m4a');
    writeFileSync(corrupt, 'not an MP4 file');
    assert.throws(() => measureDecodedTruePeak(corrupt), /ffmpeg failed/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real import rejects a mono WAV source with site/reports/source byte-identical and no staging', (t) => {
  if (
    skipMissingTools(
      t,
      !hasFfmpeg || !hasFfprobe,
      `ffmpeg/ffprobe not available (ffmpeg=${hasFfmpeg}, ffprobe=${hasFfprobe}); install FFmpeg to run the real-encoding integration test — unit orchestration tests use the fake toolchain instead`,
    )
  ) {
    return;
  }

  const root = mkdtempSync(join(tmpdir(), 'ousgroup-integration-mono-'));
  try {
    const { siteRoot, reportsDir } = writeMinimalSite(root);
    const sourceDir = join(root, 'source');
    writeSourceAlbum(sourceDir);
    // Overwrite track 01 with a real mono WAV master; analysis must reject
    // it (stereo only, no downmix) before anything is encoded or published.
    execFileSync(
      'ffmpeg',
      [
        '-y', '-f', 'lavfi', '-i', 'anoisesrc=color=white:sample_rate=44100:duration=2:amplitude=0.4',
        '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', join(sourceDir, '01.wav'),
      ],
      { stdio: 'pipe' },
    );

    const before = {
      site: snapshotTree(siteRoot),
      reports: snapshotTree(reportsDir),
      source: snapshotTree(sourceDir),
    };
    const catalogBefore = readFileSync(join(siteRoot, 'catalog.json'));

    assert.throws(
      () => importAlbum({ sourceDir, siteRoot, reportsDir, log: () => {} }),
      /channels is 1.*stereo/i,
    );

    assert.deepEqual(snapshotTree(siteRoot), before.site, 'published site byte-identical after rejected import');
    assert.deepEqual(snapshotTree(reportsDir), before.reports, 'reports byte-identical after rejected import');
    assert.deepEqual(snapshotTree(sourceDir), before.source, 'source unchanged after rejected import');
    assert.ok(
      readFileSync(join(siteRoot, 'catalog.json')).equals(catalogBefore),
      'catalog.json unchanged after rejected import',
    );
    assert.equal(existsSync(join(root, '.staging')), false, 'no staging left behind');
    assert.equal(existsSync(join(siteRoot, 'albums', 'new-album')), false, 'nothing published');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
