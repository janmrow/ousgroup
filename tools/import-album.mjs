// Standard album import: validate a source album directory, encode canonical
// AAC-LC/M4A audio with bounded album-wide gain correction, prepare WebP
// artwork, verify staged assets, write a release report and publish atomically.
// Never modifies the source directory and never stages a partial album at its
// published path. No Git operations are performed.
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AUDIO_SPEC, formatTruePeakDb, pad2, sourceWarnings } from './audio-policy.mjs';
import {
  checkPublicationSize,
  loadSourceAlbum,
  MANIFEST_VERSION,
  readJsonFile,
  resolveJsonFile,
  resolveRealDirectory,
  sha256File,
  validateCatalogDocument,
} from './catalog.mjs';
import {
  analyzeAlbumArtwork,
  artworkWarnings,
  prepareAlbumArtwork,
} from './artwork.mjs';
import { analyzeAlbumSources, encodeAlbumAudio } from './encode-audio.mjs';
import {
  audioToolVersions,
  verifyAlbumAudio,
} from './verify-audio.mjs';
import { verifyAlbumDirectory, verifySiteCatalog } from './verify-catalog.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const DEFAULT_SITE_ROOT = join(REPO_ROOT, 'site');
export const DEFAULT_REPORTS_DIR = join(REPO_ROOT, 'reports');

export const VERIFICATION_CHECKS = Object.freeze([
  'AAC-LC codec and profile',
  'M4A/MP4 container and major brand',
  'exactly one audio stream',
  'stereo channels',
  'source sample rate preserved (44100 or 48000 Hz)',
  'measured average bitrate positive, finite and <= 280 kb/s upper safeguard for 256 kb/s target',
  'duration within 0.001 s of the lossless source',
  'artist/album/track/title metadata tags',
  'fast-start layout (moov before mdat)',
  'complete full decode',
  'decoded True Peak at or below -1.0 dBTP',
  'physical file size sanity check',
]);

function directoryBytes(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) throw new Error(`Symbolic link in published tree: ${full}`);
    if (stat.isDirectory()) total += directoryBytes(full);
    else if (stat.isFile()) total += stat.size;
  }
  return total;
}

function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function buildPublishedAlbumManifest({ source, artwork, measuredTracks }) {
  const manifest = {
    version: MANIFEST_VERSION,
    audioStandard: AUDIO_SPEC.version,
    id: source.id,
    title: source.title,
    artist: source.artist,
  };
  for (const field of ['releaseDate', 'description', 'copyright', 'publication']) {
    if (source[field] !== undefined) manifest[field] = source[field];
  }
  if (source.credits) manifest.credits = source.credits.map((credit) => ({ ...credit }));
  manifest.artwork = artwork;
  manifest.tracks = source.tracks.map((track) => {
    const measured = measuredTracks.find((entry) => entry.number === track.number);
    if (!measured) throw new Error(`Missing encoded measurement for track ${track.number}`);
    const output = {
      number: track.number,
      title: track.title,
      src: `audio/${pad2(track.number)}.m4a`,
      duration: measured.duration,
    };
    if (track.bonus) output.bonus = true;
    if (track.credits) output.credits = track.credits.map((credit) => ({ ...credit }));
    return output;
  });
  return manifest;
}

