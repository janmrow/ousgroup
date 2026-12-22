// Album metadata contract, path safety and publication-size rules. Pure schema
// validation plus safe filesystem loading; no FFmpeg/ffprobe and no network.
import { createHash } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';

import { ARTWORK_SPEC } from './artwork-policy.mjs';
import { AUDIO_SPEC, pad2 } from './audio-policy.mjs';

export const MANIFEST_VERSION = 1;
export const CATALOG_VERSION = 1;

export const PUBLICATION_LIMITS = Object.freeze({
  siteWarningBytes: 800_000_000,
  siteMaxBytes: 1_000_000_000,
  fileWarningBytes: 50 * 1024 * 1024,
  fileMaxBytes: 100 * 1024 * 1024,
  monthlyBandwidthSoftLimit: '100 GB/month (GitHub Pages soft limit; not computable from the published tree)',
});

export const ALBUM_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SOURCE_ARTWORK_EXTENSIONS = Object.freeze(['.png', '.jpg', '.jpeg', '.webp']);

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function checkKeys(value, allowed, label, errors) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      errors.push(`${label}.${key} is not part of the album metadata contract`);
    }
  }
}

function requireNonEmptyString(value, label, errors) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    errors.push(`${label} must be a non-empty string`);
    return false;
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    errors.push(`${label} must not contain control characters`);
    return false;
  }
  return true;
}

function optionalNonEmptyString(object, key, label, errors) {
  if (object[key] !== undefined) requireNonEmptyString(object[key], `${label}.${key}`, errors);
}

function requirePositiveInteger(value, label, errors) {
  if (!Number.isInteger(value) || value <= 0) {
    errors.push(`${label} must be a positive integer`);
    return false;
  }
  return true;
}

