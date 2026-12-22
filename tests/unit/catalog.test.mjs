// tools/catalog.mjs + tools/verify-catalog.mjs contracts: strict published
// and source manifest schemas, safe relative paths, real release dates,
// publication-size limits, symlink-safe source loading, and whole-site
// verification of the real tree plus synthetic temp sites. No FFmpeg.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  checkPublicationSize,
  isSafeRelativePath,
  isValidAlbumId,
  isValidReleaseDate,
  loadSourceAlbum,
  PUBLICATION_LIMITS,
  sha256File,
  validateCatalogDocument,
  validatePublishedAlbumManifest,
  validateSourceManifest,
} from '../../tools/catalog.mjs';
import { validateAlbumReport, verifyAlbumDirectory, verifySiteCatalog } from '../../tools/verify-catalog.mjs';
import {
  buildValidReport,
  makeMp4Bytes,
  makeWebpBytes,
  writeMinimalSite,
  writePublishedAlbumDir,
  writeSourceAlbum,
} from './test-helpers.mjs';

const SITE_ROOT = resolve(fileURLToPath(new URL('../../site', import.meta.url)));
const published = JSON.parse(readFileSync(join(SITE_ROOT, 'albums', '19-22', 'album.json'), 'utf8'));

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(label) {
  const dir = mkdtempSync(join(tmpdir(), `ousgroup-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function validSourceManifest() {
  return {
    version: 1,
    id: 'test-album',
    title: 'Test Łódź',
    artist: 'Test Œuvre',
    releaseDate: '2024-02-29',
    credits: [{ role: 'Producer', name: 'Pat' }],
    artwork: {
      cover: { source: 'art/cover.png', alt: 'Cover alt', credits: 'Cover Person' },
      back: { source: 'back.jpg' },
    },
    tracks: [
      { number: 1, title: 'One', source: 'audio/one.wav' },
      { number: 2, title: 'Two', source: 'audio/two.flac', bonus: true },
    ],
  };
}

test('the real published manifest and catalog validate cleanly', () => {
  assert.deepEqual(validatePublishedAlbumManifest(clone(published)), []);
  assert.deepEqual(validateCatalogDocument({ version: 1, albums: ['19-22'] }), []);
  assert.deepEqual(validateSourceManifest(validSourceManifest()), []);
});

test('validateCatalogDocument rejects wrong version, empty/duplicate/invalid ids and unknown keys', () => {
  const cases = [
    [{ version: 2, albums: ['a'] }, /version must be 1/],
    [{ albums: ['a'] }, /version must be 1/],
    [{ version: 1, albums: [] }, /non-empty array/],
    [{ version: 1, albums: 'a' }, /non-empty array/],
    [{ version: 1, albums: ['a', 'a'] }, /duplicate album ID/i],
    [{ version: 1, albums: ['Bad_Id'] }, /filesystem-safe album ID/],
    [{ version: 1, albums: ['-bad'] }, /filesystem-safe album ID/],
    [{ version: 1, albums: ['ok'], extra: true }, /extra is not part of the album metadata contract/],
    [null, /must contain a JSON object/],
    [[], /must contain a JSON object/],
  ];
  for (const [doc, pattern] of cases) {
    assert.match(validateCatalogDocument(doc).join('; '), pattern, JSON.stringify(doc));
  }
  assert.equal(isValidAlbumId('a-1-b'), true);
  assert.equal(isValidAlbumId('ABC'), false);
  assert.equal(isValidAlbumId('a'.repeat(65)), false);
});

test('validatePublishedAlbumManifest enforces audioStandard, strict keys, sequential numbering, canonical srcs and artwork rules', () => {
  const mutations = [
    ['missing audioStandard', (m) => { delete m.audioStandard; }, /audioStandard must be 1/],
    ['wrong audioStandard', (m) => { m.audioStandard = 2; }, /audioStandard must be 1/],
    ['unknown top-level key', (m) => { m.masteredBy = 'X'; }, /masteredBy is not part of/],
    ['unknown track key', (m) => { m.tracks[0].bitrate = 256; }, /bitrate is not part of/],
    ['non-sequential track number', (m) => { m.tracks[1].number = 3; m.tracks[1].src = 'audio/03.m4a'; }, /sequentially 1\.\.N/],
    ['duplicate track number', (m) => { m.tracks[1].number = 1; m.tracks[1].src = 'audio/01.m4a'; }, /duplicate track number 1/],
    ['wrong track src', (m) => { m.tracks[0].src = 'audio/track1.m4a'; }, /src must be "audio\/01\.m4a"/],
    ['zero duration', (m) => { m.tracks[0].duration = 0; }, /duration must be a finite number/],
    ['empty title', (m) => { m.tracks[0].title = ' '; }, /must be a non-empty string/],
    ['cover src not canonical', (m) => { m.artwork.cover.src = 'artwork/front.webp'; }, /src must be "artwork\/cover\.webp"/],
    ['cover without alt', (m) => { delete m.artwork.cover.alt; }, /alt must be a non-empty string/],
    ['variant not smaller than main', (m) => { m.artwork.cover.variants[0].width = 960; }, /smaller than the main cover/],
    ['variant duplicating main src', (m) => { m.artwork.cover.variants[0].src = 'artwork/cover.webp'; }, /duplicates another artwork/],
    ['cover longest side over 1200', (m) => { m.artwork.cover.width = 1201; }, /must not exceed 1200 px on its longest side \(got 1201 px\)/],
    ['back longest side over 1920', (m) => { m.artwork.back = { src: 'artwork/back.webp', width: 1921, height: 1000 }; }, /must not exceed 1920 px on its longest side \(got 1921 px\)/],
    ['variant width outside allowed set', (m) => { m.artwork.cover.variants[0].width = 129; m.artwork.cover.variants[0].src = 'artwork/cover-129.webp'; }, /width must be one of 128, 320, 640/],
    ['variant src not canonical for its width', (m) => { m.artwork.cover.variants[0].src = 'artwork/cover-small.webp'; }, /src must be "artwork\/cover-128\.webp"/],
    ['bad credits shape', (m) => { m.credits = [{ role: 'X' }]; }, /name must be a non-empty string/],
    ['unknown artwork key', (m) => { m.artwork.thumbnail = {}; }, /thumbnail is not part of/],
  ];
  for (const [label, mutate, pattern] of mutations) {
    const manifest = clone(published);
    mutate(manifest);
    assert.match(validatePublishedAlbumManifest(manifest).join('; '), pattern, label);
  }

  // Boundary values at the caps and canonical variant widths are accepted.
  const atCaps = clone(published);
  atCaps.artwork.cover.width = 1200;
  atCaps.artwork.cover.height = 1200;
  atCaps.artwork.back = { src: 'artwork/back.webp', width: 1920, height: 1080 };
  assert.deepEqual(validatePublishedAlbumManifest(atCaps), [], 'cover 1200 / back 1920 longest sides are allowed');
});

test('validateSourceManifest requires source paths (not published src/duration/audioStandard) and accepts optional back artwork/credits', () => {
  const manifest = validSourceManifest();
  assert.deepEqual(validateSourceManifest(manifest), []);

  const withPublishedTrack = clone(manifest);
  withPublishedTrack.tracks[0] = { number: 1, title: 'One', src: 'audio/01.m4a', duration: 2 };
  assert.match(validateSourceManifest(withPublishedTrack).join('; '), /src is not part of|source must be a safe relative path/);

  const withAudioStandard = clone(manifest);
  withAudioStandard.audioStandard = 1;
  assert.match(validateSourceManifest(withAudioStandard).join('; '), /audioStandard is not part of/);

  const badExtension = clone(manifest);
  badExtension.tracks[0].source = 'audio/one.mp3';
  // Schema layer allows any safe relative source path; the codec/container
  // match is enforced by validateLosslessSource against actual probing
  // (covered in verify-audio.test.mjs). The manifest layer must still
  // reject unsafe paths and duplicate mappings:
  assert.deepEqual(validateSourceManifest(badExtension), []);
  const duplicate = clone(manifest);
  duplicate.tracks[1].source = duplicate.tracks[0].source;
  assert.match(validateSourceManifest(duplicate).join('; '), /duplicates another track source/);

  const publishedCover = clone(manifest);
  publishedCover.artwork.cover = { src: 'artwork/cover.webp', width: 10, height: 10, alt: 'x' };
  assert.match(
    validateSourceManifest(publishedCover).join('; '),
    /source must be a safe relative path|src is not part of/,
  );

  const badArtworkExtension = clone(manifest);
  badArtworkExtension.artwork.cover.source = 'art/cover.gif';
  assert.match(validateSourceManifest(badArtworkExtension).join('; '), /must use one of/);
});

test('isSafeRelativePath accepts contained relative paths and rejects traversal, absolute, scheme, backslash and query forms', () => {
  for (const ok of ['audio/01.m4a', 'artwork/cover.webp', 'a.wav', 'sub/dir/file.flac']) {
    assert.equal(isSafeRelativePath(ok), true, ok);
  }
  for (const bad of ['', '../x.wav', 'a/../b.wav', '/abs.wav', 'a//b.wav', 'a/./b.wav', 'a\\b.wav', 'https://x/y.wav', 'a.wav?x=1', 'a.wav#frag', '~x.wav', 'C:/x.wav', './a.wav']) {
    assert.equal(isSafeRelativePath(bad), false, JSON.stringify(bad));
  }
});

test('isValidReleaseDate accepts YYYY and real calendar dates only', () => {
  for (const ok of ['2026', '1000', '9999', '2024-02-29', '2023-01-31']) {
    assert.equal(isValidReleaseDate(ok), true, ok);
  }
  for (const bad of ['26', '2026-13-01', '2023-02-29', '2026-02-30', '2026-1-1', 'abcd', '', 2026, null]) {
    assert.equal(isValidReleaseDate(bad), false, String(bad));
  }
  // And the manifest validator surfaces it:
  const manifest = clone(published);
  manifest.releaseDate = '2023-02-29';
  assert.match(validatePublishedAlbumManifest(manifest).join('; '), /releaseDate must be YYYY/);
});

test('checkPublicationSize pins the 800 MB/1 GB site and 50/100 MiB per-file thresholds', () => {
  assert.deepEqual(PUBLICATION_LIMITS.siteWarningBytes, 800_000_000);
  assert.deepEqual(PUBLICATION_LIMITS.siteMaxBytes, 1_000_000_000);
  assert.deepEqual(PUBLICATION_LIMITS.fileWarningBytes, 50 * 1024 * 1024);
  assert.deepEqual(PUBLICATION_LIMITS.fileMaxBytes, 100 * 1024 * 1024);

  const at = (total, files = []) => checkPublicationSize(total, files);
  assert.deepEqual(at(PUBLICATION_LIMITS.siteWarningBytes - 1), { errors: [], warnings: [] });
  assert.equal(at(PUBLICATION_LIMITS.siteWarningBytes).warnings.length, 1);
  assert.equal(at(PUBLICATION_LIMITS.siteWarningBytes).errors.length, 0);
  assert.equal(at(PUBLICATION_LIMITS.siteMaxBytes).errors.length, 0, 'exactly 1 GB is not over the limit');
  assert.match(at(PUBLICATION_LIMITS.siteMaxBytes + 1).errors.join('; '), /exceeds the GitHub Pages 1 GB/);

  const file = (bytes) => ({ path: 'site/x.bin', bytes });
  assert.deepEqual(at(0, [file(PUBLICATION_LIMITS.fileWarningBytes - 1)]), { errors: [], warnings: [] });
  assert.equal(at(0, [file(PUBLICATION_LIMITS.fileWarningBytes)]).warnings.length, 1);
  assert.equal(at(0, [file(PUBLICATION_LIMITS.fileMaxBytes)]).errors.length, 0);
  assert.match(at(0, [file(PUBLICATION_LIMITS.fileMaxBytes + 1)]).errors.join('; '), /100 MiB/);
  assert.match(at(NaN).errors.join('; '), /size is invalid/);
});

test('loadSourceAlbum resolves contained sources and rejects a symlink track source', () => {
  const root = tempDir('source-load');
  const sourceDir = join(root, 'album');
  const manifest = validSourceManifest();
  // writeSourceAlbum defaults differ; build this manifest's exact layout.
  mkdirSync(join(sourceDir, 'art'), { recursive: true });
  mkdirSync(join(sourceDir, 'audio'), { recursive: true });
  writeFileSync(join(sourceDir, 'album.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const rel of ['art/cover.png', 'back.jpg', 'audio/one.wav', 'audio/two.flac']) {
    writeFileSync(join(sourceDir, ...rel.split('/')), `bytes of ${rel}`);
  }

  const loaded = loadSourceAlbum(sourceDir);
  assert.equal(loaded.manifest.id, 'test-album');
  assert.equal(loaded.tracks.length, 2);
  assert.ok(loaded.tracks[0].sourcePath.endsWith(join('audio', 'one.wav')));
  assert.ok(loaded.artwork.cover.sourcePath.endsWith(join('art', 'cover.png')));
  assert.ok(loaded.artwork.back.sourcePath.endsWith('back.jpg'));

  // Replace one track file with a symlink to a real file inside the source:
  // containment must reject the symlink component itself.
  const outside = join(root, 'outside.wav');
  writeFileSync(outside, 'outside bytes');
  rmSync(join(sourceDir, 'audio', 'one.wav'));
  symlinkSync(outside, join(sourceDir, 'audio', 'one.wav'));
  assert.throws(() => loadSourceAlbum(sourceDir), /must not traverse a symbolic link/);
});

test('loadSourceAlbum rejects duplicate track source mappings at manifest validation', () => {
  const root = tempDir('source-dupe');
  const sourceDir = join(root, 'album');
  const manifest = validSourceManifest();
  manifest.tracks[1].source = manifest.tracks[0].source;
  writeSourceAlbum(sourceDir, {
    id: manifest.id,
    title: manifest.title,
    artist: manifest.artist,
    tracks: manifest.tracks,
  });
  assert.throws(() => loadSourceAlbum(sourceDir), /duplicates another track source/);
});

test('sha256File matches a known digest', () => {
  const root = tempDir('sha');
  const file = join(root, 'hello.txt');
  writeFileSync(file, 'hello world');
  // NOTE: the digest literal supplied in the follow-up was only 61 hex
  // chars (verified by regex length check), so it cannot be a SHA-256
  // digest; assert against the stdlib digest + 64-hex format instead.
  assert.match(sha256File(file), /^[0-9a-f]{64}$/);
  assert.equal(sha256File(file), createHash('sha256').update('hello world').digest('hex'));
});

test('verifySiteCatalog passes on the real repository tree and verifyAlbumDirectory on 19-22', () => {
  const albumResult = verifyAlbumDirectory(join(SITE_ROOT, 'albums', '19-22'), '19-22');
  assert.deepEqual(albumResult.errors, []);
  assert.equal(albumResult.album.id, '19-22');

  const siteResult = verifySiteCatalog(SITE_ROOT);
  assert.deepEqual(siteResult.errors, []);
  // Compare against the actual catalog order (routine imports append albums;
  // never pin the production catalog to exactly ["19-22"] here).
  const actualCatalog = JSON.parse(readFileSync(join(SITE_ROOT, 'catalog.json'), 'utf8'));
  assert.deepEqual(siteResult.albums, actualCatalog.albums);
  assert.ok(siteResult.albums.includes('19-22'), '19-22 remains published');
  assert.ok(siteResult.totalBytes > 0);
  assert.ok(siteResult.fileCount >= 6 + 1 + 10 + 4, 'root files + manifest + tracks + artwork are counted');

  // The migrated 19-22 report must satisfy the strict report contract too.
  const report19 = JSON.parse(readFileSync(join(SITE_ROOT, '..', 'reports', '19-22.json'), 'utf8'));
  assert.deepEqual(
    validateAlbumReport(report19, published, join(SITE_ROOT, 'albums', '19-22'), 'reports/19-22.json'),
    [],
  );
});

test('verifySiteCatalog on a synthetic site detects unexpected files, legacy assets, missing reports and dimension mismatches', () => {
  const root = tempDir('site-verify');
  const { siteRoot, reportsDir, albumDir } = writeMinimalSite(root);
  assert.deepEqual(verifySiteCatalog(siteRoot, { reportsDir }).errors, [], 'minimal site passes');

  // Unexpected published file.
  writeFileSync(join(siteRoot, 'extra.txt'), 'junk');
  let result = verifySiteCatalog(siteRoot, { reportsDir });
  assert.match(result.errors.join('\n'), /extra\.txt: unexpected published file/);
  rmSync(join(siteRoot, 'extra.txt'));

  // Legacy/master audio inside the album directory.
  writeFileSync(join(albumDir, 'audio', '01.mp3'), 'junk');
  result = verifySiteCatalog(siteRoot, { reportsDir });
  assert.match(result.errors.join('\n'), /01\.mp3: unexpected legacy\/master audio asset/);
  rmSync(join(albumDir, 'audio', '01.mp3'));

  // Hidden staging file is an unexpected published file, never silently OK.
  writeFileSync(join(siteRoot, '.staging-junk'), 'junk');
  result = verifySiteCatalog(siteRoot, { reportsDir });
  assert.match(result.errors.join('\n'), /unexpected published file/);
  rmSync(join(siteRoot, '.staging-junk'));

  // Missing report fails by default and passes when reports are not checked.
  rmSync(join(reportsDir, 'existing-1.json'));
  result = verifySiteCatalog(siteRoot, { reportsDir });
  assert.match(result.errors.join('\n'), /reports\/existing-1\.json/);
  assert.deepEqual(verifySiteCatalog(siteRoot, { reportsDir, checkReports: false }).errors, []);

  // WebP dimension mismatch against metadata.
  writeFileSync(join(albumDir, 'artwork', 'cover.webp'), makeWebpBytes(32, 32));
  result = verifySiteCatalog(siteRoot, { reportsDir, checkReports: false });
  assert.match(result.errors.join('\n'), /WebP dimensions 32x32 do not match metadata 64x64/);

  // MP4 without an mp4a sample entry fails the album integrity check.
  writeFileSync(join(albumDir, 'artwork', 'cover.webp'), makeWebpBytes(64, 64));
  writeFileSync(join(albumDir, 'audio', '01.m4a'), makeMp4Bytes(2, { includeMp4a: false }));
  result = verifySiteCatalog(siteRoot, { reportsDir, checkReports: false });
  assert.match(result.errors.join('\n'), /no mp4a sample entry/);
});

test('validateAlbumReport enforces the full report contract (placeholder, wrong hashes/sizes/totals rejected)', () => {
  const root = tempDir('strict-report');
  const { siteRoot, reportsDir, albumDir, manifest } = writeMinimalSite(root);
  assert.deepEqual(verifySiteCatalog(siteRoot, { reportsDir }).errors, [], 'valid full report passes');
  const reportPath = join(reportsDir, 'existing-1.json');
  const valid = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.deepEqual(validateAlbumReport(clone(valid), manifest, albumDir, 'reports/existing-1.json'), []);

  const mutations = [
    ['placeholder report', () => ({ albumId: 'existing-1', audioStandardVersion: 1, tracks: [{}] }), /toolVersions must record/],
    ['missing toolVersions', (r) => { delete r.toolVersions; }, /toolVersions must record/],
    ['missing uniform gain', (r) => { delete r.encoding.uniformGainDb; }, /uniformGainDb/],
    ['wrong output sha256', (r) => { r.tracks[0].output.sha256 = '0'.repeat(64); }, /output\.sha256 does not match the published audio file/],
    ['non-hex output sha256', (r) => { r.tracks[0].output.sha256 = 'xyz'; }, /output\.sha256 must be a 64-char/],
    ['wrong output sizeBytes', (r) => { r.tracks[0].output.sizeBytes += 1; }, /output\.sizeBytes \(\d+\) does not match published file/],
    ['wrong totals outputBytes', (r) => { r.totals.outputBytes += 1; }, /totals\.outputBytes must equal/],
    ['artwork mismatch', (r) => { r.artwork.cover.width = 65; }, /artwork must match album\.json artwork exactly/],
    ['verification not passed', (r) => { r.verification.passed = false; }, /verification must record passed=true/],
    ['track verificationPassed false', (r) => { r.tracks[0].verificationPassed = false; }, /verificationPassed must be true/],
    ['source mono', (r) => { r.tracks[0].source.channels = 1; }, /source\.channels must be 2/],
    ['source bad sha256', (r) => { r.tracks[0].source.sha256 = 'nope'; }, /source\.sha256 must be a 64-char/],
    ['wrong maxMeasuredBitrateBps', (r) => { r.encoding.maxMeasuredBitrateBps = 281000; }, /maxMeasuredBitrateBps/],
    ['wrong lowBitrateWarningThresholdBps', (r) => { r.encoding.lowBitrateWarningThresholdBps = 239000; }, /lowBitrateWarningThresholdBps/],
    ['no bitrate policy representation', (r) => { delete r.encoding.maxMeasuredBitrateBps; delete r.encoding.lowBitrateWarningThresholdBps; }, /maxMeasuredBitrateBps|bitrateRangeBps/],
    ['missing maxMeasuredBitrateBps only', (r) => { delete r.encoding.maxMeasuredBitrateBps; }, /maxMeasuredBitrateBps/],
    ['missing lowBitrateWarningThresholdBps only', (r) => { delete r.encoding.lowBitrateWarningThresholdBps; }, /lowBitrateWarningThresholdBps/],
    ['wrong legacy bitrateRangeBps', (r) => { delete r.encoding.maxMeasuredBitrateBps; delete r.encoding.lowBitrateWarningThresholdBps; r.encoding.bitrateRangeBps = [240000, 281000]; }, /bitrateRangeBps/],
    ['fastStart false', (r) => { r.encoding.fastStart = false; }, /fastStart must be true/],
    ['missing metadataTags', (r) => { delete r.encoding.metadataTags; }, /metadataTags must list artist, album, track, title/],
    ['extra metadataTags', (r) => { r.encoding.metadataTags = [...r.encoding.metadataTags, 'extra']; }, /metadataTags must list artist, album, track, title/],
    ['source container mismatched to codec', (r) => { r.tracks[0].source.container = 'flac'; }, /source\.container must be "wav" for pcm_s16le/],
  ];
  for (const [label, mutate, pattern] of mutations) {
    const report = clone(valid);
    const mutated = mutate(report) ?? report;
    const errors = validateAlbumReport(mutated, manifest, albumDir, 'reports/existing-1.json');
    assert.match(errors.join('; '), pattern, label);
  }

  // The same wrong-sha report is rejected at whole-site level too.
  const wrongSha = clone(valid);
  wrongSha.tracks[0].output.sha256 = '0'.repeat(64);
  writeFileSync(reportPath, `${JSON.stringify(wrongSha, null, 2)}\n`);
  assert.match(
    verifySiteCatalog(siteRoot, { reportsDir }).errors.join('\n'),
    /output\.sha256 does not match the published audio file/,
  );
});

test('validateAlbumReport corrected policy: low measured bitrates and null (silence) true peaks pass, invalid/missing/above-ceiling values fail; legacy and new encoding representations both accepted', () => {
  const root = tempDir('report-policy');
  const { reportsDir, albumDir, manifest } = writeMinimalSite(root);
  const valid = JSON.parse(readFileSync(join(reportsDir, 'existing-1.json'), 'utf8'));
  const check = (mutate) => {
    const report = clone(valid);
    mutate(report);
    return validateAlbumReport(report, manifest, albumDir, 'reports/existing-1.json');
  };

  assert.deepEqual(check(() => {}), [], 'new representation from buildValidReport');
  assert.deepEqual(
    check((r) => {
      delete r.encoding.maxMeasuredBitrateBps;
      delete r.encoding.lowBitrateWarningThresholdBps;
      r.encoding.bitrateRangeBps = [240000, 280000];
    }),
    [],
    'exact legacy representation (as in reports/19-22.json) still passes',
  );

  for (const bitrate of [2109, 220000, 239999, 240000, 280000]) {
    assert.deepEqual(check((r) => { r.tracks[0].output.bitrateBps = bitrate; }), [], `${bitrate} b/s measured`);
  }
  for (const [label, value] of [['zero', 0], ['negative', -1], ['above ceiling', 280001], ['NaN', NaN], ['string', '256000'], ['null', null]]) {
    assert.match(check((r) => { r.tracks[0].output.bitrateBps = value; }).join('; '), /bitrateBps/, label);
  }
  assert.match(check((r) => { delete r.tracks[0].output.bitrateBps; }).join('; '), /bitrateBps/, 'missing bitrateBps');

  assert.deepEqual(check((r) => { r.tracks[0].output.truePeakDb = null; }), [], 'output null = measured digital silence');
  assert.deepEqual(check((r) => { r.tracks[0].source.truePeakDb = null; }), [], 'source null = measured digital silence');
  assert.deepEqual(check((r) => { r.tracks[0].source.truePeakDb = 4.2; }), [], 'hot source peaks are warned about, not rejected');
  assert.deepEqual(check((r) => { r.tracks[0].output.truePeakDb = -1.0; }), []);
  for (const [label, value] of [['above ceiling', -0.99], ['NaN', NaN], ['string', '-3'], ['undefined', undefined]]) {
    assert.match(check((r) => { r.tracks[0].output.truePeakDb = value; }).join('; '), /truePeakDb/, `output ${label}`);
  }
  assert.deepEqual(check((r) => { r.tracks[0].source.truePeakDb = -0.99; }), [], 'source finite peak above the output ceiling passes');
  for (const [label, value] of [['NaN', NaN], ['string', '-3'], ['undefined', undefined]]) {
    assert.match(check((r) => { r.tracks[0].source.truePeakDb = value; }).join('; '), /truePeakDb/, `source ${label}`);
  }
  assert.match(check((r) => { delete r.tracks[0].output.truePeakDb; }).join('; '), /truePeakDb/, 'missing output truePeakDb is not silence');
  assert.match(check((r) => { delete r.tracks[0].source.truePeakDb; }).join('; '), /truePeakDb/, 'missing source truePeakDb is not silence');
});

test('verifySiteCatalog passes a temp site with two valid albums in catalog order', () => {
  const root = tempDir('site-two-albums');
  const { siteRoot, reportsDir } = writeMinimalSite(root, { albumId: 'album-one' });
  const secondDir = join(siteRoot, 'albums', 'album-two');
  const secondManifest = writePublishedAlbumDir(secondDir, { id: 'album-two', title: 'Second Album', trackCount: 2 });
  writeFileSync(
    join(reportsDir, 'album-two.json'),
    `${JSON.stringify(buildValidReport(secondManifest, secondDir), null, 2)}\n`,
  );
  writeFileSync(join(siteRoot, 'catalog.json'), `${JSON.stringify({ version: 1, albums: ['album-one', 'album-two'] }, null, 2)}\n`);

  const result = verifySiteCatalog(siteRoot, { reportsDir });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.albums, ['album-one', 'album-two']);
});

test('verifySiteCatalog rejects a temp album whose cover WebP matches oversized metadata (longest side > 1200)', () => {
  const root = tempDir('site-oversized-cover');
  const { siteRoot, reportsDir, albumDir, manifest } = writeMinimalSite(root);
  const oversized = clone(manifest);
  oversized.artwork.cover.width = 1201;
  oversized.artwork.cover.height = 1201;
  writeFileSync(join(albumDir, 'album.json'), `${JSON.stringify(oversized, null, 2)}\n`);
  writeFileSync(join(albumDir, 'artwork', 'cover.webp'), makeWebpBytes(1201, 1201));

  const result = verifySiteCatalog(siteRoot, { reportsDir, checkReports: false });
  assert.match(result.errors.join('\n'), /must not exceed 1200 px on its longest side \(got 1201 px\)/);
});

test('validateAlbumReport rejects a traversal track src without reading the outside sentinel file', () => {
  const root = tempDir('report-traversal');
  const { reportsDir, albumDir, manifest } = writeMinimalSite(root);
  const valid = JSON.parse(readFileSync(join(reportsDir, 'existing-1.json'), 'utf8'));

  // Sentinel OUTSIDE the album dir, reached from it via ../../sentinel.m4a,
  // with bytes that differ from the published track (3 s padding). A
  // validator that followed the traversal would stat/hash the sentinel,
  // find the report output below matching it exactly, and report no error.
  const sentinelPath = join(root, 'site', 'sentinel.m4a');
  const sentinelBytes = makeMp4Bytes(3);
  writeFileSync(sentinelPath, sentinelBytes);

  const traversalSrc = '../../sentinel.m4a';
  const badAlbum = clone(manifest);
  badAlbum.tracks[0].src = traversalSrc;
  const report = clone(valid);
  report.tracks[0].src = traversalSrc;
  report.tracks[0].output.sizeBytes = sentinelBytes.length;
  report.tracks[0].output.sha256 = sha256File(sentinelPath);
  report.totals.outputBytes = sentinelBytes.length;

  const errors = validateAlbumReport(report, badAlbum, albumDir, 'reports/existing-1.json');
  assert.match(errors.join('; '), /tracks\[0\]: album track src is not a safe relative path/);
  assert.doesNotMatch(
    errors.join('; '),
    /does not match published file|does not match the published audio file/,
    'the sentinel must not be stat/hash-checked as the published output',
  );
});

test('validateAlbumReport guards invalid album/tracks without throwing', () => {
  const root = tempDir('report-invalid-album');
  const { reportsDir, albumDir, manifest } = writeMinimalSite(root);
  const valid = JSON.parse(readFileSync(join(reportsDir, 'existing-1.json'), 'utf8'));

  const cases = [
    [null, /album metadata is invalid/],
    [[], /album metadata is invalid/],
    [{ ...clone(manifest), tracks: undefined }, /album tracks are invalid/],
    [{ ...clone(manifest), tracks: {} }, /album tracks are invalid/],
    [{ ...clone(manifest), tracks: [null] }, /album manifest track 1 is invalid/],
  ];
  for (const [badAlbum, pattern] of cases) {
    let errors;
    assert.doesNotThrow(() => {
      errors = validateAlbumReport(clone(valid), badAlbum, albumDir, 'reports/existing-1.json');
    });
    assert.match(errors.join('; '), pattern, JSON.stringify(badAlbum?.tracks ?? badAlbum));
  }
});

test('verifySiteCatalog reports errors without throwing for traversal track src and invalid tracks', () => {
  // Traversal track src in album.json, with a report crafted to match the
  // outside sentinel's size/hash: path errors, no crash, no sentinel read
  // as published audio.
  {
    const root = tempDir('site-traversal');
    const { siteRoot, reportsDir, albumDir, manifest } = writeMinimalSite(root);
    const sentinelPath = join(siteRoot, 'sentinel.m4a');
    const sentinelBytes = makeMp4Bytes(3);
    writeFileSync(sentinelPath, sentinelBytes);
    const badAlbum = clone(manifest);
    badAlbum.tracks[0].src = '../../sentinel.m4a';
    writeFileSync(join(albumDir, 'album.json'), `${JSON.stringify(badAlbum, null, 2)}\n`);
    const report = JSON.parse(readFileSync(join(reportsDir, 'existing-1.json'), 'utf8'));
    report.tracks[0].src = '../../sentinel.m4a';
    report.tracks[0].output.sizeBytes = sentinelBytes.length;
    report.tracks[0].output.sha256 = sha256File(sentinelPath);
    report.totals.outputBytes = sentinelBytes.length;
    writeFileSync(join(reportsDir, 'existing-1.json'), `${JSON.stringify(report, null, 2)}\n`);

    let result;
    assert.doesNotThrow(() => {
      result = verifySiteCatalog(siteRoot, { reportsDir });
    });
    assert.ok(result.errors.length > 0, 'traversal album must produce errors');
    assert.match(result.errors.join('\n'), /tracks\[0\]\.src/);
  }

  // Missing / non-array tracks in album.json.
  for (const mutate of [
    (m) => { delete m.tracks; },
    (m) => { m.tracks = {}; },
  ]) {
    const root = tempDir('site-invalid-tracks');
    const { siteRoot, reportsDir, albumDir, manifest } = writeMinimalSite(root);
    const badAlbum = clone(manifest);
    mutate(badAlbum);
    writeFileSync(join(albumDir, 'album.json'), `${JSON.stringify(badAlbum, null, 2)}\n`);

    let result;
    assert.doesNotThrow(() => {
      result = verifySiteCatalog(siteRoot, { reportsDir });
    });
    assert.ok(result.errors.length > 0, 'invalid tracks must produce errors');
    assert.match(result.errors.join('\n'), /tracks/);
  }
});

test('verifySiteCatalog/verifyAlbumDirectory return collected errors (no throw) for malformed, missing, or symlinked album.json', () => {
  const cases = [
    [
      'malformed JSON',
      ({ albumDir }) => {
        writeFileSync(join(albumDir, 'album.json'), '{ not json\n');
      },
      /album\.json: album\.json is not valid JSON/,
    ],
    [
      'missing manifest',
      ({ albumDir }) => {
        rmSync(join(albumDir, 'album.json'));
      },
      /album\.json: album\.json not found/,
    ],
    [
      'symlinked manifest',
      ({ root, albumDir, manifest }) => {
        const external = join(root, 'external-album.json');
        writeFileSync(external, `${JSON.stringify(manifest, null, 2)}\n`);
        rmSync(join(albumDir, 'album.json'));
        symlinkSync(external, join(albumDir, 'album.json'));
      },
      /album\.json: album\.json must not be a symbolic link/,
    ],
  ];

  for (const [label, mutate, pattern] of cases) {
    const root = tempDir('site-bad-manifest');
    const { siteRoot, reportsDir, albumDir, manifest } = writeMinimalSite(root);
    mutate({ root, albumDir, manifest });

    const dirResult = verifyAlbumDirectory(albumDir, 'existing-1');
    assert.equal(dirResult.manifestValid, false, `${label}: manifestValid is false`);
    assert.match(dirResult.errors.join('\n'), pattern, label);

    let result;
    assert.doesNotThrow(() => {
      result = verifySiteCatalog(siteRoot, { reportsDir });
    }, label);
    assert.ok(result.errors.length > 0, `${label}: site verification reports errors`);
    assert.match(result.errors.join('\n'), pattern, label);
  }
});
