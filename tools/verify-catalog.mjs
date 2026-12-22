// Catalog and published-tree verification. Never invokes FFmpeg/ffprobe: checks
// metadata, canonical paths, file structure, basic MP4/WebP integrity and
// GitHub Pages/Git publication size limits.
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import {
  AUDIO_SPEC,
  LOSSLESS_SOURCE_CODECS,
  isTruePeakMeasurement,
  validateFileSize,
  validateGainDb,
  validateMeasuredBitrate,
  validateTruePeak,
} from './audio-policy.mjs';
import {
  checkPublicationSize,
  isSafeRelativePath,
  isValidAlbumId,
  readJsonFile,
  resolveContainedFile,
  resolveJsonFile,
  resolveRealDirectory,
  sha256File,
  validateCatalogDocument,
  validatePublishedAlbumManifest,
} from './catalog.mjs';

const SITE_ROOT_FILES = Object.freeze([
  'index.html',
  'styles.css',
  'app.js',
  'player.js',
  'favicon.svg',
  'catalog.json',
]);

const LEGACY_AUDIO_EXTENSIONS = /\.(?:mp3|ogg|oga|opus|flac|wav|wave|aif|aiff|aac|m4b)$/i;

function parseWebpDimensions(buffer, label) {
  if (
    buffer.length < 16 ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    throw new Error(`${label}: not a WebP file (missing RIFF/WEBP header)`);
  }
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunk = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const payload = offset + 8;
    if (payload + size > buffer.length) throw new Error(`${label}: truncated WebP chunk ${chunk}`);
    if (chunk === 'VP8X') {
      if (size < 10) throw new Error(`${label}: invalid VP8X chunk`);
      const width = buffer.readUIntLE(payload + 4, 3) + 1;
      const height = buffer.readUIntLE(payload + 7, 3) + 1;
      return { width, height };
    }
    if (chunk === 'VP8 ') {
      if (size < 10 || buffer[payload + 3] !== 0x9d || buffer[payload + 4] !== 0x01 || buffer[payload + 5] !== 0x2a) {
        throw new Error(`${label}: invalid VP8 frame header`);
      }
      return {
        width: buffer.readUInt16LE(payload + 6) & 0x3fff,
        height: buffer.readUInt16LE(payload + 8) & 0x3fff,
      };
    }
    if (chunk === 'VP8L') {
      if (size < 5 || buffer[payload] !== 0x2f) throw new Error(`${label}: invalid VP8L header`);
      const bits = buffer.readUInt32LE(payload + 1);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
      };
    }
    offset = payload + size + (size % 2);
  }
  throw new Error(`${label}: no VP8/VP8L/VP8X image chunk`);
}

function readMp4Integrity(file, label) {
  const buffer = readFileSync(file);
  const boxes = [];
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > buffer.length) throw new Error(`${label}: truncated 64-bit box header`);
      size = Number(buffer.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = buffer.length - offset;
    }
    if (!Number.isSafeInteger(size) || size < header || offset + size > buffer.length) {
      throw new Error(`${label}: invalid MP4 box ${type} at byte ${offset}`);
    }
    boxes.push({ type, offset, size });
    offset += size;
  }
  if (offset !== buffer.length) throw new Error(`${label}: MP4 boxes do not tile the file`);
  if (boxes[0]?.type !== 'ftyp' || boxes[0].size < 16) {
    throw new Error(`${label}: missing leading ftyp box`);
  }
  const majorBrand = buffer.toString('ascii', boxes[0].offset + 8, boxes[0].offset + 12).trim();
  if (majorBrand !== AUDIO_SPEC.majorBrand) {
    throw new Error(`${label}: major brand is ${JSON.stringify(majorBrand)}, expected ${AUDIO_SPEC.majorBrand}`);
  }
  const moov = boxes.find((box) => box.type === 'moov');
  const mdat = boxes.find((box) => box.type === 'mdat');
  if (!moov || !mdat) throw new Error(`${label}: missing moov or mdat box`);
  if (moov.offset > mdat.offset) throw new Error(`${label}: moov must precede mdat (fast-start)`);
  const moovBytes = buffer.subarray(moov.offset, moov.offset + moov.size);
  if (!moovBytes.includes(Buffer.from(AUDIO_SPEC.codecTag, 'ascii'))) {
    throw new Error(`${label}: moov has no ${AUDIO_SPEC.codecTag} sample entry`);
  }
  return { majorBrand, size: buffer.length };
}

