// Manual media helper: derives site/audio/NN.ogg (Opus) and NN.flac from WAV masters.
// Usage: node tools/encode-audio.mjs <masters-dir> [output-dir]
// Refuses to overwrite existing outputs; defaults to site/audio. Not used by
// npm test or deployment; original masters stay outside the repository.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { album } from '../site/album.js';

const [mastersArg, outputArg] = process.argv.slice(2);
const mastersDir = resolve(mastersArg ?? '');
if (!mastersArg || !existsSync(mastersDir)) {
  console.error('Usage: node tools/encode-audio.mjs <masters-dir> [output-dir]');
  process.exit(1);
}

const audioDir = resolve(outputArg ?? 'site/audio');
mkdirSync(audioDir, { recursive: true });
const run = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const probe = (file) =>
  JSON.parse(
    run('ffprobe', [
      '-v', 'error',
      '-select_streams', 'a:0',
      '-show_entries',
      'stream=codec_name,sample_rate,channels,bits_per_sample,bits_per_raw_sample,duration,initial_padding:stream_tags=artist,album,track,title:format=format_name,duration:format_tags=artist,album,track,title',
      '-of', 'json',
      file,
    ]),
  );

const pcmHash = (file) => {
  const output = run('ffmpeg', [
    '-v', 'error', '-xerror', '-nostdin', '-i', file,
    '-map', '0:a:0', '-c:a', 'pcm_s16le', '-f', 'hash', '-hash', 'sha256', '-',
  ]);
  return /^SHA256=([0-9a-f]{64})$/.exec(output)?.[1] ?? null;
};

const decodeCheck = (file) => {
  run('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-i', file, '-map', '0:a:0', '-f', 'null', '-']);
};

const tag = (track) => `${track.title}${track.bonus ? ' (Bonus Track)' : ''}`;
const expectedTags = (track) => ({
  artist: album.artist,
  album: album.title,
  track: `${track.number}/10`,
  title: tag(track),
});

const wavFiles = new Map();
for (const name of readdirSync(mastersDir)) {
  if (!/\.wav$/i.test(name)) continue;
  const match = /^(\d{2})\./.exec(name);
  const number = match ? Number(match[1]) : NaN;
  if (!Number.isInteger(number) || wavFiles.has(number)) {
    throw new Error(`Ambiguous or unrecognised WAV master name: ${name}`);
  }
  wavFiles.set(number, join(mastersDir, name));
}
if (wavFiles.size !== album.tracks.length) {
  throw new Error(`Expected ${album.tracks.length} WAV masters, found ${wavFiles.size}`);
}

const jobs = album.tracks.map((track) => {
  const input = wavFiles.get(track.number);
  if (!input) throw new Error(`Missing WAV master for track ${track.number}`);
  const stem = String(track.number).padStart(2, '0');
  return {
    track,
    input,
    ogg: join(audioDir, `${stem}.ogg`),
    flac: join(audioDir, `${stem}.flac`),
  };
});

for (const job of jobs) {
  if (existsSync(job.ogg) || existsSync(job.flac)) {
    throw new Error(`Output already exists for track ${job.track.number}`);
  }
  const source = probe(job.input);
  const stream = source.streams?.[0] ?? {};
  if (
    stream.codec_name !== 'pcm_s16le' ||
    Number(stream.sample_rate) !== 44100 ||
    Number(stream.channels) !== 2 ||
    Number(stream.bits_per_sample) !== 16
  ) {
    throw new Error(`Unexpected source format for ${job.input}`);
  }
  const tolerance = 0.001;
  if (Math.abs(Number(source.format.duration) - job.track.duration) > tolerance) {
    throw new Error(`Source duration mismatch for ${job.input}`);
  }
}

const verifyTags = (stream, format, track) => {
  const tags = { ...format.tags, ...stream.tags };
  for (const [key, value] of Object.entries(expectedTags(track))) {
    if (tags[key] !== value) {
      throw new Error(`Tag ${key} mismatch for ${track.number}: ${tags[key]}`);
    }
  }
};

