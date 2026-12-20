// Every album entry must reference existing, non-empty audio assets.
// Metadata comes from site/album.js (no second manifest); this needs no
// FFmpeg and no WAV masters.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { album } from '../../site/album.js';

const SITE_ROOT = resolve(fileURLToPath(new URL('../../site', import.meta.url)));

const EXTENSIONS = { mp3: '.mp3', opus: '.ogg', flac: '.flac' };

test('all ten album tracks reference existing, non-empty MP3, Opus and FLAC assets', () => {
  assert.equal(album.tracks.length, 10);
  const referenced = new Set();
  for (const track of album.tracks) {
    for (const format of ['mp3', 'opus', 'flac']) {
      const rel = track.sources?.[format];
      assert.equal(typeof rel, 'string', `track ${track.number}: missing ${format} source`);
      assert.ok(rel.endsWith(EXTENSIONS[format]), `track ${track.number}: ${format} source must end with ${EXTENSIONS[format]}: ${rel}`);
      referenced.add(rel);
      const filePath = resolve(SITE_ROOT, rel);
      assert.ok(existsSync(filePath), `track ${track.number}: ${format} asset missing: ${rel} (resolved ${filePath})`);
      const stat = statSync(filePath);
      assert.ok(stat.isFile(), `track ${track.number}: ${format} asset is not a file: ${rel}`);
      assert.ok(stat.size > 0, `track ${track.number}: ${format} asset is empty: ${rel}`);
    }
  }
  assert.equal(referenced.size, 30, 'exactly 30 distinct referenced asset paths (10 tracks x 3 formats)');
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