export function isSafeRelativePath(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (/[\u0000-\u001f\u007f]/.test(value)) return false;
  if (value.includes('\\') || value.includes('?') || value.includes('#')) return false;
  if (value.startsWith('/') || value.startsWith('~')) return false;
  if (/^[A-Za-z]:/.test(value)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return false;
  const segments = value.split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

export function isValidAlbumId(value) {
  return typeof value === 'string' && value.length <= 64 && ALBUM_ID_PATTERN.test(value);
}

export function isValidReleaseDate(value) {
  if (typeof value !== 'string') return false;
  if (/^\d{4}$/.test(value)) {
    const year = Number(value);
    return year >= 1000 && year <= 9999;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function validateCredits(value, label, errors) {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${label} must be a non-empty array when present`);
    return;
  }
  value.forEach((credit, index) => {
    const creditLabel = `${label}[${index}]`;
    if (!isPlainObject(credit)) {
      errors.push(`${creditLabel} must be an object with role and name`);
      return;
    }
    checkKeys(credit, ['role', 'name'], creditLabel, errors);
    requireNonEmptyString(credit.role, `${creditLabel}.role`, errors);
    requireNonEmptyString(credit.name, `${creditLabel}.name`, errors);
  });
}

function validateAlbumFields(manifest, { published }, errors) {
  const label = 'album.json';
  if (!isPlainObject(manifest)) {
    errors.push(`${label} must contain a JSON object`);
    return;
  }
  checkKeys(
    manifest,
    [
      'version',
      'id',
      'title',
      'artist',
      'releaseDate',
      'description',
      'copyright',
      'publication',
      'credits',
      'artwork',
      'tracks',
      ...(published ? ['audioStandard'] : []),
    ],
    label,
    errors,
  );
  if (manifest.version !== MANIFEST_VERSION) {
    errors.push(`${label}.version must be ${MANIFEST_VERSION}`);
  }
  if (published && manifest.audioStandard !== AUDIO_SPEC.version) {
    errors.push(
      `${label}.audioStandard must be ${AUDIO_SPEC.version} (current audio standard version)`,
    );
  }
  if (!isValidAlbumId(manifest.id)) {
    errors.push(`${label}.id must be a lowercase filesystem-safe slug matching ${ALBUM_ID_PATTERN}`);
  }
  requireNonEmptyString(manifest.title, `${label}.title`, errors);
  requireNonEmptyString(manifest.artist, `${label}.artist`, errors);
  if (manifest.releaseDate !== undefined && !isValidReleaseDate(manifest.releaseDate)) {
    errors.push(`${label}.releaseDate must be YYYY or a real calendar date YYYY-MM-DD`);
  }
  for (const field of ['description', 'copyright', 'publication']) {
    optionalNonEmptyString(manifest, field, label, errors);
  }
  validateCredits(manifest.credits, `${label}.credits`, errors);
  validateArtwork(manifest.artwork, published, errors);
  validateTracks(manifest.tracks, published, errors);
}

function validateArtwork(artwork, published, errors) {
  const label = 'album.json.artwork';
  if (!isPlainObject(artwork)) {
    errors.push(`${label} must be an object with a cover entry`);
    return;
  }
  checkKeys(artwork, ['cover', 'back'], label, errors);
  if (!isPlainObject(artwork.cover)) {
    errors.push(`${label}.cover must be an object`);
  } else if (published) {
    validatePublishedArtworkEntry(artwork.cover, 'cover', true, errors);
  } else {
    validateSourceArtworkEntry(artwork.cover, 'cover', true, errors);
  }
  if (artwork.back !== undefined) {
    if (!isPlainObject(artwork.back)) {
      errors.push(`${label}.back must be an object when present`);
    } else if (published) {
      validatePublishedArtworkEntry(artwork.back, 'back', false, errors);
    } else {
      validateSourceArtworkEntry(artwork.back, 'back', false, errors);
    }
  }
}

function validateSourceArtworkEntry(entry, key, requireAlt, errors) {
  const label = `album.json.artwork.${key}`;
  checkKeys(entry, ['source', 'alt', 'credits'], label, errors);
  if (!isSafeRelativePath(entry.source)) {
    errors.push(`${label}.source must be a safe relative path inside the source directory`);
  } else if (
    !SOURCE_ARTWORK_EXTENSIONS.some((extension) => entry.source.toLowerCase().endsWith(extension))
  ) {
    errors.push(`${label}.source must use one of ${SOURCE_ARTWORK_EXTENSIONS.join(', ')}`);
  }
  if (requireAlt) {
    requireNonEmptyString(entry.alt, `${label}.alt`, errors);
  } else {
    optionalNonEmptyString(entry, 'alt', label, errors);
  }
  optionalNonEmptyString(entry, 'credits', label, errors);
}

function validArtworkDimensions(entry, label, errors) {
  const widthOk = requirePositiveInteger(entry.width, `${label}.width`, errors);
  const heightOk = requirePositiveInteger(entry.height, `${label}.height`, errors);
  return widthOk && heightOk;
}

function validatePublishedArtworkEntry(entry, key, isCover, errors) {
  const label = `album.json.artwork.${key}`;
  if (key === 'cover') {
    checkKeys(entry, ['src', 'width', 'height', 'alt', 'credits', 'variants'], label, errors);
    if (entry.src !== 'artwork/cover.webp') {
      errors.push(`${label}.src must be "artwork/cover.webp"`);
    }
    requireNonEmptyString(entry.alt, `${label}.alt`, errors);
  } else {
    checkKeys(entry, ['src', 'width', 'height', 'alt', 'credits'], label, errors);
    if (entry.src !== 'artwork/back.webp') {
      errors.push(`${label}.src must be "artwork/back.webp"`);
    }
    optionalNonEmptyString(entry, 'alt', label, errors);
  }
  validArtworkDimensions(entry, label, errors);
  if (Number.isInteger(entry.width) && Number.isInteger(entry.height)) {
    const longest = Math.max(entry.width, entry.height);
    const maxLongSide =
      key === 'cover' ? ARTWORK_SPEC.coverMaxLongSide : ARTWORK_SPEC.backMaxLongSide;
    if (longest > maxLongSide) {
      errors.push(
        `${label} must not exceed ${maxLongSide} px on its longest side (got ${longest} px)`,
      );
    }
  }
  optionalNonEmptyString(entry, 'credits', label, errors);

  if (!isCover || entry.variants === undefined) return;
  if (!Array.isArray(entry.variants) || entry.variants.length === 0) {
    errors.push(`${label}.variants must be a non-empty array when present`);
    return;
  }
  const sources = new Set([entry.src]);
  const mainLongest = Math.max(entry.width, entry.height);
  entry.variants.forEach((variant, index) => {
    const variantLabel = `${label}.variants[${index}]`;
    if (!isPlainObject(variant)) {
      errors.push(`${variantLabel} must be an object`);
      return;
    }
    checkKeys(variant, ['src', 'width', 'height'], variantLabel, errors);
    if (
      !isSafeRelativePath(variant.src) ||
      !variant.src.startsWith('artwork/') ||
      !variant.src.endsWith('.webp')
    ) {
      errors.push(`${variantLabel}.src must be a safe artwork/*.webp path`);
    } else {
      if (sources.has(variant.src)) {
        errors.push(`${variantLabel}.src duplicates another artwork asset: ${variant.src}`);
      }
      sources.add(variant.src);
    }
    if (
      Number.isInteger(variant.width) &&
      !ARTWORK_SPEC.variantWidths.includes(variant.width)
    ) {
      errors.push(
        `${variantLabel}.width must be one of ${ARTWORK_SPEC.variantWidths.join(', ')}`,
      );
    }
    if (Number.isInteger(variant.width)) {
      const expectedSrc = `artwork/cover-${variant.width}.webp`;
      if (variant.src !== expectedSrc) {
        errors.push(`${variantLabel}.src must be "${expectedSrc}"`);
      }
    }
    if (validArtworkDimensions(variant, variantLabel, errors) && mainLongest > 0) {
      if (Math.max(variant.width, variant.height) >= mainLongest) {
        errors.push(`${variantLabel} must be smaller than the main cover artwork`);
      }
    }
  });
}

function validateTracks(tracks, published, errors) {
  const label = 'album.json.tracks';
  if (!Array.isArray(tracks) || tracks.length === 0) {
    errors.push(`${label} must be a non-empty array`);
    return;
  }
  const numbers = new Set();
  const sources = new Set();
  tracks.forEach((track, index) => {
    const trackLabel = `${label}[${index}]`;
    if (!isPlainObject(track)) {
      errors.push(`${trackLabel} must be an object`);
      return;
    }
    checkKeys(
      track,
      ['number', 'title', 'bonus', 'credits', published ? 'src' : 'source', ...(published ? ['duration'] : [])],
      trackLabel,
      errors,
    );
    if (!Number.isInteger(track.number) || track.number < 1) {
      errors.push(`${trackLabel}.number must be a positive integer`);
    } else {
      if (numbers.has(track.number)) {
        errors.push(`duplicate track number ${track.number} in ${label}`);
      }
      numbers.add(track.number);
      if (track.number !== index + 1) {
        errors.push(`${label} must be numbered sequentially 1..N in order (index ${index} is ${track.number})`);
      }
    }
    requireNonEmptyString(track.title, `${trackLabel}.title`, errors);
    if (track.bonus !== undefined && typeof track.bonus !== 'boolean') {
      errors.push(`${trackLabel}.bonus must be a boolean when present`);
    }
    validateCredits(track.credits, `${trackLabel}.credits`, errors);

    const pathKey = published ? 'src' : 'source';
    const pathValue = track[pathKey];
    if (!isSafeRelativePath(pathValue)) {
      errors.push(`${trackLabel}.${pathKey} must be a safe relative path`);
    } else if (sources.has(pathValue)) {
      errors.push(`${trackLabel}.${pathKey} duplicates another track source: ${pathValue}`);
    } else {
      sources.add(pathValue);
    }
    if (published) {
      if (Number.isInteger(track.number) && track.number >= 1) {
        const expected = `audio/${pad2(track.number)}.m4a`;
        if (track.src !== expected) {
          errors.push(`${trackLabel}.src must be "${expected}"`);
        }
      }
      if (typeof track.duration !== 'number' || !Number.isFinite(track.duration) || track.duration <= 0) {
        errors.push(`${trackLabel}.duration must be a finite number of seconds greater than 0`);
      }
    }
  });
}

export function validateSourceManifest(manifest) {
  const errors = [];
  validateAlbumFields(manifest, { published: false }, errors);
  return errors;
}

export function validatePublishedAlbumManifest(manifest) {
  const errors = [];
  validateAlbumFields(manifest, { published: true }, errors);
  return errors;
}

export function validateCatalogDocument(document) {
  const errors = [];
  const label = 'catalog.json';
  if (!isPlainObject(document)) {
    errors.push(`${label} must contain a JSON object`);
    return errors;
  }
  checkKeys(document, ['version', 'albums'], label, errors);
  if (document.version !== CATALOG_VERSION) errors.push(`${label}.version must be ${CATALOG_VERSION}`);
  if (!Array.isArray(document.albums) || document.albums.length === 0) {
    errors.push(`${label}.albums must be a non-empty array of album IDs in presentation order`);
    return errors;
  }
  const seen = new Set();
  document.albums.forEach((id, index) => {
    if (!isValidAlbumId(id)) {
      errors.push(`${label}.albums[${index}] must be a lowercase filesystem-safe album ID`);
      return;
    }
    if (seen.has(id)) errors.push(`duplicate album ID ${JSON.stringify(id)} in ${label}.albums`);
    seen.add(id);
  });
  return errors;
}

function formatIssues(issues) {
  return issues.join('\n- ');
}

export function resolveJsonFile(rootReal, relPath, label) {
  if (!isSafeRelativePath(relPath)) throw new Error(`${label} has an unsafe path: ${JSON.stringify(relPath)}`);
  const resolved = resolve(rootReal, ...relPath.split('/'));
  if (!resolved.startsWith(rootReal + sep)) throw new Error(`${label} escapes ${rootReal}`);
  let stat;
  try {
    stat = lstatSync(resolved);
  } catch {
    throw new Error(`${label} not found: ${relPath}`);
  }
  if (stat.isSymbolicLink()) throw new Error(`${label} must not be a symbolic link: ${relPath}`);
  if (!stat.isFile()) throw new Error(`${label} is not a regular file: ${relPath}`);
  const real = realpathSync(resolved);
  if (!real.startsWith(rootReal + sep)) throw new Error(`${label} escapes ${rootReal}`);
  return real;
}

export function resolveContainedFile(rootReal, relPath, label) {
  if (!isSafeRelativePath(relPath)) {
    throw new Error(`${label} must be a safe relative path inside the source directory: ${JSON.stringify(relPath)}`);
  }
  let current = rootReal;
  for (const segment of relPath.split('/')) {
    current = join(current, segment);
    let stat;
    try {
      stat = lstatSync(current);
    } catch {
      throw new Error(`${label} not found: ${relPath}`);
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`${label} must not traverse a symbolic link: ${relPath}`);
    }
  }
  const real = realpathSync(current);
  if (!real.startsWith(rootReal + sep)) throw new Error(`${label} escapes the source directory: ${relPath}`);
  const stat = statSync(real);
  if (!stat.isFile()) throw new Error(`${label} is not a regular file: ${relPath}`);
  return { path: real, bytes: stat.size };
}

export function readJsonFile(realPath, label) {
  let text;
  try {
    text = readFileSync(realPath, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read ${label}: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`);
  }
}

export function sha256File(file) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(file, 'r');
  try {
    let bytes;
    while ((bytes = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytes));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

export function resolveRealDirectory(dir, label) {
  let real;
  try {
    real = realpathSync(dir);
  } catch {
    throw new Error(`${label} not found: ${dir}`);
  }
  if (!statSync(real).isDirectory()) throw new Error(`${label} is not a directory: ${dir}`);
  return real;
}

export function loadSourceAlbum(sourceDir) {
  const sourceRoot = resolveRealDirectory(sourceDir, 'Source album directory');
  const manifestPath = resolveJsonFile(sourceRoot, 'album.json', 'source manifest album.json');
  const manifest = readJsonFile(manifestPath, 'source manifest album.json');
  const errors = validateSourceManifest(manifest);
  if (errors.length > 0) {
    throw new Error(`Invalid source manifest album.json:\n- ${formatIssues(errors)}`);
  }
  const resolveEntry = (entry, key) => {
    const resolved = resolveContainedFile(
      sourceRoot,
      entry.source,
      `artwork.${key}.source (${entry.source})`,
    );
    return { ...entry, sourcePath: resolved.path, sourceBytes: resolved.bytes };
  };
  const artwork = { cover: resolveEntry(manifest.artwork.cover, 'cover') };
  if (manifest.artwork.back) artwork.back = resolveEntry(manifest.artwork.back, 'back');

  const seenSources = new Map();
  const tracks = manifest.tracks.map((track) => {
    const resolved = resolveContainedFile(
      sourceRoot,
      track.source,
      `track ${track.number} source (${track.source})`,
    );
    if (seenSources.has(resolved.path)) {
      throw new Error(
        `Ambiguous source-to-track mapping: track ${track.number} and track ${seenSources.get(resolved.path)} both resolve to ${track.source}`,
      );
    }
    seenSources.set(resolved.path, track.number);
    return { ...track, sourcePath: resolved.path, sourceBytes: resolved.bytes };
  });
  return { sourceRoot, manifest, artwork, tracks };
}

export function checkPublicationSize(totalBytes, files = []) {
  const errors = [];
  const warnings = [];
  if (!Number.isFinite(totalBytes) || totalBytes < 0) {
    errors.push(`published site size is invalid: ${String(totalBytes)}`);
  } else if (totalBytes > PUBLICATION_LIMITS.siteMaxBytes) {
    errors.push(
      `${totalBytes} bytes (${(totalBytes / 1e6).toFixed(1)} MB) exceeds the GitHub Pages 1 GB published site limit (${PUBLICATION_LIMITS.siteMaxBytes} bytes)`,
    );
  } else if (totalBytes >= PUBLICATION_LIMITS.siteWarningBytes) {
    warnings.push(
      `${totalBytes} bytes (${(totalBytes / 1e6).toFixed(1)} MB) is at or above the 800 MB early warning threshold (80% of the GitHub Pages 1 GB published site limit)`,
    );
  }
  for (const file of files) {
    if (!Number.isFinite(file.bytes) || file.bytes < 0) {
      errors.push(`${file.path} has an invalid file size: ${String(file.bytes)}`);
    } else if (file.bytes > PUBLICATION_LIMITS.fileMaxBytes) {
      errors.push(
        `${file.path} is ${file.bytes} bytes (${(file.bytes / 1048576).toFixed(1)} MiB), exceeding GitHub's 100 MiB hard per-file limit`,
      );
    } else if (file.bytes >= PUBLICATION_LIMITS.fileWarningBytes) {
      warnings.push(
        `${file.path} is ${file.bytes} bytes (${(file.bytes / 1048576).toFixed(1)} MiB), at or above GitHub's 50 MiB per-file warning threshold`,
      );
    }
  }
  return { errors, warnings };
}
