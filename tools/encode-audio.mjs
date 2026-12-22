// Manual media helper: derives site/audio/NN.m4a (AAC-LC 256 kb/s) from
// lossless WAV or FLAC masters. Usage: node tools/encode-audio.mjs <masters-dir> [output-dir]
// Refuses to overwrite existing outputs; defaults to site/audio. Not used by
// npm test or deployment; original masters stay outside the repository.
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

import { album } from '../site/album.js';

const TARGET_BITRATE = 256000;
const MIN_OUTPUT_BITRATE = 200000;
const MAX_OUTPUT_BITRATE = 320000;
const DURATION_TOLERANCE = 0.005;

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

  const run = (command, args) =>
    execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

  const probe = (file) =>
    JSON.parse(
      run('ffprobe', [
        '-v', 'error',
        '-show_entries',
        'stream=index,codec_type,codec_name,profile,codec_tag_string,sample_rate,channels,channel_layout,bits_per_sample,bits_per_raw_sample,bit_rate,duration:stream_tags=artist,album,track,title:format=format_name,format_long_name,duration,bit_rate,size,nb_streams:format_tags=artist,album,track,title,major_brand',
        '-of', 'json',
        file,
      ]),
    );

  const decodeCheck = (file) => {
    run('ffmpeg', [
      '-v', 'error', '-xerror', '-nostdin', '-i', file,
      '-map', '0:a:0', '-f', 'null', '-',
    ]);
  };

  const readTopLevelAtoms = (file) => {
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
  };

  const verifyFastStart = (file) => {
    const atoms = readTopLevelAtoms(file);
    if (atoms[0]?.type !== 'ftyp') throw new Error('Missing MP4 ftyp atom');
    const moov = atoms.findIndex((atom) => atom.type === 'moov');
    const mdat = atoms.findIndex((atom) => atom.type === 'mdat');
    if (moov === -1 || mdat === -1 || moov > mdat) {
      throw new Error('MP4 is not fast-start (moov must precede mdat)');
    }
  };

  const tag = (track) => `${track.title}${track.bonus ? ' (Bonus Track)' : ''}`;
  const expectedTags = (track) => ({
    artist: album.artist,
    album: album.title,
    track: `${track.number}/${album.tracks.length}`,
    title: tag(track),
  });

  const verifyTags = (stream, format, track) => {
    const tags = { ...format.tags, ...stream.tags };
    for (const [key, value] of Object.entries(expectedTags(track))) {
      if (tags[key] !== value) {
        throw new Error(`Tag ${key} mismatch for track ${track.number}: ${tags[key]}`);
      }
    }
  };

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
    const source = probe(job.input);
    const streams = source.streams ?? [];
    const stream = streams[0] ?? {};
    const lossless = ['flac', 'pcm_s16le', 'pcm_s24le', 'pcm_s32le'].includes(stream.codec_name);
    if (
      streams.length !== 1 ||
      stream.codec_type !== 'audio' ||
      !lossless ||
      Number(stream.channels) !== 2 ||
      !Number.isInteger(Number(stream.sample_rate)) ||
      Number(stream.sample_rate) <= 0
    ) {
      throw new Error(`Unexpected source format for ${job.input}`);
    }
    const sourceDuration = Number(source.format.duration);
    if (!Number.isFinite(sourceDuration) || Math.abs(sourceDuration - job.track.duration) > 0.001) {
      throw new Error(`Source duration mismatch for ${job.input}`);
    }
    decodeCheck(job.input);
    job.source = source;
  }

  mkdirSync(audioDir, { recursive: true });

  const results = [];
  const created = [];
  try {
    for (const job of jobs) {
      const { track, input, output, source } = job;
      const sourceStream = source.streams[0];
      const sourceDuration = Number(source.format.duration);
      const sourceRate = Number(sourceStream.sample_rate);
      const tags = expectedTags(track);
      const metadata = Object.entries(tags).flatMap(([key, value]) => ['-metadata', `${key}=${value}`]);
      created.push(output);
      run('ffmpeg', [
        '-v', 'error', '-xerror', '-nostdin', '-n', '-i', input,
        '-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1',
        '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '256k',
        '-movflags', '+faststart', '-fflags', '+bitexact',
        ...metadata, '-f', 'ipod', output,
      ]);

      decodeCheck(output);
      const encoded = probe(output);
      const encodedStreams = encoded.streams ?? [];
      const encodedStream = encodedStreams[0] ?? {};
      const encodedDuration = Number(encoded.format.duration);
      const encodedBitrate = Number(encodedStream.bit_rate ?? encoded.format.bit_rate);
      const majorBrand = String(encoded.format.tags?.major_brand ?? '').trim();
      if (
        encodedStreams.length !== 1 ||
        encodedStream.codec_type !== 'audio' ||
        encodedStream.codec_name !== 'aac' ||
        encodedStream.profile !== 'LC' ||
        encodedStream.codec_tag_string !== 'mp4a' ||
        Number(encodedStream.sample_rate) !== sourceRate ||
        Number(encodedStream.channels) !== 2 ||
        Number(encoded.format.nb_streams) !== 1 ||
        !encoded.format.format_name.split(',').includes('mp4') ||
        majorBrand !== 'M4A'
      ) {
        throw new Error(`AAC verification failed for track ${track.number}`);
      }
      if (!Number.isFinite(encodedDuration) || Math.abs(encodedDuration - sourceDuration) > DURATION_TOLERANCE) {
        throw new Error(
          `Duration mismatch for track ${track.number}: ${encodedDuration} s vs ${sourceDuration} s`,
        );
      }
      if (
        !Number.isFinite(encodedBitrate) ||
        encodedBitrate < MIN_OUTPUT_BITRATE ||
        encodedBitrate > MAX_OUTPUT_BITRATE
      ) {
        throw new Error(`Unexpected bitrate for track ${track.number}: ${encodedBitrate}`);
      }
      verifyTags(encodedStream, encoded.format, track);
      verifyFastStart(output);
      results.push({
        number: String(track.number).padStart(2, '0'),
        title: tags.title,
        sourceBytes: statSync(input).size,
        outputBytes: statSync(output).size,
        sourceDuration,
        encodedDuration,
        bitrate: encodedBitrate,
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
        `${result.sourceDuration.toFixed(6)} s -> ${result.encodedDuration.toFixed(6)} s`,
    );
  }
  const duration = results.reduce((sum, result) => sum + result.sourceDuration, 0);
  console.log(
    `Total: ${results.length} tracks, ${duration.toFixed(3)} s, ` +
      `${outputTotal} B (${Math.round((outputTotal * 8) / duration)} b/s avg), ` +
      `target ${TARGET_BITRATE / 1000} kb/s AAC-LC`,
  );
  console.log(`Largest: ${Math.max(...results.map((result) => result.outputBytes))} B`);
}

try {
  main();
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
