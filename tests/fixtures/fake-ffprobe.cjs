#!/usr/bin/env node
// Orchestration-only fake ffprobe for tests/unit/import-album.test.mjs.
// Answers from $FAKE_TOOL_CONFIG (lossless sources, artwork) and the state
// file the fake ffmpeg recorded for encoded .m4a outputs ($FAKE_TOOL_STATE).
// Every invocation is appended to $FAKE_TOOL_LOG. Real probing lives in
// tests/integration/ only.
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync(process.env.FAKE_TOOL_CONFIG, 'utf8'));

try {
  fs.appendFileSync(process.env.FAKE_TOOL_LOG, JSON.stringify({ tool: 'ffprobe', args }) + '\n');
} catch {
  // logging must not break the fake
}

if (args[0] === '-version') {
  console.log('ffprobe version fake-1.0 (orchestration only)');
  process.exit(0);
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(process.env.FAKE_TOOL_STATE, 'utf8'));
  } catch {
    return {};
  }
}

const input = args[args.length - 1];
const base = path.basename(input);
const joined = args.join(' ');

if (joined.includes('width,height')) {
  const artwork = (config.artwork || {})[base];
  if (!artwork) {
    console.error(`fake ffprobe: unknown artwork ${input}`);
    process.exit(1);
  }
  console.log(
    JSON.stringify({
      streams: [
        {
          codec_name: artwork.codec || 'png',
          codec_type: 'video',
          width: artwork.width,
          height: artwork.height,
          pix_fmt: 'bgra',
        },
      ],
      format: { format_name: artwork.codec || 'png', nb_streams: 1 },
      // Optional embedded-ICC fixture (artwork.iccProfile: true): frames
      // carry an ICC profile side-data entry, as ffprobe frame
      // side_data_list reports it, for the sRGB-assumption warning.
      frames: artwork.iccProfile
        ? [
            {
              side_data_list: [
                { side_data_type: 'ICC profile', name: 'icc', size: artwork.iccProfileBytes ?? 564 },
              ],
            },
          ]
        : [],
    }),
  );
  process.exit(0);
}

if (base.endsWith('.m4a')) {
  const entry = readState()[base];
  if (!entry) {
    console.error(`fake ffprobe: no encoded state for ${input}`);
    process.exit(1);
  }
  console.log(
    JSON.stringify({
      streams: [
        {
          codec_type: 'audio',
          codec_name: 'aac',
          profile: 'LC',
          codec_tag_string: 'mp4a',
          sample_rate: String(entry.sampleRate),
          channels: 2,
          bit_rate: String(entry.bitrateBps ?? 256000),
          tags: entry.tags,
        },
      ],
      format: {
        format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
        duration: String(entry.duration),
        nb_streams: 1,
        bit_rate: String(entry.bitrateBps ?? 256000),
        tags: { major_brand: 'M4A ', ...entry.tags },
      },
    }),
  );
  process.exit(0);
}

const source = (config.sources || {})[base];
if (!source) {
  console.error(`fake ffprobe: unknown source ${input}`);
  process.exit(1);
}
console.log(
  JSON.stringify({
    streams: [
      {
        codec_type: 'audio',
        codec_name: source.codec || 'pcm_s16le',
        sample_rate: String(source.sampleRate),
        channels: source.channels ?? 2,
        bit_rate: '1411200',
        tags: {},
      },
    ],
    format: {
      format_name: source.container || 'wav',
      duration: String(source.duration),
      nb_streams: 1,
      bit_rate: '1411200',
      tags: {},
    },
  }),
);