export function buildAlbumReport({
  manifest,
  analyzedSources,
  encodedResult,
  sourceHashes,
  outputHashes,
  toolVersions,
  warnings,
}) {
  const sourceByNumber = new Map(analyzedSources.map((source) => [source.number, source]));
  const encodedByNumber = new Map(encodedResult.tracks.map((track) => [track.number, track]));
  const tracks = manifest.tracks.map((track) => {
    const source = sourceByNumber.get(track.number);
    const output = encodedByNumber.get(track.number);
    return {
      number: track.number,
      title: track.title,
      src: track.src,
      source: {
        codec: source.codec,
        container: source.container,
        sampleRateHz: source.sampleRate,
        channels: source.channels,
        durationSeconds: source.duration,
        truePeakDb: source.truePeakDb,
        sha256: sourceHashes.get(track.number),
      },
      output: {
        durationSeconds: output.duration,
        bitrateBps: output.bitrate,
        truePeakDb: output.truePeakDb,
        sizeBytes: output.bytes,
        sha256: outputHashes.get(track.number),
      },
      verificationPassed: true,
    };
  });
  const outputBytes = tracks.reduce((sum, track) => sum + track.output.sizeBytes, 0);
  const outputDuration = tracks.reduce((sum, track) => sum + track.output.durationSeconds, 0);
  return {
    albumId: manifest.id,
    title: manifest.title,
    artist: manifest.artist,
    audioStandardVersion: AUDIO_SPEC.version,
    toolVersions,
    encoding: {
      codec: AUDIO_SPEC.codec,
      profile: AUDIO_SPEC.profile,
      container: 'm4a',
      codecTag: AUDIO_SPEC.codecTag,
      targetBitrateBps: AUDIO_SPEC.targetBitrate,
      maxMeasuredBitrateBps: AUDIO_SPEC.maxMeasuredBitrate,
      lowBitrateWarningThresholdBps: AUDIO_SPEC.lowBitrateWarningThreshold,
      truePeakCeilingDb: AUDIO_SPEC.maxTruePeakDb,
      uniformGainDb: encodedResult.gainDb,
      gainSearchAttempts: encodedResult.attempts,
      fastStart: true,
      metadataTags: ['artist', 'album', 'track', 'title'],
      processing:
        'single uniform album-wide gain correction only; no compression, limiting, EQ, per-track normalization, noise reduction, resampling or lossy-to-lossy transcoding',
    },
    tracks,
    totals: {
      trackCount: tracks.length,
      outputDurationSeconds: outputDuration,
      outputBytes,
    },
    artwork: manifest.artwork,
    verification: {
      passed: true,
      checks: [...VERIFICATION_CHECKS],
    },
    warnings: [...new Set(warnings)],
  };
}

