// Manual media helper: derives site/audio/NN.m4a (AAC-LC 256 kb/s) from
// lossless WAV or FLAC masters. Usage: node tools/encode-audio.mjs <masters-dir> [output-dir]
// Refuses to overwrite existing outputs; defaults to site/audio. Not used by
// npm test or deployment; original masters stay outside the repository.
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { album } from '../site/album.js';
import {
  AUDIO_SPEC,
  decodeAudio,
  expectedTags,
  probeAudio,
  runAudioTool,
  verifyEncodedAudio,
} from './verify-audio.mjs';

const TARGET_BITRATE = 256000;
// Smallest uniform reduction (0.1 dB grid) keeping every decoded track <= -1.0 dBTP.
const UNIFORM_GAIN_DB = -3.7;

function main() {
  const [mastersArg, outputArg] = process.argv.slice(2);
  const mastersDir = resolve(mastersArg ?? '');
  if (!mastersArg || !existsSync(mastersDir) || !statSync(mastersDir).isDirectory()) {
    console.error('Usage: node tools/encode-audio.mjs <masters-dir> [output-dir]');
    process.exit(1);
  }

  const audioDir = resolve(outputArg ?? 'site/audio');
  if (audioDir === mastersDir) {
    throw new Error('Output directory must differ from the masters directory');
  }

  const inputFiles = new Map();
  for (const name of readdirSync(mastersDir)) {
    if (!/\.(wav|flac)$/i.test(name)) continue;
    const match = /^(\d{2})\./.exec(name);
    const number = match ? Number(match[1]) : NaN;
    if (!Number.isInteger(number) || inputFiles.has(number)) {
      throw new Error(`Ambiguous or unrecognised lossless master name: ${name}`);
    }
    inputFiles.set(number, join(mastersDir, name));
  }
  if (inputFiles.size !== album.tracks.length) {
    throw new Error(`Expected ${album.tracks.length} WAV/FLAC masters, found ${inputFiles.size}`);
  }

  const jobs = album.tracks.map((track) => {
    const input = inputFiles.get(track.number);
    if (!input) throw new Error(`Missing WAV/FLAC master for track ${track.number}`);
    const stem = String(track.number).padStart(2, '0');
    return {
      track,
      input,
      output: join(audioDir, `${stem}.m4a`),
    };
  });

  for (const job of jobs) {
    if (existsSync(job.output)) {
      throw new Error(`Output already exists for track ${job.track.number}: ${job.output}`);
    }
    if (resolve(job.output) === resolve(job.input)) {
      throw new Error(`Refusing to overwrite source master for track ${job.track.number}`);
    }
    const source = probeAudio(job.input);
    const streams = source.streams ?? [];
    const stream = streams[0] ?? {};
    const lossless = ['flac', 'pcm_s16le', 'pcm_s24le', 'pcm_s32le'].includes(stream.codec_name);
    if (
      streams.length !== 1 ||
      stream.codec_type !== 'audio' ||
      !lossless ||
      Number(stream.channels) !== AUDIO_SPEC.channels ||
      Number(stream.sample_rate) !== AUDIO_SPEC.sampleRate
    ) {
      throw new Error(
        `Unexpected source format for ${job.input}: expected one lossless WAV/FLAC stereo ${AUDIO_SPEC.sampleRate} Hz stream`,
      );
    }
    const sourceDuration = Number(source.format.duration);
    if (
      !Number.isFinite(sourceDuration) ||
      Math.abs(sourceDuration - job.track.duration) > 0.001
    ) {
      throw new Error(
        `Source duration mismatch for ${job.input}: ${sourceDuration} s vs ${job.track.duration} s`,
      );
    }
    decodeAudio(job.input);
    job.source = source;
  }

  mkdirSync(audioDir, { recursive: true });

  const results = [];
  const created = [];
  try {
    for (const job of jobs) {
      const { track, input, output, source } = job;
      const sourceDuration = Number(source.format.duration);
      const tags = expectedTags(track);
      const metadata = Object.entries(tags).flatMap(([key, value]) => ['-metadata', `${key}=${value}`]);
      created.push(output);
      runAudioTool('ffmpeg', [
        '-v', 'error', '-xerror', '-nostdin', '-n', '-i', input,
        '-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1',
        '-af', `volume=${UNIFORM_GAIN_DB}dB`,
        '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', `${TARGET_BITRATE / 1000}k`,
        '-movflags', '+faststart', '-fflags', '+bitexact',
        ...metadata, '-f', 'ipod', output,
      ]);

      const encoded = verifyEncodedAudio(output, { track, sourceDuration });
      results.push({
        number: String(track.number).padStart(2, '0'),
        title: tags.title,
        sourceBytes: statSync(input).size,
        outputBytes: statSync(output).size,
        sourceDuration,
        encodedDuration: encoded.duration,
        bitrate: encoded.bitrate,
        truePeakDb: encoded.truePeakDb,
      });
    }
  } catch (error) {
    for (const file of created) {
      if (existsSync(file)) unlinkSync(file);
    }
    throw error;
  }

  let outputTotal = 0;
  for (const result of results) {
    outputTotal += result.outputBytes;
    console.log(
      `${result.number} ${result.title}: ${result.outputBytes} B, ` +
        `${Math.round(result.bitrate / 1000)} kb/s, ` +
        `${result.sourceDuration.toFixed(6)} s -> ${result.encodedDuration.toFixed(6)} s, ` +
        `true peak ${result.truePeakDb.toFixed(3)} dBTP`,
    );
  }
  const duration = results.reduce((sum, result) => sum + result.sourceDuration, 0);
  console.log(
    `Total: ${results.length} tracks, ${duration.toFixed(3)} s, ` +
      `${outputTotal} B (${Math.round((outputTotal * 8) / duration)} b/s avg), ` +
      `target ${TARGET_BITRATE / 1000} kb/s AAC-LC, ` +
      `uniform gain ${UNIFORM_GAIN_DB} dB, ceiling ${AUDIO_SPEC.maxTruePeakDb} dBTP`,
  );
  console.log(`Largest: ${Math.max(...results.map((result) => result.outputBytes))} B`);
}

try {
  main();
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
