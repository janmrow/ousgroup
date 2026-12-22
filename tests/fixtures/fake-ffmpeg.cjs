#!/usr/bin/env node
// Orchestration-only fake ffmpeg for tests/unit/import-album.test.mjs.
// It NEVER encodes real audio: it parses the argv the tools pass, writes
// structurally valid placeholder outputs (padded MP4 boxes / VP8X WebP),
// records per-output state (gain, tags, true peak) that the fake ffprobe
// reads back, and appends every invocation as a JSON line to
// $FAKE_TOOL_LOG. Behaviour is driven by $FAKE_TOOL_CONFIG:
//   { sources: { "01.wav": {codec,container,sampleRate,channels,duration,truePeakDb,bitrateBps} },
//     (truePeakDb may be null = measured digital silence; bitrateBps is the
//      measured stream bitrate the fake ffprobe reports for encoded output),
//     encode: { mode: "ok"|"garbage"|"no-output"|"hot", overshootDb, alwaysHotDb } }
// Real encoding/verification lives in tests/integration/ only.
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync(process.env.FAKE_TOOL_CONFIG, 'utf8'));

function logInvocation() {
  try {
    fs.appendFileSync(process.env.FAKE_TOOL_LOG, JSON.stringify({ tool: 'ffmpeg', args }) + '\n');
  } catch {
    // logging must not break the fake
  }
}
logInvocation();

if (args[0] === '-version') {
  console.log('ffmpeg version fake-1.0 (orchestration only)');
  process.exit(0);
}

function argAfter(flag) {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(process.env.FAKE_TOOL_STATE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(state) {
  fs.writeFileSync(process.env.FAKE_TOOL_STATE, JSON.stringify(state));
}

function mp4Box(type, payload) {
  const buffer = Buffer.alloc(8 + payload.length);
  buffer.writeUInt32BE(buffer.length, 0);
  buffer.write(type, 4, 'ascii');
  payload.copy(buffer, 8);
  return buffer;
}

function makeMp4Bytes(durationSeconds) {
  const minor = Buffer.alloc(4);
  const ftyp = mp4Box(
    'ftyp',
    Buffer.concat([Buffer.from('M4A ', 'ascii'), minor, Buffer.from('M4A ', 'ascii'), Buffer.from('mp42', 'ascii')]),
  );
  const moovPayload = Buffer.alloc(64);
  Buffer.from('mp4a', 'ascii').copy(moovPayload, 0);
  const moov = mp4Box('moov', moovPayload);
  const targetBytes = Math.max(1024, Math.round(durationSeconds * 32000));
  const mdat = mp4Box('mdat', Buffer.alloc(Math.max(0, targetBytes - ftyp.length - moov.length - 8)));
  return Buffer.concat([ftyp, moov, mdat]);
}

function makeWebpBytes(width, height) {
  const payload = Buffer.alloc(10);
  payload.writeUIntLE(width - 1, 4, 3);
  payload.writeUIntLE(height - 1, 7, 3);
  const chunk = Buffer.alloc(8);
  chunk.write('VP8X', 0, 'ascii');
  chunk.writeUInt32LE(payload.length, 4);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.write('WEBP', 8, 'ascii');
  const riff = Buffer.concat([header, chunk, payload]);
  riff.writeUInt32LE(riff.length - 8, 4);
  return riff;
}

const input = argAfter('-i');
const output = args[args.length - 1];
const joined = args.join(' ');

if (joined.includes('ebur128')) {
  let truePeakDb;
  if (input && input.endsWith('.m4a')) {
    const entry = readState()[path.basename(input)];
    if (!entry) {
      console.error(`fake ffmpeg: no encoded state for ${input}`);
      process.exit(1);
    }
    truePeakDb =
      config.encode && config.encode.mode === 'hot'
        ? (config.encode.alwaysHotDb ?? 0)
        : entry.truePeakDb;
  } else {
    const source = (config.sources || {})[path.basename(input || '')];
    if (!source) {
      console.error(`fake ffmpeg: unknown source ${input}`);
      process.exit(1);
    }
    truePeakDb = source.truePeakDb;
  }
  // Mirror real FFmpeg 8.0.1 ebur128: metadata lines plus a summary block.
  // Silence (null) and very quiet peaks round metadata to 0.000; the summary
  // then carries -inf dBFS (silence) or the finite peak (quiet).
  if (truePeakDb === null) {
    console.log('lavfi.r128.true_peak=0.000');
    console.log('True peak:');
    console.log('  Peak:      -inf dBFS');
  } else if (truePeakDb <= -60) {
    console.log('lavfi.r128.true_peak=0.000');
    console.log('True peak:');
    console.log(`  Peak:      ${truePeakDb.toFixed(1)} dBFS`);
  } else {
    console.log(`lavfi.r128.true_peak=${Math.pow(10, truePeakDb / 20)}`);
    console.log('True peak:');
    console.log(`  Peak:      ${truePeakDb.toFixed(1)} dBFS`);
  }
  process.exit(0);
}

if (args.includes('libwebp')) {
  const match = /scale=(\d+):(\d+)/.exec(argAfter('-vf') || '');
  if (!match) {
    console.error('fake ffmpeg: libwebp call without scale filter');
    process.exit(1);
  }
  fs.writeFileSync(output, makeWebpBytes(Number(match[1]), Number(match[2])));
  process.exit(0);
}

if (args.includes('-c:a')) {
  const encode = config.encode || {};
  const mode = encode.mode || 'ok';
  if (mode === 'no-output') process.exit(0);
  if (mode === 'garbage') {
    fs.writeFileSync(output, 'garbage, not an m4a container');
    process.exit(0);
  }
  const source = (config.sources || {})[path.basename(input || '')];
  if (!source) {
    console.error(`fake ffmpeg: unknown encode input ${input}`);
    process.exit(1);
  }
  const gainMatch = /volume=(-?[\d.]+)dB/.exec(argAfter('-af') || '');
  const gainDb = gainMatch ? Number.parseFloat(gainMatch[1]) : 0;
  const tags = {};
  for (let i = 0; i < args.length - 1; i += 1) {
    if (args[i] === '-metadata') {
      const pair = args[i + 1].split('=');
      tags[pair[0]] = pair.slice(1).join('=');
    }
  }
  const truePeakDb =
    mode === 'hot'
      ? (encode.alwaysHotDb ?? 0)
      : source.truePeakDb === null
        ? null
        : source.truePeakDb + gainDb + (encode.overshootDb || 0);
  fs.writeFileSync(output, makeMp4Bytes(source.duration));
  const state = readState();
  state[path.basename(output)] = {
    gainDb,
    tags,
    duration: source.duration,
    sampleRate: source.sampleRate,
    truePeakDb,
    bitrateBps: source.bitrateBps ?? 256000,
    input: path.basename(input),
  };
  writeState(state);
  process.exit(0);
}

// Full decode to null and every other invocation: succeed silently.
process.exit(0);