function walkFiles(root, rel = '') {
  const dir = rel ? join(root, rel) : root;
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const files = [];
  for (const entry of entries) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    const full = join(root, childRel);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) {
      files.push({ rel: childRel, bytes: 0, symlink: true });
    } else if (stat.isDirectory()) {
      files.push(...walkFiles(root, childRel));
    } else if (stat.isFile()) {
      files.push({ rel: childRel, bytes: stat.size });
    } else {
      files.push({ rel: childRel, bytes: 0, unsupported: true });
    }
  }
  return files;
}

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const LOSSLESS_CODECS = Object.freeze(Object.values(LOSSLESS_SOURCE_CODECS).flat());
const SOURCE_CONTAINER_BY_CODEC = Object.freeze({
  flac: 'flac',
  pcm_s16le: 'wav',
  pcm_s24le: 'wav',
  pcm_s32le: 'wav',
});
const EXPECTED_METADATA_TAGS = Object.freeze(['artist', 'album', 'track', 'title']);

const nonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const finitePositive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

export function validateAlbumReport(report, album, albumDir, label = 'report') {
  if (!album || typeof album !== 'object' || Array.isArray(album)) {
    return [`${label}: album metadata is invalid`];
  }
  const errors = [];
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    return [`${label} must contain a JSON object`];
  }
  if (report.albumId !== album.id) errors.push(`${label}.albumId must be ${JSON.stringify(album.id)}`);
  if (report.title !== album.title) errors.push(`${label}.title must match album.json`);
  if (report.artist !== album.artist) errors.push(`${label}.artist must match album.json`);
  if (report.audioStandardVersion !== AUDIO_SPEC.version) {
    errors.push(`${label}.audioStandardVersion must be ${AUDIO_SPEC.version}`);
  }
  const tools = report.toolVersions;
  if (
    !tools ||
    typeof tools !== 'object' ||
    !nonEmptyString(tools.ffmpeg) ||
    !nonEmptyString(tools.ffprobe)
  ) {
    errors.push(`${label}.toolVersions must record ffmpeg and ffprobe versions`);
  }
  const encoding = report.encoding;
  if (!encoding || typeof encoding !== 'object' || Array.isArray(encoding)) {
    errors.push(`${label}.encoding must be an object`);
  } else {
    if (encoding.codec !== AUDIO_SPEC.codec) errors.push(`${label}.encoding.codec must be "aac"`);
    if (encoding.profile !== AUDIO_SPEC.profile) errors.push(`${label}.encoding.profile must be "LC"`);
    if (encoding.container !== 'm4a') errors.push(`${label}.encoding.container must be "m4a"`);
    if (encoding.codecTag !== AUDIO_SPEC.codecTag) {
      errors.push(`${label}.encoding.codecTag must be "mp4a"`);
    }
    if (encoding.targetBitrateBps !== AUDIO_SPEC.targetBitrate) {
      errors.push(`${label}.encoding.targetBitrateBps must be ${AUDIO_SPEC.targetBitrate}`);
    }
    const hasLegacyBitrateRange = encoding.bitrateRangeBps !== undefined;
    if (hasLegacyBitrateRange) {
      if (
        !Array.isArray(encoding.bitrateRangeBps) ||
        encoding.bitrateRangeBps.length !== 2 ||
        encoding.bitrateRangeBps[0] !== AUDIO_SPEC.lowBitrateWarningThreshold ||
        encoding.bitrateRangeBps[1] !== AUDIO_SPEC.maxMeasuredBitrate
      ) {
        errors.push(
          `${label}.encoding.bitrateRangeBps legacy field must be [${AUDIO_SPEC.lowBitrateWarningThreshold}, ${AUDIO_SPEC.maxMeasuredBitrate}]`,
        );
      }
    }
    const hasNewBitratePolicy =
      encoding.maxMeasuredBitrateBps !== undefined ||
      encoding.lowBitrateWarningThresholdBps !== undefined;
    if (encoding.maxMeasuredBitrateBps !== undefined) {
      if (encoding.maxMeasuredBitrateBps !== AUDIO_SPEC.maxMeasuredBitrate) {
        errors.push(
          `${label}.encoding.maxMeasuredBitrateBps must be ${AUDIO_SPEC.maxMeasuredBitrate}`,
        );
      }
    }
    if (encoding.lowBitrateWarningThresholdBps !== undefined) {
      if (
        encoding.lowBitrateWarningThresholdBps !==
        AUDIO_SPEC.lowBitrateWarningThreshold
      ) {
        errors.push(
          `${label}.encoding.lowBitrateWarningThresholdBps must be ${AUDIO_SPEC.lowBitrateWarningThreshold}`,
        );
      }
    }
    if (!hasLegacyBitrateRange && !hasNewBitratePolicy) {
      errors.push(
        `${label}.encoding must record maxMeasuredBitrateBps and lowBitrateWarningThresholdBps (or the legacy bitrateRangeBps field)`,
      );
    }
    if (encoding.truePeakCeilingDb !== AUDIO_SPEC.maxTruePeakDb) {
      errors.push(`${label}.encoding.truePeakCeilingDb must be ${AUDIO_SPEC.maxTruePeakDb}`);
    }
    if (encoding.fastStart !== true) {
      errors.push(`${label}.encoding.fastStart must be true`);
    }
    if (
      !Array.isArray(encoding.metadataTags) ||
      encoding.metadataTags.length !== EXPECTED_METADATA_TAGS.length ||
      !EXPECTED_METADATA_TAGS.every((tag) => encoding.metadataTags.includes(tag))
    ) {
      errors.push(
        `${label}.encoding.metadataTags must list ${EXPECTED_METADATA_TAGS.join(', ')}`,
      );
    }
    for (const gainError of validateGainDb(encoding.uniformGainDb)) {
      errors.push(`${label}.encoding.uniformGainDb: ${gainError}`);
    }
    if (
      encoding.gainSearchAttempts !== null &&
      !(Number.isInteger(encoding.gainSearchAttempts) && encoding.gainSearchAttempts >= 1)
    ) {
      errors.push(
        `${label}.encoding.gainSearchAttempts must be null or a positive integer`,
      );
    }
    if (!nonEmptyString(encoding.processing)) {
      errors.push(`${label}.encoding.processing must describe the processing policy`);
    }
  }

  const albumTracks = Array.isArray(album.tracks) ? album.tracks : null;
  if (!albumTracks || albumTracks.length === 0) {
    errors.push(`${label}: album tracks are invalid`);
  } else if (!Array.isArray(report.tracks) || report.tracks.length !== albumTracks.length) {
    errors.push(`${label}.tracks must list ${albumTracks.length} entries matching album.json`);
  } else {
    let albumRoot = null;
    try {
      albumRoot = resolveRealDirectory(albumDir, 'Album directory');
    } catch (error) {
      errors.push(`${label}: cannot resolve album directory: ${error.message}`);
    }
    let durationSum = 0;
    let bytesSum = 0;
    report.tracks.forEach((trackReport, index) => {
      const albumTrack = albumTracks[index];
      const trackLabel = `${label}.tracks[${index}]`;
      if (!trackReport || typeof trackReport !== 'object' || Array.isArray(trackReport)) {
        errors.push(`${trackLabel} must be an object`);
        return;
      }
      if (!albumTrack || typeof albumTrack !== 'object' || Array.isArray(albumTrack)) {
        errors.push(`${trackLabel}: album manifest track ${index + 1} is invalid`);
        return;
      }
      if (trackReport.number !== albumTrack.number) {
        errors.push(`${trackLabel}.number must match album.json track ${albumTrack.number}`);
      }
      if (trackReport.title !== albumTrack.title) {
        errors.push(`${trackLabel}.title must match album.json`);
      }
      if (trackReport.src !== albumTrack.src) {
        errors.push(`${trackLabel}.src must match album.json`);
      }
      if (trackReport.verificationPassed !== true) {
        errors.push(`${trackLabel}.verificationPassed must be true`);
      }
      const source = trackReport.source;
      if (!source || typeof source !== 'object' || Array.isArray(source)) {
        errors.push(`${trackLabel}.source must record source measurements`);
      } else {
        if (!LOSSLESS_CODECS.includes(source.codec)) {
          errors.push(`${trackLabel}.source.codec must be a lossless WAV PCM or FLAC codec`);
        }
        if (!nonEmptyString(source.container)) {
          errors.push(`${trackLabel}.source.container must be a non-empty string`);
        } else {
          const expectedContainer = SOURCE_CONTAINER_BY_CODEC[source.codec];
          if (expectedContainer && source.container !== expectedContainer) {
            errors.push(
              `${trackLabel}.source.container must be "${expectedContainer}" for ${source.codec}`,
            );
          }
        }
        if (!AUDIO_SPEC.sampleRates.includes(source.sampleRateHz)) {
          errors.push(
            `${trackLabel}.source.sampleRateHz must be one of ${AUDIO_SPEC.sampleRates.join('/')}`,
          );
        }
        if (source.channels !== AUDIO_SPEC.channels) {
          errors.push(`${trackLabel}.source.channels must be ${AUDIO_SPEC.channels}`);
        }
        if (!finitePositive(source.durationSeconds)) {
          errors.push(`${trackLabel}.source.durationSeconds must be positive and finite`);
        } else if (
          Math.abs(source.durationSeconds - albumTrack.duration) >
          AUDIO_SPEC.durationTolerance + 1e-9
        ) {
          errors.push(`${trackLabel}.source.durationSeconds differs from album.json duration`);
        }
        if (!isTruePeakMeasurement(source.truePeakDb)) {
          errors.push(
            `${trackLabel}.source.truePeakDb must be finite or null for measured digital silence`,
          );
        }
        if (source.sha256 !== undefined && !SHA256_PATTERN.test(source.sha256)) {
          errors.push(`${trackLabel}.source.sha256 must be a 64-char lowercase hex digest`);
        }
      }
      const output = trackReport.output;
      if (!output || typeof output !== 'object' || Array.isArray(output)) {
        errors.push(`${trackLabel}.output must record output measurements`);
      } else {
        if (!finitePositive(output.durationSeconds)) {
          errors.push(`${trackLabel}.output.durationSeconds must be positive and finite`);
        } else if (
          Math.abs(output.durationSeconds - albumTrack.duration) >
          AUDIO_SPEC.durationTolerance + 1e-9
        ) {
          errors.push(`${trackLabel}.output.durationSeconds differs from album.json duration`);
        }
        for (const bitrateError of validateMeasuredBitrate(output.bitrateBps)) {
          errors.push(`${trackLabel}.output.bitrateBps: ${bitrateError}`);
        }
        if (!isTruePeakMeasurement(output.truePeakDb)) {
          errors.push(
            `${trackLabel}.output.truePeakDb must be finite or null for measured digital silence`,
          );
        } else {
          for (const peakError of validateTruePeak(output.truePeakDb)) {
            errors.push(`${trackLabel}.output.truePeakDb: ${peakError}`);
          }
        }
        if (!Number.isInteger(output.sizeBytes) || output.sizeBytes <= 0) {
          errors.push(`${trackLabel}.output.sizeBytes must be a positive integer`);
        }
        if (!SHA256_PATTERN.test(output.sha256)) {
          errors.push(`${trackLabel}.output.sha256 must be a 64-char lowercase hex digest`);
        }
        if (finitePositive(output.durationSeconds)) durationSum += output.durationSeconds;
        if (Number.isInteger(output.sizeBytes) && output.sizeBytes > 0) bytesSum += output.sizeBytes;
        if (!isSafeRelativePath(albumTrack.src)) {
          errors.push(`${trackLabel}: album track src is not a safe relative path`);
        } else if (albumRoot) {
          try {
            const audioFile = resolveContainedFile(
              albumRoot,
              albumTrack.src,
              `track ${albumTrack.number} audio`,
            ).path;
            const actualBytes = statSync(audioFile).size;
            if (output.sizeBytes !== actualBytes) {
              errors.push(
                `${trackLabel}.output.sizeBytes (${output.sizeBytes}) does not match published file (${actualBytes})`,
              );
            }
            if (SHA256_PATTERN.test(output.sha256)) {
              const actualHash = sha256File(audioFile);
              if (output.sha256 !== actualHash) {
                errors.push(`${trackLabel}.output.sha256 does not match the published audio file`);
              }
            }
          } catch (error) {
            errors.push(`${trackLabel}: ${error.message}`);
          }
        }
      }
    });
    const totals = report.totals;
    if (!totals || typeof totals !== 'object' || Array.isArray(totals)) {
      errors.push(`${label}.totals must be an object`);
    } else {
      if (totals.trackCount !== albumTracks.length) {
        errors.push(`${label}.totals.trackCount must be ${albumTracks.length}`);
      }
      if (
        !Number.isFinite(totals.outputDurationSeconds) ||
        Math.abs(totals.outputDurationSeconds - durationSum) > 0.01
      ) {
        errors.push(`${label}.totals.outputDurationSeconds must equal the sum of track durations`);
      }
      if (totals.outputBytes !== bytesSum) {
        errors.push(`${label}.totals.outputBytes must equal the sum of track sizeBytes`);
      }
    }
  }

  if (!isDeepStrictEqual(report.artwork, album.artwork)) {
    errors.push(`${label}.artwork must match album.json artwork exactly`);
  }
  const verification = report.verification;
  if (
    !verification ||
    typeof verification !== 'object' ||
    verification.passed !== true ||
    !Array.isArray(verification.checks) ||
    verification.checks.length === 0 ||
    !verification.checks.every(nonEmptyString)
  ) {
    errors.push(`${label}.verification must record passed=true and non-empty check names`);
  }
  if (!Array.isArray(report.warnings) || !report.warnings.every((warning) => typeof warning === 'string')) {
    errors.push(`${label}.warnings must be an array of strings`);
  }
  return errors;
}

