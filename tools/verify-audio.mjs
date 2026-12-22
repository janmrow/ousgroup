// Audio verification: FFmpeg/ffprobe probing, complete decoding, True Peak
// measurement and canonical AAC/M4A checks. FFmpeg/ffprobe are required only
// when this tool or the importer runs; npm test and the site never invoke them.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  bitrateWarnings,
  formatTruePeakDb,
  pad2,
  parseTruePeakOutput,
  validateAudioInfo,
  validateTruePeak,
} from './audio-policy.mjs';
import {
  readJsonFile,
  resolveContainedFile,
  resolveJsonFile,
  resolveRealDirectory,
  validateCatalogDocument,
  validatePublishedAlbumManifest,
} from './catalog.mjs';

export {
  AUDIO_SPEC,
  LOSSLESS_SOURCE_CODECS,
  bitrateWarnings,
  encodingArgs,
  expectedTags,
  formatGainDb,
  formatTruePeakDb,
  isTruePeakMeasurement,
  parseTruePeakOutput,
  sourceSummary,
  trackTitle,
  validateAudioInfo,
  validateFileSize,
  validateGainDb,
  validateLosslessSource,
  validateMeasuredBitrate,
  validateTruePeak,
} from './audio-policy.mjs';

export function runAudioTool(command, args, { includeStderr = false } = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    // ebur128 emits per-frame metadata/true-peak output; long tracks can
    // exceed Node's 1 MiB default while staying far below this bounded cap.
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    if (result.error.code === 'ENOENT') {
      throw new Error(
        `${command} not found; install FFmpeg (ffmpeg and ffprobe) to encode or verify audio`,
      );
    }
    if (result.error.code === 'ENOBUFS') {
      throw new Error(`${command} output exceeded the bounded 64 MiB capture limit`);
    }
    throw new Error(`${command} failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail =
      String(result.stderr ?? '').trim().replace(/\s*\n\s*/g, ' | ') ||
      `exit code ${String(result.status)}`;
    throw new Error(`${command} failed: ${detail}`);
  }
  const stdout = String(result.stdout ?? '').trim();
  if (!includeStderr) return stdout;
  return `${stdout}\n${String(result.stderr ?? '')}`;
}

export function audioToolVersions() {
  const firstLine = (command) => runAudioTool(command, ['-version']).split(/\r?\n/)[0]?.trim() ?? '';
  return {
    ffmpeg: firstLine('ffmpeg'),
    ffprobe: firstLine('ffprobe'),
  };
}

export function probeAudio(file) {
  try {
    return JSON.parse(
      runAudioTool('ffprobe', [
        '-v', 'error',
        '-show_entries',
        'stream=index,codec_type,codec_name,profile,codec_tag_string,sample_rate,channels,channel_layout,bits_per_sample,bits_per_raw_sample,bit_rate,duration:stream_tags=artist,album,track,title:format=format_name,format_long_name,duration,bit_rate,size,nb_streams:format_tags=artist,album,track,title,major_brand',
        '-of', 'json',
        file,
      ]),
    );
  } catch (error) {
    throw new Error(`${basename(file)}: ${error.message}`);
  }
}

export function probeImage(file) {
  try {
    return JSON.parse(
      runAudioTool('ffprobe', [
        '-v', 'error',
        '-show_frames',
        '-read_intervals', '%+#1',
        '-show_entries',
        'stream=codec_name,codec_type,width,height,pix_fmt:frame=side_data_list:frame_tags=:format=format_name,duration,size,nb_streams',
        '-of', 'json',
        file,
      ]),
    );
  } catch (error) {
    throw new Error(`${basename(file)}: ${error.message}`);
  }
}

export function measureDecodedTruePeak(file) {
  try {
    return parseTruePeakOutput(
      runAudioTool(
        'ffmpeg',
        [
          '-hide_banner', '-nostats', '-v', 'info', '-xerror', '-nostdin', '-i', file,
          '-map', '0:a:0',
          '-af',
          'ebur128=peak=true:metadata=1,ametadata=mode=print:key=lavfi.r128.true_peak:file=-',
          '-f', 'null', '-',
        ],
        { includeStderr: true },
      ),
    );
  } catch (error) {
    throw new Error(`${basename(file)}: ${error.message}`);
  }
}

export function readTopLevelAtoms(file) {
  const fd = openSync(file, 'r');
  try {
    const size = statSync(file).size;
    const header = Buffer.alloc(16);
    const atoms = [];
    let offset = 0;
    while (offset < size) {
      const bytes = readSync(fd, header, 0, 16, offset);
      if (bytes < 8) throw new Error(`Truncated MP4 atom at byte ${offset}`);
      let atomSize = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);
      let headerSize = 8;
      if (atomSize === 1) {
        if (bytes < 16) throw new Error(`Truncated MP4 atom header at byte ${offset}`);
        atomSize = header.readUInt32BE(8) * 4294967296 + header.readUInt32BE(12);
        headerSize = 16;
      } else if (atomSize === 0) {
        atomSize = size - offset;
      }
      if (atomSize < headerSize || offset + atomSize > size) {
        throw new Error(`Invalid MP4 atom size for ${type} at byte ${offset}`);
      }
      atoms.push({ type, offset, size: atomSize });
      offset += atomSize;
    }
    if (offset !== size) throw new Error('MP4 atoms do not cover the whole file');
    return atoms;
  } finally {
    closeSync(fd);
  }
}

export function verifyFastStart(file) {
  const atoms = readTopLevelAtoms(file);
  if (atoms[0]?.type !== 'ftyp') throw new Error('Missing MP4 ftyp atom');
  const moov = atoms.findIndex((atom) => atom.type === 'moov');
  const mdat = atoms.findIndex((atom) => atom.type === 'mdat');
  if (moov === -1 || mdat === -1 || moov > mdat) {
    throw new Error('MP4 is not fast-start (moov must precede mdat)');
  }
  return atoms;
}

export function inspectEncodedAudio(
  file,
  { album, track, sourceDuration = track?.duration, sampleRate } = {},
) {
  // ebur128 traverses the full decoded stream with -xerror while collecting
  // per-frame peaks, so a separate decode-to-null pass would decode twice.
  const truePeakDb = measureDecodedTruePeak(file);
  const info = probeAudio(file);
  const bytes = statSync(file).size;
  const errors = validateAudioInfo(info, {
    track,
    album,
    sourceDuration,
    sampleRate,
    fileBytes: bytes,
  });
  try {
    verifyFastStart(file);
  } catch (error) {
    errors.push(error.message);
  }
  const format = info.format ?? {};
  const stream = info.streams?.[0] ?? {};
  const bitrate = Number(stream.bit_rate ?? format.bit_rate);
  return {
    info,
    format,
    stream,
    duration: Number(format.duration),
    bitrate,
    truePeakDb,
    bytes,
    errors,
    warnings: bitrateWarnings(bitrate, track ? `track ${pad2(track.number)}` : ''),
    passesTruePeak: validateTruePeak(truePeakDb).length === 0,
  };
}

export function verifyEncodedAudio(
  file,
  { album, track, sourceDuration = track.duration, sampleRate } = {},
) {
  const result = inspectEncodedAudio(file, { album, track, sourceDuration, sampleRate });
  const errors = [...result.errors, ...validateTruePeak(result.truePeakDb)];
  if (errors.length > 0) {
    throw new Error(`${basename(file)}: ${errors.join('; ')}`);
  }
  return {
    format: result.format,
    stream: result.stream,
    duration: result.duration,
    bitrate: result.bitrate,
    truePeakDb: result.truePeakDb,
    bytes: result.bytes,
    warnings: result.warnings,
  };
}

export function verifyAlbumAudio(albumDir, album, log = console.log) {
  const root = resolveRealDirectory(albumDir, 'Album directory');
  const failures = [];
  const warnings = [];
  let totalBytes = 0;
  let passed = 0;
  for (const track of album.tracks) {
    let file;
    try {
      file = resolveContainedFile(root, track.src, `track ${track.number} audio`).path;
    } catch (error) {
      failures.push(error.message);
      continue;
    }
    try {
      const result = verifyEncodedAudio(file, { album, track });
      totalBytes += result.bytes;
      passed += 1;
      for (const warning of result.warnings) {
        warnings.push(warning);
        log(`WARNING: ${warning}`);
      }
      log(
        `${album.id}/${track.src}: AAC-LC, ${result.stream.sample_rate} Hz, ` +
          `${result.stream.channels} ch, ${Math.round(result.bitrate / 1000)} kb/s, ` +
          `${result.duration.toFixed(6)} s, true peak ${formatTruePeakDb(result.truePeakDb)}, faststart OK`,
      );
    } catch (error) {
      failures.push(error.message);
    }
  }
  return { passed, failures, warnings, totalBytes };
}

function loadProductionCatalog(siteRoot) {
  const root = resolveRealDirectory(siteRoot, 'Site directory');
  const catalogPath = resolveJsonFile(root, 'catalog.json', 'catalog.json');
  const catalog = readJsonFile(catalogPath, 'catalog.json');
  const errors = validateCatalogDocument(catalog);
  if (errors.length > 0) throw new Error(`Invalid catalog.json:\n- ${errors.join('\n- ')}`);
  return { root, catalog };
}

function loadAlbumFromDir(albumDir) {
  const root = resolveRealDirectory(albumDir, 'Album directory');
  const manifestPath = resolveJsonFile(root, 'album.json', 'album.json');
  const album = readJsonFile(manifestPath, 'album.json');
  const errors = validatePublishedAlbumManifest(album);
  if (errors.length > 0) throw new Error(`Invalid album.json:\n- ${errors.join('\n- ')}`);
  return { root, album };
}

function main() {
  const siteRoot = resolve(fileURLToPath(new URL('../site', import.meta.url)));
  const target = process.argv[2];
  let albums;
  if (target) {
    const direct = resolve(target);
    if (existsSync(direct) && statSync(direct).isDirectory()) {
      albums = [loadAlbumFromDir(direct)];
    } else {
      const { root, catalog } = loadProductionCatalog(siteRoot);
      if (!catalog.albums.includes(target)) {
        throw new Error(
          `Album "${target}" is not in catalog.json; pass an album ID or a directory containing album.json`,
        );
      }
      const dir = join(root, 'albums', target);
      const { album } = loadAlbumFromDir(dir);
      albums = [{ root: dir, album }];
    }
  } else {
    const { root, catalog } = loadProductionCatalog(siteRoot);
    albums = catalog.albums.map((id) => {
      const dir = join(root, 'albums', id);
      const { album } = loadAlbumFromDir(dir);
      if (album.id !== id) {
        throw new Error(`Album directory ${id} contains album.json with id ${JSON.stringify(album.id)}`);
      }
      return { root: dir, album };
    });
  }

  audioToolVersions();
  const failures = [];
  let totalBytes = 0;
  let totalTracks = 0;
  let passed = 0;
  for (const { root, album } of albums) {
    const result = verifyAlbumAudio(root, album);
    totalBytes += result.totalBytes;
    totalTracks += album.tracks.length;
    passed += result.passed;
    failures.push(...result.failures);
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error(`ERROR: ${failure}`);
    console.error(`Audio verification failed: ${failures.length} of ${totalTracks} track(s).`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `Verified ${passed} AAC-LC .m4a asset(s) across ${albums.length} album(s) ` +
      `(256 kb/s target): ${totalBytes} bytes total.`,
  );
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