export function publishAlbum({
  siteRoot,
  reportsDir,
  stagingRoot,
  albumId,
  replace = false,
  rename = renameSync,
  removeSync = rmSync,
}) {
  const albumDest = join(siteRoot, 'albums', albumId);
  const catalogPath = join(siteRoot, 'catalog.json');
  const reportDest = join(reportsDir, `${albumId}.json`);
  const stagedAlbum = join(stagingRoot, 'album');
  const stagedReport = join(stagingRoot, 'report.json');
  const stagedCatalog = join(stagingRoot, 'catalog.json');
  const backupAlbum = join(stagingRoot, 'previous-album');
  const backupReport = join(stagingRoot, 'previous-report');

  const albumExists = existsSync(albumDest);
  const reportExists = existsSync(reportDest);
  if (replace) {
    if (!albumExists) throw new Error(`Cannot replace missing album directory: albums/${albumId}`);
  } else {
    if (albumExists) throw new Error(`Album directory already exists: albums/${albumId}`);
    if (reportExists) throw new Error(`Release report already exists: reports/${albumId}.json`);
  }

  const catalogPathResolved = resolveJsonFile(siteRoot, 'catalog.json', 'catalog.json');
  const oldCatalogBytes = readFileSync(catalogPathResolved);
  const catalog = readJsonFile(catalogPathResolved, 'catalog.json');
  const catalogErrors = validateCatalogDocument(catalog);
  if (catalogErrors.length > 0) {
    throw new Error(`Cannot publish into an invalid catalog: ${catalogErrors.join('; ')}`);
  }
  if (replace && !catalog.albums.includes(albumId)) {
    throw new Error(`Cannot replace album ${albumId}: it is not present in catalog.json`);
  }
  if (!replace && catalog.albums.includes(albumId)) {
    throw new Error(`Album ID ${albumId} is already listed in catalog.json`);
  }

  const nextCatalog = replace
    ? null
    : { version: catalog.version, albums: [...catalog.albums, albumId] };
  if (nextCatalog) {
    const issues = validateCatalogDocument(nextCatalog);
    if (issues.length > 0) throw new Error(`Updated catalog would be invalid: ${issues.join('; ')}`);
    writeFileSync(stagedCatalog, jsonText(nextCatalog));
  }

  let movedOldAlbum = false;
  let movedNewAlbum = false;
  let movedOldReport = false;
  let movedNewReport = false;
  let committedCatalog = false;

  const rollback = () => {
    const rollbackErrors = [];
    const attempt = (action) => {
      try {
        action();
      } catch (error) {
        rollbackErrors.push(error.message);
      }
    };
    if (committedCatalog) {
      attempt(() => {
        const restore = join(stagingRoot, 'catalog-restore.json');
        writeFileSync(restore, oldCatalogBytes);
        rename(restore, catalogPath);
        committedCatalog = false;
      });
    }
    if (movedNewReport) {
      attempt(() => {
        if (existsSync(reportDest)) removeSync(reportDest, { force: true });
        movedNewReport = false;
      });
    }
    if (movedOldReport) {
      attempt(() => {
        if (!existsSync(backupReport)) {
          throw new Error(`Missing previous report backup during rollback: ${backupReport}`);
        }
        rename(backupReport, reportDest);
        movedOldReport = false;
      });
    }
    if (movedNewAlbum) {
      attempt(() => {
        if (existsSync(albumDest)) removeSync(albumDest, { recursive: true, force: true });
        movedNewAlbum = false;
      });
    }
    if (movedOldAlbum) {
      attempt(() => {
        if (!existsSync(backupAlbum)) {
          throw new Error(`Missing previous album backup during rollback: ${backupAlbum}`);
        }
        rename(backupAlbum, albumDest);
        movedOldAlbum = false;
      });
    }
    if (rollbackErrors.length > 0) throw new Error(rollbackErrors.join('; '));
  };

  let verification;
  try {
    if (replace) {
      rename(albumDest, backupAlbum);
      movedOldAlbum = true;
    }
    rename(stagedAlbum, albumDest);
    movedNewAlbum = true;
    if (replace && reportExists) {
      rename(reportDest, backupReport);
      movedOldReport = true;
    }
    rename(stagedReport, reportDest);
    movedNewReport = true;
    if (nextCatalog) {
      rename(stagedCatalog, catalogPath);
      committedCatalog = true;
    }
    verification = verifySiteCatalog(siteRoot, { reportsDir });
    if (verification.errors.length > 0) {
      throw new Error(`Published site failed catalog verification: ${verification.errors.join('; ')}`);
    }
  } catch (error) {
    try {
      rollback();
    } catch (rollbackError) {
      const wrapped = new Error(
        `${error.message}; rollback failed: ${rollbackError.message}. ` +
          `Recovery backups and any catalog restore file were preserved in ${stagingRoot}`,
      );
      wrapped.rollbackFailed = true;
      wrapped.stagingRoot = stagingRoot;
      throw wrapped;
    }
    throw error;
  }

  // Publication is verified and committed. Backup cleanup is best-effort and
  // must never trigger rollback of the new release; staging cleanup by the
  // caller removes any leftover backup files.
  try {
    if (movedOldAlbum) removeSync(backupAlbum, { recursive: true, force: true });
    if (movedOldReport) removeSync(backupReport, { force: true });
  } catch {
    // Ignore cleanup errors after commit; the new release remains valid.
  }
  return verification;
}

function estimatePublication(album, analyzedSources, artworkAnalysis) {
  let audioBytes = 0;
  const files = [];
  for (const source of analyzedSources) {
    const estimate =
      Math.ceil((source.duration * AUDIO_SPEC.maxMeasuredBitrate) / 8) + 64 * 1024;
    audioBytes += estimate;
    files.push({
      path: `albums/${album.id}/audio/${pad2(source.number)}.m4a`,
      bytes: estimate,
    });
  }
  const coverOutputs = 1 + artworkAnalysis.cover.derivatives.variants.length;
  const coverEstimate =
    coverOutputs * Math.max(artworkAnalysis.cover.entry.sourceBytes, 1024);
  let artworkBytes = coverEstimate;
  if (artworkAnalysis.back) {
    artworkBytes += Math.max(artworkAnalysis.back.entry.sourceBytes, 1024);
  }
  return {
    bytes: audioBytes + artworkBytes + 4096,
    files,
  };
}