export function verifyAlbumDirectory(albumDir, expectedId) {
  const errors = [];
  const manifestRel = 'album.json';
  let root;
  try {
    root = resolveRealDirectory(albumDir, 'Album directory');
  } catch (error) {
    return { errors: [`albums/${expectedId}: ${error.message}`], files: [], album: null, manifestValid: false };
  }
  let manifestPath;
  let album;
  try {
    manifestPath = resolveJsonFile(root, manifestRel, 'album.json');
    album = readJsonFile(manifestPath, 'album.json');
  } catch (error) {
    return {
      errors: [`albums/${expectedId}/album.json: ${error.message}`],
      files: [manifestRel],
      album: null,
      manifestValid: false,
    };
  }
  const manifestErrors = validatePublishedAlbumManifest(album);
  if (manifestErrors.length > 0) {
    errors.push(...manifestErrors.map((error) => `albums/${expectedId}/${error}`));
  } else if (album.id !== expectedId) {
    errors.push(`albums/${expectedId}/album.json: id ${JSON.stringify(album.id)} does not match directory`);
  }
  if (errors.length > 0) {
    return { errors, files: [manifestRel], album, manifestValid: false };
  }

  const expectedFiles = new Set([manifestRel]);
  for (const track of album.tracks) {
    const label = `albums/${expectedId}/${track.src}`;
    expectedFiles.add(track.src);
    try {
      const file = resolveContainedFile(root, track.src, `track ${track.number} audio`).path;
      const bytes = statSync(file).size;
      if (bytes === 0) {
        errors.push(`${label}: audio asset is empty`);
      } else {
        readMp4Integrity(file, label);
        errors.push(...validateFileSize(bytes, track.duration).map((error) => `${label}: ${error}`));
      }
    } catch (error) {
      errors.push(`${label}: ${error.message}`);
    }
  }

  const artworkEntries = [
    ['cover', album.artwork.cover],
    ...(album.artwork.back ? [['back', album.artwork.back]] : []),
  ];
  for (const [kind, entry] of artworkEntries) {
    const checkAsset = (asset, assetLabel) => {
      expectedFiles.add(asset.src);
      try {
        const file = resolveContainedFile(root, asset.src, `${kind} artwork`).path;
        const buffer = readFileSync(file);
        const dimensions = parseWebpDimensions(buffer, `albums/${expectedId}/${asset.src}`);
        if (dimensions.width !== asset.width || dimensions.height !== asset.height) {
          errors.push(
            `albums/${expectedId}/${asset.src}: WebP dimensions ${dimensions.width}x${dimensions.height} do not match metadata ${asset.width}x${asset.height}`,
          );
        }
      } catch (error) {
        errors.push(`${assetLabel}: ${error.message}`);
      }
    };
    checkAsset(entry, `albums/${expectedId}/${entry.src}`);
    for (const variant of entry.variants ?? []) {
      checkAsset(variant, `albums/${expectedId}/${variant.src}`);
    }
  }

  for (const file of walkFiles(root)) {
    if (file.symlink) {
      errors.push(`albums/${expectedId}/${file.rel}: published assets must not be symbolic links`);
    } else if (file.unsupported) {
      errors.push(`albums/${expectedId}/${file.rel}: unsupported filesystem entry`);
    } else if (!expectedFiles.has(file.rel)) {
      if (LEGACY_AUDIO_EXTENSIONS.test(file.rel)) {
        errors.push(`albums/${expectedId}/${file.rel}: unexpected legacy/master audio asset`);
      } else {
        errors.push(`albums/${expectedId}/${file.rel}: unexpected published file in album directory`);
      }
    }
  }
  return {
    errors,
    files: [...expectedFiles],
    album,
    manifestValid: true,
  };
}

