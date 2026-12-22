// Manual audio verification command: checks site/audio/NN.m4a (or a candidate
// output directory) against the canonical AAC-LC 256 kb/s specification.
// Usage: node tools/verify-audio.mjs [audio-dir]
// FFmpeg/ffprobe are required only when this tool or encode-audio.mjs runs;
// ordinary development, npm test and deployment never invoke them.
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { album } from '../site/album.js';

export const AUDIO_SPEC = Object.freeze({
  codec: 'aac',
  profile: 'LC',
  codecTag: 'mp4a',
  container: 'mp4',
  majorBrand: 'M4A',
  sampleRate: 44100,
  channels: 2,
  minBitrate: 240000,
  maxBitrate: 280000,
  durationTolerance: 0.001,
  maxTruePeakDb: -1.0,
});

export function runAudioTool(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(
        `${command} not found; install FFmpeg (ffmpeg and ffprobe) to encode or verify audio`,
      );
    }
    const detail = String(error.stderr ?? '').trim().replace(/\s*\n\s*/g, ' | ') || error.message;
    throw new Error(`${command} failed: ${detail}`);
  }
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

export function decodeAudio(file) {
  try {
    runAudioTool('ffmpeg', [
      '-v', 'error', '-xerror', '-nostdin', '-i', file,
      '-map', '0:a:0', '-f', 'null', '-',
    ]);
  } catch (error) {
    throw new Error(`${basename(file)}: ${error.message}`);
  }
}

export function parseTruePeakOutput(output) {
  let maxLinear = 0;
  let found = false;
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('lavfi.r128.true_peak=')) continue;
    const raw = trimmed.slice('lavfi.r128.true_peak='.length).trim();
    const linear = Number(raw);
    if (
      !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw) ||
      !Number.isFinite(linear) ||
      linear < 0 ||
      (linear === 0 && found)
    ) {
      throw new Error(`Invalid true-peak measurement: ${JSON.stringify(raw)}`);
    }
    // ebur128 emits a 0.000 placeholder on the first frame before measuring.
    if (linear === 0) continue;
    found = true;
    if (linear > maxLinear) maxLinear = linear;
  }
  if (!found) throw new Error('No true-peak measurement found in FFmpeg output');
  const truePeakDb = 20 * Math.log10(maxLinear);
  if (!Number.isFinite(truePeakDb)) throw new Error('True-peak measurement is not finite');
  return truePeakDb;
}

export function validateTruePeak(truePeakDb, ceilingDb = AUDIO_SPEC.maxTruePeakDb) {
  if (typeof truePeakDb !== 'number' || !Number.isFinite(truePeakDb)) {
    return [`true peak measurement is invalid: ${String(truePeakDb)}`];
  }
  if (typeof ceilingDb !== 'number' || !Number.isFinite(ceilingDb)) {
    return [`true peak ceiling is invalid: ${String(ceilingDb)}`];
  }
  if (truePeakDb > ceilingDb) {
    return [`true peak ${truePeakDb.toFixed(3)} dBTP exceeds ${ceilingDb} dBTP ceiling`];
  }
  return [];
}