function parseCliArgs(argv) {
  let sourceDir = null;
  let dryRun = false;
  let replace = false;
  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--replace') replace = true;
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else if (sourceDir) throw new Error('Expected exactly one source album directory');
    else sourceDir = arg;
  }
  if (!sourceDir) {
    throw new Error(
      'Usage: npm run import:album -- /path/to/album [--dry-run] [--replace]',
    );
  }
  return { sourceDir, dryRun, replace };
}

function assertNoOverlap(sourceRoot, siteRoot, reportsDir) {
  const inside = (parent, child) => child === parent || child.startsWith(`${parent}${sep}`);
  if (inside(sourceRoot, siteRoot) || inside(siteRoot, sourceRoot)) {
    throw new Error('Source album directory must not overlap the published site directory');
  }
  if (inside(sourceRoot, reportsDir) || inside(reportsDir, sourceRoot)) {
    throw new Error('Source album directory must not overlap the release reports directory');
  }
}

export function importAlbum({
  sourceDir,
  siteRoot = DEFAULT_SITE_ROOT,
  reportsDir = resolve(siteRoot, '..', 'reports'),
  dryRun = false,
  replace = false,
  rename = renameSync,
  log = console.log,
}) {
  if (!sourceDir) throw new Error('Source album directory is required');
  const loaded = loadSourceAlbum(sourceDir);
  if (loaded.manifest.id !== loaded.manifest.id.toLowerCase()) {
    throw new Error('Album ID must be lowercase');
  }
  const siteReal = resolveRealDirectory(siteRoot, 'Site directory');
  const reportsReal = resolve(reportsDir);
  assertNoOverlap(loaded.sourceRoot, siteReal, reportsReal);

  const existingSite = verifySiteCatalog(siteReal, { reportsDir: reportsReal });
  if (existingSite.errors.length > 0) {
    throw new Error(
      `Refusing to import into a published site that fails catalog verification:\n- ${existingSite.errors.join('\n- ')}`,
    );
  }
  const catalogPath = resolveJsonFile(siteReal, 'catalog.json', 'catalog.json');
  const catalog = readJsonFile(catalogPath, 'catalog.json');
  const albumDir = join(siteReal, 'albums', loaded.manifest.id);
  const reportPath = join(reportsReal, `${loaded.manifest.id}.json`);
  const albumExists = existsSync(albumDir);
  const reportExists = existsSync(reportPath);
  const inCatalog = catalog.albums.includes(loaded.manifest.id);

  if (replace) {
    if (!inCatalog || !albumExists) {
      throw new Error(
        `Cannot replace album "${loaded.manifest.id}": it must already exist in catalog.json and at albums/${loaded.manifest.id}`,
      );
    }
    if (lstatSync(albumDir).isSymbolicLink()) {
      throw new Error(`Cannot replace album "${loaded.manifest.id}": destination is a symlink`);
    }
  } else if (inCatalog || albumExists || reportExists) {
    const conflicts = [];
    if (inCatalog) conflicts.push('catalog.json already lists this album ID');
    if (albumExists) conflicts.push(`albums/${loaded.manifest.id} already exists`);
    if (reportExists) conflicts.push(`reports/${loaded.manifest.id}.json already exists`);
    throw new Error(
      `Destination conflict for album ID "${loaded.manifest.id}": ${conflicts.join('; ')}. ` +
        'Use --replace only for a deliberate replacement of an already published album.',
    );
  }

  const toolVersions = audioToolVersions();
  const analyzedSources = analyzeAlbumSources(loaded.manifest, loaded.tracks);
  const artworkAnalysis = analyzeAlbumArtwork(loaded.artwork);
  const artworkWarningList = artworkWarnings(artworkAnalysis);
  const clipWarnings = sourceWarnings(analyzedSources);

  const oldAlbumBytes = replace ? directoryBytes(albumDir) : 0;
  const estimate = estimatePublication(loaded.manifest, analyzedSources, artworkAnalysis);
  const projectedBytes = existingSite.totalBytes - oldAlbumBytes + estimate.bytes;
  const projectedSize = checkPublicationSize(projectedBytes, estimate.files);
  if (projectedSize.errors.length > 0) {
    throw new Error(
      `Projected publication exceeds GitHub Pages/Git size limits:\n- ${projectedSize.errors.join('\n- ')}`,
    );
  }
  const preflightWarnings = [
    ...new Set([...existingSite.warnings, ...projectedSize.warnings, ...artworkWarningList]),
  ];

  if (dryRun) {
    log('Dry run — no files written.');
    log(
      `Album: ${loaded.manifest.id} — ${loaded.manifest.title} by ${loaded.manifest.artist} ` +
        `(${loaded.manifest.tracks.length} tracks, ${replace ? 'would replace existing release' : 'would append to catalog.json'})`,
    );
    log(`Tools: ${toolVersions.ffmpeg}; ${toolVersions.ffprobe}`);
    log('Checks performed (read-only):');
    log('  - source manifest metadata contract, Unicode fields and source paths');
    log('  - source/artwork existence, symlink containment and duplicate source mapping');
    log('  - catalog/destination conflicts and existing published catalog validation');
    for (const source of analyzedSources) {
      log(
        `  - track ${pad2(source.number)} source: ${source.codec} ${source.sampleRate} Hz ` +
          `${source.channels} ch, ${source.duration.toFixed(6)} s, decoded true peak ` +
          `${formatTruePeakDb(source.truePeakDb)}, full decode OK`,
      );
    }
    const cover = artworkAnalysis.cover;
    log(
      `  - cover artwork: ${cover.probe.codec} ${cover.probe.width}x${cover.probe.height} -> ` +
        `WebP ${cover.derivatives.main.width}x${cover.derivatives.main.height} ` +
        `+ ${cover.derivatives.variants.length} variant(s)`,
    );
    if (artworkAnalysis.back) {
      const back = artworkAnalysis.back;
      log(
        `  - back artwork: ${back.probe.codec} ${back.probe.width}x${back.probe.height} -> ` +
          `WebP ${back.derivatives.main.width}x${back.derivatives.main.height}`,
      );
    }
    log(
      `  - projected publication size: ~${projectedBytes} bytes ` +
        `(prior site ${existingSite.totalBytes} bytes, estimate ${estimate.bytes} bytes)`,
    );
    for (const warning of [...clipWarnings, ...preflightWarnings]) log(`WARNING: ${warning}`);
    log('Not performed in dry run (require real encoding/publication):');
    log('  - AAC-LC 256 kb/s encoding and decoded AAC True Peak / uniform gain selection');
    log('  - encoded bitrate/duration/tag/fast-start verification');
    log('  - WebP artwork conversion and derivative verification');
    log('  - release report write, album directory and catalog publication');
    return {
      dryRun: true,
      albumId: loaded.manifest.id,
      analyzedSources,
      artworkAnalysis,
      projectedBytes,
      warnings: [...clipWarnings, ...preflightWarnings],
    };
  }

  // Sibling of site/ keeps staging on the same filesystem for atomic renames
  // without putting temporary files inside the published tree.
  const stagingBase = join(dirname(siteReal), '.staging');
  const stagingBaseExisted = existsSync(stagingBase);
  const stagingRoot = join(
    stagingBase,
    `import-${loaded.manifest.id}-${process.pid}-${randomBytes(6).toString('hex')}`,
  );
  let preserveStaging = false;
  try {
    mkdirSync(stagingBase, { recursive: true });
    mkdirSync(stagingRoot);
    const stagedAlbum = join(stagingRoot, 'album');
    mkdirSync(stagedAlbum);

    const sourceHashes = new Map(
      analyzedSources.map((source) => [source.number, sha256File(source.path)]),
    );
    const encodedResult = encodeAlbumAudio({
      album: loaded.manifest,
      analyzedSources,
      audioDir: join(stagedAlbum, 'audio'),
    });
    const artworkManifest = prepareAlbumArtwork(loaded.artwork, stagedAlbum);
    const publishedManifest = buildPublishedAlbumManifest({
      source: loaded.manifest,
      artwork: artworkManifest,
      measuredTracks: encodedResult.tracks,
    });
    writeFileSync(join(stagedAlbum, 'album.json'), jsonText(publishedManifest));

    const structural = verifyAlbumDirectory(stagedAlbum, loaded.manifest.id);
    if (structural.errors.length > 0) {
      throw new Error(`Staged album failed structural verification:\n- ${structural.errors.join('\n- ')}`);
    }
    const audioVerification = verifyAlbumAudio(stagedAlbum, publishedManifest, () => {});
    if (audioVerification.failures.length > 0 || audioVerification.passed !== publishedManifest.tracks.length) {
      throw new Error(`Staged audio failed verification:\n- ${audioVerification.failures.join('\n- ')}`);
    }
    const outputHashes = new Map(
      publishedManifest.tracks.map((track) => [
        track.number,
        sha256File(join(stagedAlbum, ...track.src.split('/'))),
      ]),
    );
    const warnings = [
      ...clipWarnings,
      ...preflightWarnings,
      ...(encodedResult.warnings ?? []),
      ...(audioVerification.warnings ?? []),
      'Audible playback, perceptual quality, hardware support and network behavior are not listening-tested by the importer.',
    ];
    const report = buildAlbumReport({
      manifest: publishedManifest,
      analyzedSources,
      encodedResult,
      sourceHashes,
      outputHashes,
      toolVersions,
      warnings,
    });
    writeFileSync(join(stagingRoot, 'report.json'), jsonText(report));

    const publication = publishAlbum({
      siteRoot: siteReal,
      reportsDir: reportsReal,
      stagingRoot,
      albumId: loaded.manifest.id,
      replace,
      rename,
    });
    log(
      `Imported album ${publishedManifest.id} — ${publishedManifest.title}: ` +
        `${publishedManifest.tracks.length} track(s), uniform gain ${encodedResult.gainDb.toFixed(1)} dB, ` +
        `${encodedResult.attempts} gain-search attempt(s), ${audioVerification.totalBytes} audio bytes.`,
    );
    log(
      `Published albums/${publishedManifest.id}/, updated catalog.json and wrote reports/${publishedManifest.id}.json. ` +
        `Verified catalog: ${publication.albums.length} album(s), ${publication.totalBytes} site bytes.`,
    );
    for (const warning of publication.warnings) log(`WARNING: ${warning}`);
    for (const warning of report.warnings) log(`WARNING: ${warning}`);
    return {
      dryRun: false,
      albumId: publishedManifest.id,
      manifest: publishedManifest,
      report,
      verification: publication,
    };
  } catch (error) {
    if (error?.rollbackFailed) preserveStaging = true;
    throw error;
  } finally {
    if (!preserveStaging) {
      if (existsSync(stagingRoot)) {
        try {
          rmSync(stagingRoot, { recursive: true, force: true });
        } catch (error) {
          log(`WARNING: could not remove staging directory ${stagingRoot}: ${error.message}`);
        }
      }
      if (!stagingBaseExisted && existsSync(stagingBase)) {
        try {
          if (readdirSync(stagingBase).length === 0) rmdirSync(stagingBase);
        } catch {
          // Best-effort cleanup of the empty staging parent.
        }
      }
    }
  }
}

function main() {
  const { sourceDir, dryRun, replace } = parseCliArgs(process.argv.slice(2));
  importAlbum({ sourceDir, dryRun, replace });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  }
}
