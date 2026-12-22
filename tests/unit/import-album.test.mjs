// Importer orchestration with the fake ffmpeg/ffprobe toolchain
// (tests/fixtures/fake-*.cjs): this proves import/publish/rollback logic —
// dry-run purity, gain-search bookkeeping against the encoding argv,
// always-hot bounded failure, garbage-output failure, publishAlbum rename
// injection and final-verification rollback, --replace semantics. The fake
// never encodes real audio and no test here claims encoding quality; real
// FFmpeg behaviour is covered only in tests/integration/.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { importAlbum, publishAlbum, VERIFICATION_CHECKS } from '../../tools/import-album.mjs';
import { gainSearchPlan } from '../../tools/encode-audio.mjs';
import { sha256File } from '../../tools/catalog.mjs';
import { verifySiteCatalog } from '../../tools/verify-catalog.mjs';
import {
  createFakeTools,
  encodeGainDb,
  encodeInputBase,
  encodeInvocations,
  ffmpegInvocations,
  withFakeTools,
} from './fake-tools.mjs';
import { buildValidReport, snapshotTree, writeMinimalSite, writePublishedAlbumDir, writeSourceAlbum } from './test-helpers.mjs';

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempRoot(label) {
  const dir = mkdtempSync(join(tmpdir(), `ousgroup-${label}-`));
  tempDirs.push(dir);
  return dir;
}

// Fresh scenario: minimal published site (existing-1) + source album +
// fake toolchain with the given source true peaks / encode behaviour.
function scenario(label, { truePeaks = {}, bitrates = {}, encode = { mode: 'ok' }, sourceOverrides = {}, artworkOverrides = {} } = {}) {
  const root = tempRoot(label);
  const { siteRoot, reportsDir } = writeMinimalSite(root);
  const sourceDir = join(root, 'source');
  writeSourceAlbum(sourceDir, sourceOverrides);
  const tools = createFakeTools(join(root, 'fake-work'), {
    sources: {
      '01.wav': {
        codec: 'pcm_s16le',
        container: 'wav',
        sampleRate: 44100,
        channels: 2,
        duration: 2,
        // `in` (not ??) so an explicit null = measured digital silence survives.
        truePeakDb: '01.wav' in truePeaks ? truePeaks['01.wav'] : -2,
        bitrateBps: bitrates['01.wav'],
      },
      '02.flac': {
        codec: 'flac',
        container: 'flac',
        sampleRate: 48000,
        channels: 2,
        duration: 2,
        truePeakDb: '02.flac' in truePeaks ? truePeaks['02.flac'] : -4,
        bitrateBps: bitrates['02.flac'],
      },
    },
    artwork: {
      'cover.png': { codec: 'png', width: 800, height: 600, ...artworkOverrides.cover },
      'back.jpg': { codec: 'mjpeg', width: 1000, height: 500, ...artworkOverrides.back },
    },
    encode,
  });
  return {
    root,
    siteRoot,
    reportsDir,
    sourceDir,
    tools,
    snapshots() {
      return {
        site: snapshotTree(siteRoot),
        reports: snapshotTree(reportsDir),
        source: snapshotTree(sourceDir),
      };
    },
  };
}

function assertSnapshotsEqual(before, afterSnapshots) {
  assert.deepEqual(afterSnapshots.site, before.site, 'published site must be byte-identical');
  assert.deepEqual(afterSnapshots.reports, before.reports, 'reports must be byte-identical');
  assert.deepEqual(afterSnapshots.source, before.source, 'source album must be unchanged');
}