const results = [];
for (const job of jobs) {
  const { track, input, ogg, flac } = job;
  const tags = expectedTags(track);
  const metadata = Object.entries(tags).flatMap(([key, value]) => ['-metadata', `${key}=${value}`]);
  run('ffmpeg', [
    '-v', 'error', '-xerror', '-nostdin', '-n', '-i', input,
    '-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1',
    '-c:a', 'libopus', '-application', 'audio', '-b:a', '160k', '-vbr', 'on',
    '-compression_level', '10', '-fflags', '+bitexact', ...metadata, '-f', 'ogg', ogg,
  ]);
  run('ffmpeg', [
    '-v', 'error', '-xerror', '-nostdin', '-n', '-i', input,
    '-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1',
    '-c:a', 'flac', '-compression_level', '8', '-fflags', '+bitexact', ...metadata, flac,
  ]);

  const source = probe(input);
  const sourceDuration = Number(source.format.duration);
  decodeCheck(ogg);
  decodeCheck(flac);
  const opus = probe(ogg);
  const lossless = probe(flac);
  const opusStream = opus.streams?.[0] ?? {};
  const flacStream = lossless.streams?.[0] ?? {};
  const opusDuration = Number(opus.format.duration);
  const opusPadding = Number(opusStream.initial_padding ?? 0) / Number(opusStream.sample_rate);
  if (
    opusStream.codec_name !== 'opus' ||
    opus.format.format_name !== 'ogg' ||
    Number(opusStream.sample_rate) !== 48000 ||
    Number(opusStream.channels) !== 2 ||
    Math.abs(opusDuration - opusPadding - sourceDuration) > 0.001
  ) {
    throw new Error(`Opus verification failed for track ${track.number}`);
  }
  verifyTags(opusStream, opus.format, track);
  if (
    flacStream.codec_name !== 'flac' ||
    lossless.format.format_name !== 'flac' ||
    Number(flacStream.sample_rate) !== 44100 ||
    Number(flacStream.channels) !== 2 ||
    Number(flacStream.bits_per_raw_sample) !== 16 ||
    Math.abs(Number(lossless.format.duration) - sourceDuration) > 0.001
  ) {
    throw new Error(`FLAC verification failed for track ${track.number}`);
  }
  verifyTags(flacStream, lossless.format, track);
  const sourceHash = pcmHash(input);
  const flacHash = pcmHash(flac);
  if (!sourceHash || sourceHash !== flacHash) {
    throw new Error(`FLAC PCM hash mismatch for track ${track.number}`);
  }
  results.push({
    number: String(track.number).padStart(2, '0'),
    title: tags.title,
    sourceBytes: statSync(input).size,
    oggBytes: statSync(ogg).size,
    flacBytes: statSync(flac).size,
    sourceDuration,
    opusDuration,
    flacDuration: Number(lossless.format.duration),
    pcmHash: flacHash,
  });
}

let oggTotal = 0;
let flacTotal = 0;
for (const result of results) {
  oggTotal += result.oggBytes;
  flacTotal += result.flacBytes;
  console.log(
    `${result.number} ${result.title}: opus ${result.oggBytes} B (${result.opusDuration.toFixed(6)} s), ` +
      `flac ${result.flacBytes} B (${result.flacDuration.toFixed(6)} s), PCM ${result.pcmHash}`,
  );
}
const duration = results.reduce((sum, result) => sum + result.sourceDuration, 0);
console.log(
  `Total: ${results.length} tracks, ${duration.toFixed(3)} s, ` +
    `Opus ${oggTotal} B (${Math.round((oggTotal * 8) / duration)} b/s avg), FLAC ${flacTotal} B`,
);
console.log(
  `Largest: Opus ${Math.max(...results.map((r) => r.oggBytes))} B, ` +
    `FLAC ${Math.max(...results.map((r) => r.flacBytes))} B`,
);
