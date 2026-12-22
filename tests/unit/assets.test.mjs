// Canonical delivery assets: exactly one AAC .m4a per album track, no
// legacy MP3/Ogg/FLAC delivery files. Metadata comes from site/album.js
// (no second manifest); container checks parse MP4 boxes directly, so no
// FFmpeg is needed at test runtime. Full decode/codec validation happens
// via the manual tools/verify-audio.mjs command (also reused by
// tools/encode-audio.mjs), not here.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { album } from '../../site/album.js';

const SITE_ROOT = resolve(fileURLToPath(new URL('../../site', import.meta.url)));
const AUDIO_DIR = resolve(SITE_ROOT, 'audio');
const EXPECTED_FILES = Array.from({ length: 10 }, (_, i) => `${String(i + 1).padStart(2, '0')}.m4a`);

// Walk top-level MP4 boxes: [type, offset, size]. Handles the 64-bit
// largesize form; a size of 0 means "to end of file" (only legal last).
function topLevelBoxes(buffer) {
  const boxes = [];
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    if (size === 1) {
      size = Number(buffer.readBigUInt64BE(offset + 8));
      assert.ok(Number.isSafeInteger(size) && size >= 16, `${type}: bad largesize`);
    } else if (size === 0) {
      size = buffer.length - offset;
    }
    assert.ok(size >= 8 && offset + size <= buffer.length, `${type} box at ${offset} overruns file`);
    boxes.push({ type, offset, size });
    offset += size;
  }
  assert.equal(offset, buffer.length, 'boxes must tile the file exactly');
  return boxes;
}

test('all ten album tracks reference exactly one existing, non-empty canonical .m4a', () => {
  assert.equal(album.tracks.length, 10);
  const referenced = new Set();
  for (const [index, track] of album.tracks.entries()) {
    const stem = String(index + 1).padStart(2, '0');
    assert.equal(track.sources, undefined, `track ${stem}: no sources map`);
    assert.equal(track.src, `audio/${stem}.m4a`, `track ${stem}: canonical src`);
    referenced.add(track.src);

    const filePath = resolve(SITE_ROOT, track.src);
    assert.ok(existsSync(filePath), `track ${stem}: asset missing: ${track.src} (resolved ${filePath})`);
    const stat = statSync(filePath);
    assert.ok(stat.isFile(), `track ${stem}: asset is not a file: ${track.src}`);
    assert.ok(stat.size > 0, `track ${stem}: asset is empty: ${track.src}`);

    // AAC-LC at 256 kb/s ~= 32 kB/s. A generous band around that catches
    // truncated, wrong-bitrate and placeholder files without depending on
    // exact encoder padding.
    const bytesPerSecond = stat.size / track.duration;
    assert.ok(
      bytesPerSecond > 20_000 && bytesPerSecond < 44_000,
      `track ${stem}: ${stat.size} bytes over ${track.duration}s is ${Math.round(bytesPerSecond)} B/s, not ~256 kb/s AAC`,
    );
  }
  assert.equal(referenced.size, 10, 'exactly 10 distinct canonical asset paths');
});

test('site/audio contains exactly the ten .m4a files and no legacy delivery assets', () => {
  const files = readdirSync(AUDIO_DIR).sort();
  assert.deepEqual(files, [...EXPECTED_FILES].sort(), 'site/audio must hold exactly 01.m4a..10.m4a');
  for (const file of files) {
    assert.doesNotMatch(file, /\.(mp3|ogg|flac|wav|opus)$/i, `legacy delivery asset present: ${file}`);
  }
});