function assertNoStaging(root) {
  assert.equal(existsSync(join(root, '.staging')), false, 'no staging directory may remain');
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

test('dry run is read-only: source/site snapshots unchanged, no staging, no encode or artwork-conversion invocation', () => {
  const s = scenario('import-dry');
  const before = s.snapshots();
  const logs = [];

  const result = withFakeTools(s.tools, () =>
    importAlbum({ sourceDir: s.sourceDir, siteRoot: s.siteRoot, reportsDir: s.reportsDir, dryRun: true, log: (line) => logs.push(line) }),
  );

  assert.equal(result.dryRun, true);
  assert.equal(result.albumId, 'new-album');
  assert.equal(result.analyzedSources.length, 2);
  assert.deepEqual(
    result.analyzedSources.map((source) => source.sampleRate),
    [44100, 48000],
    'source analysis (probe/decode/true-peak) did run read-only',
  );
  const text = logs.join('\n');
  assert.match(text, /Dry run — no files written/);
  assert.match(text, /Not performed in dry run/);
  assert.match(text, /AAC-LC 256 kb\/s encoding/);
  assert.match(text, /WebP artwork conversion/);
  assert.match(text, /release report write, album directory and catalog publication/);

  assert.equal(encodeInvocations(s.tools).length, 0, 'dry run must not encode');
  assert.equal(
    ffmpegInvocations(s.tools).some((entry) => entry.args.includes('libwebp')),
    false,
    'dry run must not convert artwork',
  );
  assert.ok(ffmpegInvocations(s.tools).length > 0, 'read-only analysis invocations happened');

  assertSnapshotsEqual(before, s.snapshots());
  assertNoStaging(s.root);
  assert.equal(existsSync(join(s.siteRoot, 'albums', 'new-album')), false);
  assert.equal(existsSync(join(s.reportsDir, 'new-album.json')), false);
});

test('successful import publishes album/catalog/report, applies the data-derived gain (0 dB here, not a hard-coded value) and records matching hashes', () => {
  const s = scenario('import-ok', { truePeaks: { '01.wav': -2, '02.flac': -4 }, encode: { mode: 'ok', overshootDb: 0 } });
  const sourceBefore = snapshotTree(s.sourceDir);

  const result = withFakeTools(s.tools, () =>
    importAlbum({ sourceDir: s.sourceDir, siteRoot: s.siteRoot, reportsDir: s.reportsDir, log: () => {} }),
  );
  assert.equal(result.dryRun, false);
  assert.equal(result.albumId, 'new-album');

  const albumDir = join(s.siteRoot, 'albums', 'new-album');
  const manifest = readJson(join(albumDir, 'album.json'));
  assert.equal(manifest.audioStandard, 1);
  assert.deepEqual(
    manifest.tracks.map((track) => track.src),
    ['audio/01.m4a', 'audio/02.m4a'],
  );
  assert.deepEqual(
    manifest.tracks.map((track) => track.duration),
    [2, 2],
    'published durations come from the encoded media',
  );
  assert.equal(manifest.tracks[1].bonus, true);
  assert.deepEqual(
    manifest.artwork.cover.variants.map((variant) => [variant.width, variant.height]),
    [
      [128, 96],
      [320, 240],
      [640, 480],
    ],
  );
  assert.deepEqual([manifest.artwork.back.width, manifest.artwork.back.height], [1000, 500]);

  assert.deepEqual(readJson(join(s.siteRoot, 'catalog.json')), { version: 1, albums: ['existing-1', 'new-album'] });
  assert.deepEqual(verifySiteCatalog(s.siteRoot, { reportsDir: s.reportsDir }).errors, []);

  const reportRaw = readFileSync(join(s.reportsDir, 'new-album.json'), 'utf8');
  const report = JSON.parse(reportRaw);
  assert.equal(report.albumId, 'new-album');
  assert.equal(report.encoding.uniformGainDb, 0, 'quiet sources need no reduction; -3.7 must not be baked in');
  assert.equal(report.encoding.gainSearchAttempts, 1);
  assert.equal(report.encoding.maxMeasuredBitrateBps, 280000);
  assert.equal(report.encoding.lowBitrateWarningThresholdBps, 240000);
  assert.equal(report.encoding.bitrateRangeBps, undefined, 'new reports use the two new fields, not the legacy range');
  assert.ok(
    VERIFICATION_CHECKS.every((check) => !/240\s*-\s*280/.test(check)),
    'verification checks no longer claim a mandatory 240-280 kb/s band',
  );
  assert.ok(VERIFICATION_CHECKS.some((check) => /280/.test(check)), 'verification checks record the 280 kb/s upper safeguard');
  assert.deepEqual(report.verification.checks, [...VERIFICATION_CHECKS]);
  assert.equal(report.verification.passed, true);
  assert.deepEqual(
    report.tracks.map((track) => track.source.sampleRateHz),
    [44100, 48000],
  );
  for (const track of report.tracks) {
    assert.equal(
      track.output.sha256,
      sha256File(join(albumDir, ...track.src.split('/'))),
      `track ${track.number}: report output SHA-256 matches the published file`,
    );
    assert.equal(track.verificationPassed, true);
  }
  assert.equal(reportRaw.includes(s.root), false, 'report must not contain absolute paths');

  const encodes = encodeInvocations(s.tools);
  assert.equal(encodes.length, 2, 'one encode per track at the accepted gain');
  assert.deepEqual(
    encodes.map((entry) => encodeInputBase(entry)).sort(),
    ['01.wav', '02.flac'],
  );
  assert.ok(
    encodes.every((entry) => encodeGainDb(entry) === report.encoding.uniformGainDb),
    'report gain matches the volume= argv of every encode',
  );
  assert.ok(
    encodes.every((entry) => entry.args.join(' ').includes('volume=0.0dB')),
    'the encoding argv itself carries 0.0dB',
  );

  assert.deepEqual(snapshotTree(s.sourceDir), sourceBefore, 'source untouched by a successful import');
  assertNoStaging(s.root);
});

test('gainSearchPlan treats measured digital silence (null) as below the ceiling and starts at 0 dB', () => {
  const plan = gainSearchPlan(null);
  assert.equal(plan.startSteps, 0);
  assert.deepEqual(plan.candidates.slice(0, 3), [0, -0.1, -0.2]);
  assert.equal(plan.candidates.at(-1), -12);
});

test('silence and very quiet sources publish at 0 dB gain: null true peaks, low measured bitrates recorded, low-bitrate warnings reported', () => {
  const s = scenario('import-silence-quiet', {
    truePeaks: { '01.wav': null, '02.flac': -73.9 },
    bitrates: { '01.wav': 2109, '02.flac': 220000 },
    encode: { mode: 'ok', overshootDb: 0 },
  });

  const result = withFakeTools(s.tools, () =>
    importAlbum({ sourceDir: s.sourceDir, siteRoot: s.siteRoot, reportsDir: s.reportsDir, log: () => {} }),
  );
  assert.equal(result.report.encoding.uniformGainDb, 0, 'measured silence / -73.9 dBTP quiet must not trigger gain reduction');
  assert.equal(result.report.encoding.gainSearchAttempts, 1);

  const report = readJson(join(s.reportsDir, 'new-album.json'));
  assert.equal(report.tracks[0].source.truePeakDb, null, 'track 01 source silence recorded as null');
  assert.equal(report.tracks[0].output.truePeakDb, null, 'track 01 output silence recorded as null');
  assert.ok(Number.isFinite(report.tracks[1].source.truePeakDb) && report.tracks[1].source.truePeakDb < -70, `track 02 quiet source peak finite via summary (got ${report.tracks[1].source.truePeakDb})`);
  assert.ok(Number.isFinite(report.tracks[1].output.truePeakDb) && report.tracks[1].output.truePeakDb < -70);
  assert.equal(report.tracks[0].output.bitrateBps, 2109, 'silence measured bitrate kept in the report');
  assert.equal(report.tracks[1].output.bitrateBps, 220000, 'quiet-tone measured bitrate kept in the report');
  assert.ok(
    report.warnings.some((warning) => /bitrate/i.test(warning)),
    'low measured bitrates produce a diagnostic warning in the report',
  );
  assert.deepEqual(verifySiteCatalog(s.siteRoot, { reportsDir: s.reportsDir }).errors, []);
  assertNoStaging(s.root);
});

test('source artwork with an embedded ICC profile imports successfully with a warning in the report', () => {
  const s = scenario('import-icc', {
    artworkOverrides: { cover: { iccProfile: true, iccProfileBytes: 564 } },
  });
  const result = withFakeTools(s.tools, () =>
    importAlbum({ sourceDir: s.sourceDir, siteRoot: s.siteRoot, reportsDir: s.reportsDir, log: () => {} }),
  );
  assert.ok(
    result.report.warnings.some((warning) => /cover artwork carries an embedded ICC profile \(564 bytes\)/.test(warning)),
    'embedded ICC profile warning is recorded in the report',
  );
  assert.deepEqual(verifySiteCatalog(s.siteRoot, { reportsDir: s.reportsDir }).errors, []);
  assertNoStaging(s.root);
});

test('gain search: overshooting AAC peaks walk the 0.1 dB grid hottest-first and the report matches the winning argv', () => {
  const s = scenario('import-gain', {
    truePeaks: { '01.wav': -1.5, '02.flac': 0 },
    encode: { mode: 'ok', overshootDb: 0.55 },
  });

  const result = withFakeTools(s.tools, () =>
    importAlbum({ sourceDir: s.sourceDir, siteRoot: s.siteRoot, reportsDir: s.reportsDir, log: () => {} }),
  );
  // Hottest source 0 dBTP -> plan starts at -1.0 dB; encoded peak is
  // gain + 0.55 overshoot, so -1.0..-1.5 fail and -1.6 passes (7 attempts).
  const report = readJson(join(s.reportsDir, 'new-album.json'));
  assert.equal(result.report.encoding.uniformGainDb, -1.6);
  assert.equal(report.encoding.uniformGainDb, -1.6);
  assert.equal(report.encoding.gainSearchAttempts, 7);
  assert.ok(
    report.warnings.some((warning) => /Source master for track 02 peaks at/.test(warning)),
    'the above-ceiling source master is warned about (sourceWarnings behaviour via the report)',
  );

  const hottestGains = encodeInvocations(s.tools)
    .filter((entry) => encodeInputBase(entry) === '02.flac')
    .map((entry) => encodeGainDb(entry));
  assert.equal(hottestGains.length, 7, 'each failing candidate tried the hottest track first and stopped');
  hottestGains.forEach((gain, index) => {
    assert.ok(Math.abs(gain - (-1.0 - index * 0.1)) < 1e-9, `candidate ${index}: ${gain} dB on the 0.1 dB grid`);
  });
  const allEncodes = encodeInvocations(s.tools);
  assert.equal(allEncodes.length, 8, '7 hottest-track trials + the second track at the winning gain');
  assert.ok(
    allEncodes.slice(-2).every((entry) => encodeGainDb(entry) === -1.6),
    'winning candidate encodes every track at the reported gain',
  );
  assertNoStaging(s.root);
});

test('always-hot sources fail bounded with no publication: every grid candidate is tried, site/source stay identical, staging is cleaned', () => {
  const s = scenario('import-hot', {
    truePeaks: { '01.wav': -2, '02.flac': 0 },
    encode: { mode: 'hot', alwaysHotDb: 0 },
  });
  const before = s.snapshots();

  withFakeTools(s.tools, () => {
    assert.throws(
      () => importAlbum({ sourceDir: s.sourceDir, siteRoot: s.siteRoot, reportsDir: s.reportsDir, log: () => {} }),
      /No uniform gain reduction within 0\.\.12 dB/,
    );
  });

  const encodes = encodeInvocations(s.tools);
  // Hottest source 0 dBTP -> candidates -1.0, -1.1, ..., -12.0 (111 gains);
  // each encodes only the hottest track before its decoded peak fails.
  assert.equal(encodes.length, 111);
  assert.ok(encodes.every((entry) => encodeInputBase(entry) === '02.flac'), 'hottest track tried first each time');
  assert.equal(encodeGainDb(encodes.at(-1)), -12.0, 'search stops at the 12 dB cap');

  assertSnapshotsEqual(before, s.snapshots());
  assertNoStaging(s.root);
  assert.equal(existsSync(join(s.siteRoot, 'albums', 'new-album')), false);
  assert.equal(existsSync(join(s.reportsDir, 'new-album.json')), false);
});

test('fake ffmpeg producing garbage or no output still fails the import with full rollback (orchestration never claims success)', () => {
  for (const mode of ['garbage', 'no-output']) {
    const s = scenario(`import-${mode}`, { encode: { mode } });
    const before = s.snapshots();
    withFakeTools(s.tools, () => {
      assert.throws(
        () => importAlbum({ sourceDir: s.sourceDir, siteRoot: s.siteRoot, reportsDir: s.reportsDir, log: () => {} }),
        Error,
        mode,
      );
    });
    assert.ok(encodeInvocations(s.tools).length >= 1, `${mode}: encoding was attempted`);
    assertSnapshotsEqual(before, s.snapshots());
    assertNoStaging(s.root);
  }
});

test('conflicts and --replace misuse are rejected before any tool invocation', () => {
  const conflict = scenario('import-conflict', {
    sourceOverrides: { id: 'existing-1' },
  });
  assert.throws(
    () => importAlbum({ sourceDir: conflict.sourceDir, siteRoot: conflict.siteRoot, reportsDir: conflict.reportsDir, log: () => {} }),
    /Destination conflict for album ID "existing-1"/,
  );

  const missing = scenario('import-replace-missing');
  assert.throws(
    () =>
      importAlbum({
        sourceDir: missing.sourceDir,
        siteRoot: missing.siteRoot,
        reportsDir: missing.reportsDir,
        replace: true,
        log: () => {},
      }),
    /Cannot replace album "new-album"/,
  );
});

function stagingDir(root, id, { title = 'Staged Album', reportAlbumId = id } = {}) {
  const stagingRoot = join(root, 'staging');
  mkdirSync(stagingRoot, { recursive: true });
  const manifest = writePublishedAlbumDir(join(stagingRoot, 'album'), { id, title });
  // Full strict-valid report for the staged album (publishAlbum re-verifies
  // the whole site, including report hashes/sizes, before committing).
  const report = buildValidReport(manifest, join(stagingRoot, 'album'));
  report.albumId = reportAlbumId;
  writeFileSync(join(stagingRoot, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(stagingRoot, 'catalog.json'), `${JSON.stringify({ version: 1, albums: ['existing-1', id] }, null, 2)}\n`);
  return stagingRoot;
}

test('publishAlbum appends a new album and rewrites catalog.json atomically', () => {
  const root = tempRoot('publish-ok');
  const { siteRoot, reportsDir } = writeMinimalSite(root);
  const stagingRoot = stagingDir(root, 'staged-1');

  const verification = publishAlbum({ siteRoot, reportsDir, stagingRoot, albumId: 'staged-1' });
  assert.deepEqual(verification.errors, []);
  assert.deepEqual(verification.albums, ['existing-1', 'staged-1']);
  assert.deepEqual(readJson(join(siteRoot, 'catalog.json')), { version: 1, albums: ['existing-1', 'staged-1'] });
  assert.ok(existsSync(join(siteRoot, 'albums', 'staged-1', 'audio', '01.m4a')));
  assert.ok(existsSync(join(reportsDir, 'staged-1.json')));
  assert.equal(existsSync(join(stagingRoot, 'album')), false, 'staged album was moved, not copied');
});

test('publishAlbum with an injected rename failure at the catalog.json commit restores album/report/catalog byte-identically', () => {
  const root = tempRoot('publish-catalog-fail');
  const { siteRoot, reportsDir } = writeMinimalSite(root);
  const stagingRoot = stagingDir(root, 'staged-1');
  const before = { site: snapshotTree(siteRoot), reports: snapshotTree(reportsDir) };
  const catalogBefore = readFileSync(join(siteRoot, 'catalog.json'));

  const failingRename = (src, dest) => {
    if (String(dest).endsWith('catalog.json')) throw new Error('injected catalog rename failure');
    return renameSync(src, dest);
  };
  assert.throws(
    () => publishAlbum({ siteRoot, reportsDir, stagingRoot, albumId: 'staged-1', rename: failingRename }),
    /injected catalog rename failure/,
  );

  assert.deepEqual(snapshotTree(siteRoot), before.site, 'album moved before the failed commit is rolled back');
  assert.deepEqual(snapshotTree(reportsDir), before.reports);
  assert.ok(readFileSync(join(siteRoot, 'catalog.json')).equals(catalogBefore));
  assert.equal(existsSync(join(siteRoot, 'albums', 'staged-1')), false);
  assert.equal(existsSync(join(reportsDir, 'staged-1.json')), false);
});

test('publishAlbum --replace keeps catalog.json bytes and replaces album+report', () => {
  const root = tempRoot('publish-replace');
  const { siteRoot, reportsDir } = writeMinimalSite(root);
  const stagingRoot = stagingDir(root, 'existing-1', { title: 'Replacement Title' });
  const catalogBefore = readFileSync(join(siteRoot, 'catalog.json'));

  publishAlbum({ siteRoot, reportsDir, stagingRoot, albumId: 'existing-1', replace: true });
  assert.ok(readFileSync(join(siteRoot, 'catalog.json')).equals(catalogBefore), 'replace must not rewrite catalog bytes');
  assert.equal(readJson(join(siteRoot, 'albums', 'existing-1', 'album.json')).title, 'Replacement Title');
  assert.deepEqual(verifySiteCatalog(siteRoot, { reportsDir }).errors, []);
});

test('publishAlbum rolls back a --replace when final catalog verification fails (invalid staged report)', () => {
  const root = tempRoot('publish-verify-fail');
  const { siteRoot, reportsDir } = writeMinimalSite(root);
  const stagingRoot = stagingDir(root, 'existing-1', { title: 'Replacement Title', reportAlbumId: 'wrong-id' });
  const before = { site: snapshotTree(siteRoot), reports: snapshotTree(reportsDir) };

  assert.throws(
    () => publishAlbum({ siteRoot, reportsDir, stagingRoot, albumId: 'existing-1', replace: true }),
    /failed catalog verification/,
  );
  assert.deepEqual(snapshotTree(siteRoot), before.site, 'old album restored');
  assert.deepEqual(snapshotTree(reportsDir), before.reports, 'old report restored');
});

test('publishAlbum --replace: backup cleanup failure after verified commit does not roll back the new release', () => {
  const root = tempRoot('publish-cleanup-fail');
  const { siteRoot, reportsDir } = writeMinimalSite(root);
  const stagingRoot = stagingDir(root, 'existing-1', { title: 'Replacement Title' });
  const catalogBefore = readFileSync(join(siteRoot, 'catalog.json'));

  const failingRemove = (path) => {
    if (String(path).endsWith('previous-report')) {
      throw new Error('injected previous-report cleanup failure');
    }
    return rmSync(path, { recursive: true, force: true });
  };

  let verification;
  assert.doesNotThrow(() => {
    verification = publishAlbum({
      siteRoot,
      reportsDir,
      stagingRoot,
      albumId: 'existing-1',
      replace: true,
      removeSync: failingRemove,
    });
  });
  assert.deepEqual(verification.errors, []);
  assert.equal(
    readJson(join(siteRoot, 'albums', 'existing-1', 'album.json')).title,
    'Replacement Title',
    'the new release stays published; the old release is not restored',
  );
  assert.equal(readJson(join(reportsDir, 'existing-1.json')).albumId, 'existing-1');
  assert.deepEqual(verifySiteCatalog(siteRoot, { reportsDir }).errors, []);
  assert.ok(readFileSync(join(siteRoot, 'catalog.json')).equals(catalogBefore), 'catalog unchanged by replace');
  // Album-backup cleanup ran before the failing report cleanup; the leftover
  // report backup is the caller's staging cleanup responsibility.
  assert.equal(existsSync(join(stagingRoot, 'previous-album')), false);
  assert.ok(existsSync(join(stagingRoot, 'previous-report')), 'leftover backup preserved in staging');
});

test('publishAlbum --replace rollback failure: throws rollbackFailed, preserves staging backups, leaves no new album in site', () => {
  const root = tempRoot('publish-rollback-fail');
  const { siteRoot, reportsDir } = writeMinimalSite(root);
  const stagingRoot = stagingDir(root, 'existing-1', { title: 'Replacement Title' });
  const reportDest = join(reportsDir, 'existing-1.json');
  const reportsBefore = snapshotTree(reportsDir);

  const failingRename = (src, dest) => {
    if (String(src).endsWith('report.json') && String(dest) === reportDest) {
      throw new Error('injected report rename failure');
    }
    if (String(src).endsWith('previous-album')) {
      throw new Error('injected album restore failure');
    }
    return renameSync(src, dest);
  };

  let caught = null;
  try {
    publishAlbum({ siteRoot, reportsDir, stagingRoot, albumId: 'existing-1', replace: true, rename: failingRename });
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, 'publishAlbum must throw when rollback cannot restore the old album');
  assert.match(caught.message, /rollback failed/);
  assert.match(caught.message, /injected report rename failure/);
  assert.ok(caught.message.includes(stagingRoot), 'message includes the preserved staging path');
  assert.equal(caught.rollbackFailed, true);
  assert.equal(caught.stagingRoot, stagingRoot);
  assert.ok(existsSync(join(stagingRoot, 'previous-album', 'album.json')), 'old album backup remains in staging');
  assert.equal(
    readJson(join(stagingRoot, 'previous-album', 'album.json')).title,
    'Existing Album',
    'preserved backup holds the old album content',
  );
  assert.equal(
    existsSync(join(siteRoot, 'albums', 'existing-1')),
    false,
    'new album was removed by rollback and the old album could not be restored into place',
  );
  assert.deepEqual(snapshotTree(reportsDir), reportsBefore, 'old report was restored before the album restore failed');
});

test('--replace import replaces the published album in place and keeps catalog.json byte-identical', () => {
  const s = scenario('import-replace-ok', {
    sourceOverrides: {
      id: 'existing-1',
      title: 'Existing Album Reloaded',
      back: null,
      tracks: [{ number: 1, title: 'Only Track', source: '01.wav' }],
    },
  });
  const catalogBefore = readFileSync(join(s.siteRoot, 'catalog.json'));

  const result = withFakeTools(s.tools, () =>
    importAlbum({ sourceDir: s.sourceDir, siteRoot: s.siteRoot, reportsDir: s.reportsDir, replace: true, log: () => {} }),
  );
  assert.equal(result.albumId, 'existing-1');
  assert.ok(readFileSync(join(s.siteRoot, 'catalog.json')).equals(catalogBefore));
  assert.equal(readJson(join(s.siteRoot, 'albums', 'existing-1', 'album.json')).title, 'Existing Album Reloaded');
  assert.equal(readJson(join(s.reportsDir, 'existing-1.json')).albumId, 'existing-1');
  assert.deepEqual(verifySiteCatalog(s.siteRoot, { reportsDir: s.reportsDir }).errors, []);
  assertNoStaging(s.root);
});

test('--replace import rolls back to the old album/report when publishing fails part-way (injected rename failure)', () => {
  const s = scenario('import-replace-rollback', {
    sourceOverrides: {
      id: 'existing-1',
      title: 'Existing Album Reloaded',
      back: null,
      tracks: [{ number: 1, title: 'Only Track', source: '01.wav' }],
    },
  });
  const before = s.snapshots();
  const reportDest = join(s.reportsDir, 'existing-1.json');
  const failingRename = (src, dest) => {
    if (String(src).endsWith('report.json') && String(dest) === reportDest) {
      throw new Error('injected report rename failure');
    }
    return renameSync(src, dest);
  };

  withFakeTools(s.tools, () => {
    assert.throws(
      () =>
        importAlbum({
          sourceDir: s.sourceDir,
          siteRoot: s.siteRoot,
          reportsDir: s.reportsDir,
          replace: true,
          rename: failingRename,
          log: () => {},
        }),
      /injected report rename failure/,
    );
  });

  assertSnapshotsEqual(before, s.snapshots());
  assertNoStaging(s.root);
  assert.equal(
    readJson(join(s.siteRoot, 'albums', 'existing-1', 'album.json')).title,
    'Existing Album',
    'the previously published album is back in place',
  );
});

test('--replace import rollback failure preserves staging for recovery and leaves the source untouched', () => {
  const s = scenario('import-replace-rollback-fail', {
    sourceOverrides: {
      id: 'existing-1',
      title: 'Existing Album Reloaded',
      back: null,
      tracks: [{ number: 1, title: 'Only Track', source: '01.wav' }],
    },
  });
  const sourceBefore = snapshotTree(s.sourceDir);
  const reportDest = join(s.reportsDir, 'existing-1.json');
  const failingRename = (src, dest) => {
    if (String(src).endsWith('report.json') && String(dest) === reportDest) {
      throw new Error('injected report rename failure');
    }
    if (String(src).endsWith('previous-album')) {
      throw new Error('injected album restore failure');
    }
    return renameSync(src, dest);
  };

  let caught = null;
  withFakeTools(s.tools, () => {
    try {
      importAlbum({
        sourceDir: s.sourceDir,
        siteRoot: s.siteRoot,
        reportsDir: s.reportsDir,
        replace: true,
        rename: failingRename,
        log: () => {},
      });
    } catch (error) {
      caught = error;
    }
  });

  assert.ok(caught, 'importAlbum must throw when publish rollback fails');
  assert.equal(caught.rollbackFailed, true);
  assert.ok(caught.stagingRoot, 'error carries the preserved stagingRoot');
  assert.match(caught.message, /rollback failed/);
  assert.ok(caught.message.includes(caught.stagingRoot), 'message includes the staging path');
  assert.ok(caught.message.includes('.staging'), 'message names the .staging directory');
  assert.ok(existsSync(caught.stagingRoot), 'stagingRoot still exists after the throw (finally preserved it)');
  assert.equal(
    readJson(join(caught.stagingRoot, 'previous-album', 'album.json')).title,
    'Existing Album',
    'preserved previous-album backup holds the old album for manual recovery',
  );
  assert.equal(
    existsSync(join(s.siteRoot, 'albums', 'existing-1')),
    false,
    'new album is not left published when rollback fails',
  );
  assert.deepEqual(snapshotTree(s.sourceDir), sourceBefore, 'source untouched by the failed rollback import');
  // Deliberately no manual staging cleanup here: the temp root removal in
  // after() disposes of the preserved staging tree.
});