export function measureDecodedTruePeak(file) {
  try {
    return parseTruePeakOutput(
      runAudioTool('ffmpeg', [
        '-v', 'error', '-xerror', '-nostdin', '-i', file,
        '-map', '0:a:0',
        '-af',
        'ebur128=peak=true:metadata=1,ametadata=mode=print:key=lavfi.r128.true_peak:file=-',
        '-f', 'null', '-',
      ]),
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

function trackTitle(track) {
  return `${track.title}${track.bonus ? ' (Bonus Track)' : ''}`;
}

export function expectedTags(track) {
  return {
    artist: album.artist,
    album: album.title,
    track: `${track.number}/${album.tracks.length}`,
    title: trackTitle(track),
  };
}

export function validateAudioInfo(info, { track, sourceDuration = track.duration } = {}) {
  const streams = info?.streams ?? [];
  const stream = streams[0] ?? {};
  const format = info?.format ?? {};
  const formatName = String(format.format_name ?? '');
  const majorBrand = String(format.tags?.major_brand ?? '').trim();
  const encodedDuration = Number(format.duration);
  const encodedBitrate = Number(stream.bit_rate ?? format.bit_rate);
  const errors = [];

  if (streams.length !== 1 || Number(format.nb_streams) !== 1) {
    errors.push(`expected exactly one stream, found ${streams.length}`);
  }
  if (stream.codec_type !== 'audio') {
    errors.push(`stream is ${JSON.stringify(stream.codec_type)}, expected "audio"`);
  }
  if (stream.codec_name !== AUDIO_SPEC.codec) {
    errors.push(`codec is ${JSON.stringify(stream.codec_name)}, expected "aac"`);
  }
  if (stream.profile !== AUDIO_SPEC.profile) {
    errors.push(`profile is ${JSON.stringify(stream.profile)}, expected AAC-LC ("LC")`);
  }
  if (stream.codec_tag_string !== AUDIO_SPEC.codecTag) {
    errors.push(`codec tag is ${JSON.stringify(stream.codec_tag_string)}, expected "mp4a"`);
  }
  if (!formatName.split(',').includes(AUDIO_SPEC.container)) {
    errors.push(`container is ${JSON.stringify(formatName)}, expected MP4/M4A`);
  }
  if (majorBrand !== AUDIO_SPEC.majorBrand) {
    errors.push(`major brand is ${JSON.stringify(majorBrand)}, expected "M4A"`);
  }
  if (Number(stream.sample_rate) !== AUDIO_SPEC.sampleRate) {
    errors.push(`sample rate is ${stream.sample_rate}, expected ${AUDIO_SPEC.sampleRate} Hz`);
  }
  if (Number(stream.channels) !== AUDIO_SPEC.channels) {
    errors.push(`channels is ${stream.channels}, expected ${AUDIO_SPEC.channels}`);
  }
  if (
    !Number.isFinite(encodedBitrate) ||
    encodedBitrate < AUDIO_SPEC.minBitrate ||
    encodedBitrate > AUDIO_SPEC.maxBitrate
  ) {
    errors.push(
      `bitrate ${encodedBitrate} b/s is outside ${AUDIO_SPEC.minBitrate}-${AUDIO_SPEC.maxBitrate} b/s`,
    );
  }
  if (
    !Number.isFinite(encodedDuration) ||
    Math.abs(encodedDuration - sourceDuration) > AUDIO_SPEC.durationTolerance
  ) {
    errors.push(
      `duration ${encodedDuration} s differs from ${sourceDuration} s by more than ${AUDIO_SPEC.durationTolerance} s`,
    );
  }
  const tags = { ...format.tags, ...stream.tags };
  for (const [key, expected] of Object.entries(expectedTags(track))) {
    if (tags[key] !== expected) {
      errors.push(`tag ${key} is ${JSON.stringify(tags[key])}, expected ${JSON.stringify(expected)}`);
    }
  }
  return errors;
}

export function verifyEncodedAudio(file, { track, sourceDuration = track.duration } = {}) {
  const truePeakDb = measureDecodedTruePeak(file);
  const info = probeAudio(file);
  const errors = validateAudioInfo(info, { track, sourceDuration });
  errors.push(...validateTruePeak(truePeakDb));
  try {
    verifyFastStart(file);
  } catch (error) {
    errors.push(error.message);
  }
  if (errors.length > 0) {
    throw new Error(`${basename(file)}: ${errors.join('; ')}`);
  }
  const format = info.format ?? {};
  const stream = info.streams?.[0] ?? {};
  return {
    format,
    stream,
    duration: Number(format.duration),
    bitrate: Number(stream.bit_rate ?? format.bit_rate),
    truePeakDb,
  };
}

function main() {
  const audioDir = resolve(
    process.argv[2] ?? fileURLToPath(new URL('../site/audio', import.meta.url)),
  );
  if (!existsSync(audioDir) || !statSync(audioDir).isDirectory()) {
    throw new Error(`Audio directory not found: ${audioDir}`);
  }
  runAudioTool('ffmpeg', ['-version']);
  runAudioTool('ffprobe', ['-version']);
  const failures = [];
  let totalBytes = 0;
  let passed = 0;
  for (const track of album.tracks) {
    const stem = String(track.number).padStart(2, '0');
    const file = resolve(audioDir, `${stem}.m4a`);
    if (!existsSync(file)) {
      failures.push(`Missing audio asset for track ${track.number}: ${file}`);
      continue;
    }
    try {
      const result = verifyEncodedAudio(file, { track });
      const bytes = statSync(file).size;
      totalBytes += bytes;
      passed += 1;
      console.log(
        `${stem}.m4a: AAC-LC, ${result.stream.sample_rate} Hz, ${result.stream.channels} ch, ` +
          `${Math.round(result.bitrate / 1000)} kb/s, ${result.duration.toFixed(6)} s, ` +
          `true peak ${result.truePeakDb.toFixed(3)} dBTP, faststart OK`,
      );
    } catch (error) {
      failures.push(error.message);
    }
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error(`ERROR: ${failure}`);
    console.error(`Audio verification failed: ${failures.length} of ${album.tracks.length} track(s).`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `Verified ${passed} AAC-LC .m4a asset(s) (256 kb/s target): ${totalBytes} bytes total.`,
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