test('every .m4a is a faststart MP4 container carrying an mp4a (AAC) sample entry', () => {
  for (const file of EXPECTED_FILES) {
    const buffer = readFileSync(resolve(AUDIO_DIR, file));
    const boxes = topLevelBoxes(buffer);
    const types = boxes.map((box) => box.type);
    const label = file;

    assert.equal(boxes[0]?.type, 'ftyp', `${label}: first box must be ftyp`);
    assert.ok(boxes[0].size >= 16, `${label}: ftyp must carry at least one compatible brand`);

    const ftyp = boxes[0];
    const majorBrand = buffer.toString('ascii', ftyp.offset + 8, ftyp.offset + 12);
    assert.ok(
      ['M4A ', 'mp42', 'MP42', 'mp41', 'isom', 'iso2'].includes(majorBrand),
      `${label}: unexpected major brand ${JSON.stringify(majorBrand)}`,
    );

    assert.ok(types.includes('moov'), `${label}: moov box missing`);
    assert.ok(types.includes('mdat'), `${label}: mdat box missing`);
    // Faststart: the moov metadata precedes the media data, so playback
    // can begin (and seek) without downloading the whole file first.
    assert.ok(
      boxes.find((box) => box.type === 'moov').offset < boxes.find((box) => box.type === 'mdat').offset,
      `${label}: moov must precede mdat (faststart)`,
    );

    const moov = boxes.find((box) => box.type === 'moov');
    const moovBytes = buffer.subarray(moov.offset, moov.offset + moov.size);
    assert.ok(moovBytes.includes(Buffer.from('mp4a', 'ascii')), `${label}: no mp4a sample entry in moov`);
  }
});

test('album metadata derives once: release year 2026, 10 tracks, summed durations round to 37 min; 19:22 stays the title', () => {
  assert.equal(album.artist, 'Tech');
  assert.equal(album.title, '19:22', 'title is not a time counter');
  const year = album.year ?? album.releaseYear;
  assert.equal(year, 2026, 'site/album.js must expose the 2026 release year (year or releaseYear)');
  assert.equal(album.tracks.length, 10);
  const sumSeconds = album.tracks.reduce((sum, track) => sum + track.duration, 0);
  assert.ok(album.tracks.every((track) => Number.isFinite(track.duration) && track.duration > 0));
  assert.equal(Math.round(sumSeconds / 60), 37, `rounded album minutes from summed durations (${sumSeconds}s)`);
});

test('static index.html already matches the rendered meta line, and its favicon link discovers to a local self-contained SVG in site/', () => {
  const html = readFileSync(resolve(SITE_ROOT, 'index.html'), 'utf8');

  const metaText = html
    .match(/<p[^>]*class="[^"]*album-meta[^"]*"[^>]*>([\s\S]*?)<\/p>/)?.[1]
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  assert.ok(metaText, 'static .album-meta paragraph must exist');
  assert.match(metaText, /OusGroup/);
  assert.match(metaText, /2026/);
  assert.match(metaText, /10 utworów/);
  assert.match(metaText, /37 min/, 'static meta must not flash the old m:ss total before JS renders');
  assert.doesNotMatch(metaText, /36:56/);
  assert.doesNotMatch(metaText, /\d+:\d{2}/, 'album total is rounded minutes here, not m:ss');

  const iconTag = html.match(/<link[^>]*rel=["']icon["'][^>]*>/)?.[0];
  assert.ok(iconTag, 'index.html must contain a <link rel="icon">');
  const href = iconTag.match(/href=["']([^"']+)["']/)?.[1];
  assert.ok(href, 'favicon link must have an href');
  assert.ok(!href.startsWith('/'), `favicon href must be relative, not root-absolute: ${href}`);
  assert.ok(!/^(https?:)?\/\//i.test(href), `favicon href must be local, not remote: ${href}`);
  assert.ok(href.endsWith('.svg'), `favicon must be an SVG: ${href}`);

  const faviconPath = resolve(SITE_ROOT, href);
  assert.ok(existsSync(faviconPath), `favicon asset missing: ${href} (resolved ${faviconPath})`);
  assert.ok(statSync(faviconPath).size > 0, 'favicon asset is empty');
  const svg = readFileSync(faviconPath, 'utf8');
  assert.match(svg, /<svg[\s>]/, 'favicon must be an SVG document');
  assert.match(svg, /OUS/, 'favicon must carry the OUS letters');
  assert.match(svg, /#(ff8a3d|072125|f7ead7)/i, 'favicon must use the current palette');
  assert.doesNotMatch(svg, /(?:href|src)\s*=\s*["']https?:\/\//i, 'favicon must be self-contained (no remote references)');
});