export function verifySiteCatalog(
  siteRoot,
  { reportsDir = resolve(siteRoot, '..', 'reports'), checkReports = true } = {},
) {
  const errors = [];
  const warnings = [];
  let root;
  try {
    root = realpathSync(siteRoot);
    if (!statSync(root).isDirectory()) throw new Error('not a directory');
  } catch (error) {
    return {
      errors: [`site directory not found or not a directory: ${siteRoot} (${error.message})`],
      warnings,
      albums: [],
      totalBytes: 0,
      fileCount: 0,
    };
  }

  let catalog = null;
  try {
    const catalogPath = resolveJsonFile(root, 'catalog.json', 'catalog.json');
    catalog = readJsonFile(catalogPath, 'catalog.json');
  } catch (error) {
    errors.push(error.message);
  }
  if (catalog) {
    const catalogErrors = validateCatalogDocument(catalog);
    if (catalogErrors.length > 0) errors.push(...catalogErrors.map((error) => `catalog.json: ${error}`));
  }
  if (!catalog || errors.length > 0) {
    return { errors, warnings, albums: [], totalBytes: 0, fileCount: 0 };
  }

  const albumIds = catalog.albums;
  const allowedSiteFiles = new Set(SITE_ROOT_FILES);
  const albumManifests = new Map();

  const albumsRoot = join(root, 'albums');
  if (!existsSync(albumsRoot)) {
    errors.push('site/albums directory is missing');
  } else {
    const stat = lstatSync(albumsRoot);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      errors.push('site/albums must be a real directory, not a symlink or file');
    } else {
      const listed = new Set(albumIds);
      for (const entry of readdirSync(albumsRoot, { withFileTypes: true })) {
        if (!listed.has(entry.name)) {
          errors.push(`site/albums/${entry.name}: unlisted album directory or file not referenced by catalog.json`);
        } else if (!entry.isDirectory()) {
          errors.push(`site/albums/${entry.name}: listed album must be a directory`);
        }
      }
    }
  }

  for (const id of albumIds) {
    if (!isValidAlbumId(id)) continue;
    const albumDir = join(albumsRoot, id);
    if (!existsSync(albumDir)) {
      errors.push(`albums/${id}: catalog references missing album directory`);
      continue;
    }
    const result = verifyAlbumDirectory(albumDir, id);
    errors.push(...result.errors);
    if (result.manifestValid) albumManifests.set(id, result.album);
    for (const rel of result.files) allowedSiteFiles.add(`albums/${id}/${rel}`);
  }

  if (existsSync(root) && statSync(root).isDirectory()) {
    for (const file of walkFiles(root)) {
      if (file.symlink) {
        errors.push(`site/${file.rel}: published site must not contain symbolic links`);
        continue;
      }
      if (file.unsupported) {
        errors.push(`site/${file.rel}: unsupported filesystem entry`);
        continue;
      }
      if (!allowedSiteFiles.has(file.rel)) {
        if (LEGACY_AUDIO_EXTENSIONS.test(file.rel)) {
          errors.push(`site/${file.rel}: unexpected legacy/master audio asset in published site`);
        } else {
          errors.push(`site/${file.rel}: unexpected published file outside catalog structure`);
        }
      }
    }
  }

  if (checkReports) {
    const reportsRoot = resolve(reportsDir);
    for (const id of albumIds) {
      const reportPath = join(reportsRoot, `${id}.json`);
      try {
        const report = readJsonFile(reportPath, `reports/${id}.json`);
        const album = albumManifests.get(id);
        if (album) {
          errors.push(
            ...validateAlbumReport(
              report,
              album,
              join(albumsRoot, id),
              `reports/${id}.json`,
            ),
          );
        }
      } catch (error) {
        errors.push(error.message);
      }
    }
  }

  const siteFiles = existsSync(root) && statSync(root).isDirectory()
    ? walkFiles(root).filter((file) => !file.symlink && !file.unsupported)
    : [];
  const totalBytes = siteFiles.reduce((sum, file) => sum + file.bytes, 0);
  const sizeResult = checkPublicationSize(
    totalBytes,
    siteFiles.map((file) => ({ path: `site/${file.rel}`, bytes: file.bytes })),
  );
  errors.push(...sizeResult.errors);
  warnings.push(...sizeResult.warnings);

  return {
    errors,
    warnings,
    albums: albumIds,
    totalBytes,
    fileCount: siteFiles.length,
  };
}

function main() {
  const siteArg = process.argv[2];
  const siteRoot = siteArg
    ? resolve(siteArg)
    : resolve(fileURLToPath(new URL('../site', import.meta.url)));
  const result = verifySiteCatalog(siteRoot);
  for (const warning of result.warnings) console.warn(`WARNING: ${warning}`);
  if (result.errors.length > 0) {
    for (const error of result.errors) console.error(`ERROR: ${error}`);
    console.error(`Catalog verification failed with ${result.errors.length} error(s).`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `Catalog verified: ${result.albums.length} album(s) [${result.albums.join(', ')}], ` +
      `${result.fileCount} published files, ${result.totalBytes} bytes ` +
      `(${(result.totalBytes / 1e6).toFixed(1)} MB decimal).`,
  );
  console.log(
    `Limits: ${(result.totalBytes / 800_000_000 * 100).toFixed(1)}% of the 800 MB early-warning threshold; ` +
      `GitHub Pages 1 GB site / 100 GB monthly bandwidth soft limit; Git 50 MiB warning / 100 MiB hard per-file limit.`,
  );
  for (const warning of result.warnings) console.warn(`WARNING: ${warning}`);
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
