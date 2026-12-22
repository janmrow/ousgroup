// Real-FFmpeg importer integration (npm run test:integration only; the
// standard suite never requires FFmpeg). Generates small synthetic lossless
// sources (~2 s stereo noise: WAV 44.1 kHz + FLAC 48 kHz, so the encoded AAC
// stream bit_rate lands inside the 240-280 kb/s band) and PNG/JPEG artwork,
// then runs the full importAlbum pipeline against a minimal temp site and
// verifies the published result with the real verify-audio tooling.
// Skipped with an explicit reason when ffmpeg/ffprobe are unavailable.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { importAlbum } from '../../tools/import-album.mjs';
import { verifyAlbumAudio, verifyFastStart } from '../../tools/verify-audio.mjs';
import { verifySiteCatalog } from '../../tools/verify-catalog.mjs';
import { snapshotTree, writeMinimalSite, writeSourceAlbum } from '../unit/test-helpers.mjs';

function toolAvailable(name) {
  const result = spawnSync(name, ['-version'], { encoding: 'utf8' });
  return result.status === 0;
}

const hasFfmpeg = toolAvailable('ffmpeg');
const hasFfprobe = toolAvailable('ffprobe');

test('real import: synthetic WAV/FLAC sources encode, verify and publish end to end', (t) => {
  if (!hasFfmpeg || !hasFfprobe) {
    t.skip(
      `ffmpeg/ffprobe not available (ffmpeg=${hasFfmpeg}, ffprobe=${hasFfprobe}); install FFmpeg to run the real-encoding integration test — unit orchestration tests use the fake toolchain instead`,
    );
    return;
  }

  const root = mkdtempSync(join(tmpdir(), 'ousgroup-integration-'));
  try {
    const { siteRoot, reportsDir } = writeMinimalSite(root);
    const sourceDir = join(root, 'source');
    writeSourceAlbum(sourceDir);
    const sourceBefore = snapshotTree(sourceDir);

    const run = (args) => execFileSync('ffmpeg', ['-y', ...args], { stdio: 'pipe' });
    // ~2 s masters from two independent mono noise channels merged into
    // stereo. (A single mono source upmixed with -ac 2 at ~2 s encodes at
    // ~221 kb/s, below the 240 kb/s band; the independent-channel sources
    // measured ~242/247 kb/s.) Low amplitudes + volume=-6dB keep peaks
    // below the ceiling, so the uniform gain may legitimately be 0 dB.
    run([
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:sample_rate=44100:duration=2:amplitude=0.05',
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:sample_rate=44100:duration=2:amplitude=0.05',
      '-filter_complex', '[0:a][1:a]amerge=inputs=2,volume=-6dB',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', join(sourceDir, '01.wav'),
    ]);
    run([
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:sample_rate=48000:duration=2:amplitude=0.05',
      '-f', 'lavfi', '-i', 'anoisesrc=color=brown:sample_rate=48000:duration=2:amplitude=0.05',
      '-filter_complex', '[0:a][1:a]amerge=inputs=2,volume=-6dB',
      '-ac', '2', '-ar', '48000', '-c:a', 'flac', join(sourceDir, '02.flac'),
    ]);
    run(['-f', 'lavfi', '-i', 'color=c=0x336699:s=800x600', '-frames:v', '1', join(sourceDir, 'cover.png')]);
    run(['-f', 'lavfi', '-i', 'color=c=0x995533:s=1000x500', '-frames:v', '1', '-q:v', '3', join(sourceDir, 'back.jpg')]);

    const sourceGenerated = snapshotTree(sourceDir);
    const result = importAlbum({ sourceDir, siteRoot, reportsDir, log: () => {} });
    assert.equal(result.dryRun, false);
    assert.equal(result.albumId, 'new-album');
    assert.ok(result.report.encoding.uniformGainDb <= 0, 'gain is a reduction or zero');
    assert.equal(result.report.encoding.gainSearchAttempts >= 1, true);

    const albumDir = join(siteRoot, 'albums', 'new-album');
    const manifest = JSON.parse(readFileSync(join(albumDir, 'album.json'), 'utf8'));
    assert.equal(manifest.audioStandard, 1);
    assert.equal(manifest.tracks.length, 2);
    for (const track of manifest.tracks) {
      assert.ok(Math.abs(track.duration - 2) < 0.05, `track ${track.number}: encoded duration ~2 s (got ${track.duration})`);
      const file = join(albumDir, ...track.src.split('/'));
      assert.ok(existsSync(file), `${track.src} published`);
      assert.doesNotThrow(() => verifyFastStart(file), `${track.src}: fast-start MP4`);
    }

    // Full real verification: decode, AAC-LC/M4A checks, tags, true peak.
    const audio = verifyAlbumAudio(albumDir, manifest, () => {});
    assert.deepEqual(audio.failures, []);
    assert.equal(audio.passed, 2);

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
      [44100, 48000],
      'source sample rates are preserved per track (no resampling)',
    );
    for (const track of report.tracks) {
      assert.ok(
        track.output.bitrateBps >= 240000 && track.output.bitrateBps <= 280000,
        `track ${track.number}: measured bitrate in band (got ${track.output.bitrateBps})`,
      );
      assert.ok(track.output.truePeakDb <= -1.0, `track ${track.number}: decoded true peak at/under ceiling`);
    }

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
