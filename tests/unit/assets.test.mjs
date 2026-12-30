// Canonical delivery assets after the multi-album migration: site/catalog.json
// lists albums in presentation order ("19-22"), each album lives at
// site/albums/<id>/ with album.json + artwork/*.webp + audio/NN.m4a, and the
// legacy site/album.js + site/audio + site/artwork layout is gone. The ten
// migrated .m4a files must stay byte-identical to the pre-migration assets
// (SHA-256 pinned below from reports/19-22.json, which recorded the hashes of
// the original encodes); cover files keep their names/dimensions. Container
// checks parse MP4 boxes directly, so no FFmpeg is needed at test runtime.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { sha256File, validateCatalogDocument, validatePublishedAlbumManifest } from '../../tools/catalog.mjs';
import { verifyAlbumDirectory } from '../../tools/verify-catalog.mjs';

const SITE_ROOT = resolve(fileURLToPath(new URL('../../site', import.meta.url)));
const ALBUM_DIR = resolve(SITE_ROOT, 'albums', '19-22');
const AUDIO_DIR = resolve(ALBUM_DIR, 'audio');
const ARTWORK_DIR = resolve(ALBUM_DIR, 'artwork');
const EXPECTED_AUDIO = Array.from({ length: 10 }, (_, i) => `${String(i + 1).padStart(2, '0')}.m4a`);

// Byte-identical migration pins (reports/19-22.json output hashes).
const EXPECTED_AUDIO_SHA256 = [
  'bd842d913bf03602c0b6a9a11cb3c5da0b547f87963c04596d842517872638ad',
  '0e0628b8f2c83596e5bee4bc8acfc18070d0e101b7329a8caa5e46778c75cca5',
  'b68056a38f22c456f10dd9261e025c90b94391ddb226e68bbe657ac1d5bea871',
  '878e93a4ad244f04062770838400b3a6017cf709dbc6e8c4b982c50b0f875b14',
  'acbb418ead7d1065397935ccce81f3538b3cd44193425a8af92baf45204a2405',
  '672eddbe1f3ee10b02dcb7cb14f63990fbd5eb3ea1c4d7f09e56a050dcf32d5a',
  '66f1007e3ec744ea484352cad4976cc3bafa904e6b17c1c8b4b489a7a85c7e9b',
  'f959f1b83ab73186207e74a5ed06a0c0c6aa4a7040eb6050550664db2fa9ee2b',
  '0e7dbb8e4da6499a29f9e7e1b0fc9fdea19765a48ffa1588f00a63fbc571e87c',
  'bd462f3ffdf7c9cdc821fbc1afe66de2cccb12ad2a323e996a893410f69132ac',
];

// Migrated metadata: title/duration/credits/bonus preserved per track.
const EXPECTED_TRACKS = [
  { number: 1, title: 'Parabola Lotu', duration: 112.419342, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
  { number: 2, title: '3Bit', duration: 311.761678, credits: [{ role: 'Mix & Master', name: 'Tech' }] },
  { number: 3, title: 'Szpony', duration: 210.833356, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
  { number: 4, title: 'Tora! Tora!', duration: 279.753537, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
  { number: 5, title: 'Ale Szczerze...', duration: 177.272744, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
  { number: 6, title: 'Pozytywka', duration: 160.370385, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
  { number: 7, title: 'Mój Taniec', duration: 268.146077, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
  { number: 8, title: 'X-Razy', duration: 261.58161, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
  { number: 9, title: 'Środki Masowego Peklażu', duration: 220.106009, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
  {
    number: 10,
    title: 'Hypnotic-Tattoo',
    duration: 214.475102,
    bonus: true,
    credits: [{ role: 'Mix & Master', name: 'Hugiz' }],
  },
];

function readJson(rel) {
  return JSON.parse(readFileSync(resolve(SITE_ROOT, rel), 'utf8'));
}

// Independent NWP release identity (finding 3): the real-catalog smoke
// follows whatever catalog.json lists, so it cannot catch this release
// silently disappearing or its year drifting. Membership only — never pin
// the total catalog length, so a third release can still be appended.
function assertNwpRelease(catalog, album) {
  assert.deepEqual(validateCatalogDocument(catalog), [], 'catalog.json must stay a valid catalog document');
  assert.ok(catalog.albums.includes('nwp'), 'catalog.json must keep nwp membership (release must not silently disappear)');
  assert.deepEqual(validatePublishedAlbumManifest(album), [], 'nwp album.json must stay a valid published manifest');
  assert.equal(album.id, 'nwp');
  assert.equal(album.artist, 'Tech');
  assert.equal(album.title, '(N)asz (W)spólny (P)rojekt');
  assert.equal(album.releaseDate, '2016', 'nwp releaseDate must stay 2016');
  assert.equal(album.tracks.length, 33, 'nwp must keep 33 tracks');
  const bonus = album.tracks[32];
  assert.equal(bonus.number, 33);
  assert.equal(bonus.title, 'Mantua');
  assert.equal(bonus.bonus, true, 'nwp track 33 Mantua must stay flagged bonus');
  assert.equal(album.artwork.cover.src, 'artwork/cover.webp');
  assert.equal(album.artwork.back?.src, 'artwork/back.webp', 'nwp must supply back artwork');
}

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

// Dimension parsing mirrors tools/verify-catalog.mjs (VP8X/VP8 /VP8L).
function webpDimensions(buffer, label) {
  assert.equal(buffer.toString('ascii', 0, 4), 'RIFF', `${label}: RIFF header`);
  assert.equal(buffer.toString('ascii', 8, 12), 'WEBP', `${label}: WEBP header`);
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunk = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const payload = offset + 8;
    assert.ok(payload + size <= buffer.length, `${label}: truncated ${chunk}`);
    if (chunk === 'VP8X') {
      return { width: buffer.readUIntLE(payload + 4, 3) + 1, height: buffer.readUIntLE(payload + 7, 3) + 1 };
    }
    if (chunk === 'VP8 ') {
      return {
        width: buffer.readUInt16LE(payload + 6) & 0x3fff,
        height: buffer.readUInt16LE(payload + 8) & 0x3fff,
      };
    }
    if (chunk === 'VP8L') {
      const bits = buffer.readUInt32LE(payload + 1);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    offset = payload + size + (size % 2);
  }
  assert.fail(`${label}: no VP8/VP8L/VP8X chunk`);
}

test('catalog.json is version 1 listing 19-22 among unique album ids matching site/albums dirs; legacy layout gone', () => {
  // Membership/consistency only: routine album imports append to the catalog,
  // so this test must not pin the catalog to exactly ["19-22"].
  const catalog = readJson('catalog.json');
  assert.equal(catalog.version, 1);
  assert.ok(Array.isArray(catalog.albums) && catalog.albums.length > 0, 'albums is a non-empty array');
  assert.ok(catalog.albums.includes('19-22'), '19-22 remains in the catalog');
  assert.equal(new Set(catalog.albums).size, catalog.albums.length, 'catalog album ids are unique');
  for (const id of catalog.albums) {
    assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `catalog id ${id} is a filesystem-safe slug`);
  }
  assert.deepEqual(
    readdirSync(resolve(SITE_ROOT, 'albums')).sort(),
    [...catalog.albums].sort(),
    'site/albums directories match the catalog ids exactly',
  );
  assert.equal(existsSync(resolve(SITE_ROOT, 'album.js')), false, 'site/album.js removed (no duplicate metadata)');
  assert.equal(existsSync(resolve(SITE_ROOT, 'audio')), false, 'site/audio removed; audio lives under albums/<id>/');
  assert.equal(existsSync(resolve(SITE_ROOT, 'artwork')), false, 'site/artwork removed; artwork lives under albums/<id>/');
});

test('19-22 album.json preserves identity, artwork and all ten tracks (titles/durations/credits/bonus)', () => {
  const album = readJson('albums/19-22/album.json');
  assert.equal(album.version, 1);
  assert.equal(album.audioStandard, 1);
  assert.equal(album.id, '19-22');
  assert.equal(album.artist, 'Tech');
  assert.equal(album.title, '19:22', 'title is not a time counter');
  assert.equal(album.releaseDate, '2026');
  assert.deepEqual(album.artwork.cover.src, 'artwork/cover.webp');
  assert.equal(album.artwork.cover.width, 960);
  assert.equal(album.artwork.cover.height, 960);
  assert.match(album.artwork.cover.alt, /19:22/);
  assert.deepEqual(
    album.artwork.cover.variants.map((variant) => [variant.src, variant.width, variant.height]),
    [
      ['artwork/cover-128.webp', 128, 128],
      ['artwork/cover-320.webp', 320, 320],
      ['artwork/cover-640.webp', 640, 640],
    ],
  );
  // Published back artwork (6853x4096 source capped at 1920): canonical src,
  // exact standard dimensions, and a real Polish alt — not a placeholder,
  // not the cover alt reused.
  assert.equal(album.artwork.back.src, 'artwork/back.webp');
  assert.equal(album.artwork.back.width, 1920);
  assert.equal(album.artwork.back.height, 1148);
  assert.equal(typeof album.artwork.back.alt, 'string');
  assert.ok(album.artwork.back.alt.trim().length >= 24, 'back alt must be a substantive description');
  assert.match(album.artwork.back.alt, /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/, 'back alt must be Polish text');
  assert.notEqual(album.artwork.back.alt, album.artwork.cover.alt, 'back alt describes the back, not the cover');
  assert.deepEqual(validatePublishedAlbumManifest(album), [], '19-22 manifest with back artwork validates cleanly');
  const report = JSON.parse(readFileSync(resolve(SITE_ROOT, '..', 'reports', '19-22.json'), 'utf8'));
  assert.deepEqual(report.artwork, album.artwork, 'reports/19-22.json artwork must match album.json artwork exactly');
  assert.equal(album.tracks.length, 10);
  for (const [index, expected] of EXPECTED_TRACKS.entries()) {
    const track = album.tracks[index];
    assert.equal(track.number, expected.number, `track ${expected.number}: number`);
    assert.equal(track.title, expected.title, `track ${expected.number}: title`);
    assert.equal(track.duration, expected.duration, `track ${expected.number}: duration`);
    assert.deepEqual(track.credits, expected.credits, `track ${expected.number}: credits`);
    assert.equal(track.bonus, expected.bonus ?? undefined, `track ${expected.number}: bonus`);
    assert.equal(track.src, `audio/${String(expected.number).padStart(2, '0')}.m4a`, `track ${expected.number}: src`);
  }
  const sumSeconds = album.tracks.reduce((sum, track) => sum + track.duration, 0);
  assert.equal(Math.round(sumSeconds / 60), 37, `rounded album minutes from summed durations (${sumSeconds}s)`);
});

test('independent NWP release regression: catalog membership, identity, year, 33 tracks with Mantua bonus, supplied front/back artwork', () => {
  const catalog = readJson('catalog.json');
  const album = readJson('albums/nwp/album.json');
  assertNwpRelease(catalog, album);

  // File integrity is the existing catalog verifier's job (MP4 boxes/sizes,
  // WebP dimensions, exact published file set) — reused, not duplicated.
  const nwpDir = resolve(SITE_ROOT, 'albums', 'nwp');
  const result = verifyAlbumDirectory(nwpDir, 'nwp');
  assert.equal(result.manifestValid, true, `nwp manifest must verify: ${result.errors.join('; ')}`);
  assert.deepEqual(result.errors, [], 'nwp directory must pass existing verify-catalog file-integrity checks');
  for (const entry of [album.artwork.cover, album.artwork.back]) {
    assert.ok(statSync(resolve(nwpDir, entry.src)).isFile(), `${entry.src}: supplied artwork file exists`);
    assert.ok(statSync(resolve(nwpDir, entry.src)).size > 0, `${entry.src}: supplied artwork is non-empty`);
  }

  // Mutation proofs on in-memory copies only (never the real tree): the
  // same assertions must reject a silently removed release and a wrong
  // year, yet still allow a third release to be appended.
  assert.throws(
    () => assertNwpRelease({ version: 1, albums: catalog.albums.filter((id) => id !== 'nwp') }, album),
    /nwp membership/,
    'silently removing nwp from the catalog must fail',
  );
  assert.throws(
    () => assertNwpRelease(catalog, { ...album, releaseDate: '2015' }),
    /2016/,
    'changing the nwp year to 2015 must fail',
  );
  assertNwpRelease({ version: 1, albums: [...catalog.albums, 'third-release'] }, album);
});

test('all ten migrated .m4a files are byte-identical to the pre-migration encodes', () => {
  const files = readdirSync(AUDIO_DIR).sort();
  assert.deepEqual(files, [...EXPECTED_AUDIO].sort(), 'albums/19-22/audio must hold exactly 01.m4a..10.m4a');
  for (const [index, file] of EXPECTED_AUDIO.entries()) {
    const filePath = resolve(AUDIO_DIR, file);
    const stat = statSync(filePath);
    assert.ok(stat.isFile() && stat.size > 0, `${file}: non-empty file`);
    assert.equal(sha256File(filePath), EXPECTED_AUDIO_SHA256[index], `${file}: SHA-256 pin (byte-identical migration)`);
    // AAC-LC at 256 kb/s ~= 32 kB/s.
    const duration = EXPECTED_TRACKS[index].duration;
    const bytesPerSecond = stat.size / duration;
    assert.ok(
      bytesPerSecond > 30_000 && bytesPerSecond < 36_000,
      `${file}: ${stat.size} bytes over ${duration}s is ${Math.round(bytesPerSecond)} B/s, not ~256 kb/s AAC`,
    );
  }
});

test('every .m4a is a faststart MP4 container carrying an mp4a (AAC) sample entry', () => {
  for (const file of EXPECTED_AUDIO) {
    const buffer = readFileSync(resolve(AUDIO_DIR, file));
    const boxes = topLevelBoxes(buffer);
    const types = boxes.map((box) => box.type);
    assert.equal(boxes[0]?.type, 'ftyp', `${file}: first box must be ftyp`);
    assert.ok(boxes[0].size >= 16, `${file}: ftyp must carry at least one compatible brand`);
    const ftyp = boxes[0];
    const majorBrand = buffer.toString('ascii', ftyp.offset + 8, ftyp.offset + 12);
    assert.ok(
      ['M4A ', 'mp42', 'MP42', 'mp41', 'isom', 'iso2'].includes(majorBrand),
      `${file}: unexpected major brand ${JSON.stringify(majorBrand)}`,
    );
    assert.ok(types.includes('moov'), `${file}: moov box missing`);
    assert.ok(types.includes('mdat'), `${file}: mdat box missing`);
    assert.ok(
      boxes.find((box) => box.type === 'moov').offset < boxes.find((box) => box.type === 'mdat').offset,
      `${file}: moov must precede mdat (faststart)`,
    );
    const moov = boxes.find((box) => box.type === 'moov');
    const moovBytes = buffer.subarray(moov.offset, moov.offset + moov.size);
    assert.ok(moovBytes.includes(Buffer.from('mp4a', 'ascii')), `${file}: no mp4a sample entry in moov`);
  }
});

test('migrated artwork files are exactly the cover set plus back.webp and their WebP dimensions match album.json', () => {
  const album = readJson('albums/19-22/album.json');
  const files = readdirSync(ARTWORK_DIR).sort();
  assert.deepEqual(files, ['back.webp', 'cover-128.webp', 'cover-320.webp', 'cover-640.webp', 'cover.webp']);
  const entries = [album.artwork.cover, ...album.artwork.cover.variants, album.artwork.back];
  for (const entry of entries) {
    const buffer = readFileSync(resolve(ALBUM_DIR, entry.src));
    assert.ok(buffer.length > 0, `${entry.src}: non-empty`);
    assert.deepEqual(
      webpDimensions(buffer, entry.src),
      { width: entry.width, height: entry.height },
      `${entry.src}: WebP dimensions match metadata`,
    );
  }
});

test('album directory contains exactly album.json + audio + artwork (no legacy/master files)', () => {
  assert.deepEqual(readdirSync(ALBUM_DIR).sort(), ['album.json', 'artwork', 'audio']);
});

test('boot markup carries the dynamic-catalog contract: hidden catalog/album views, hidden transport, shared notice, back link, no picker', () => {
  const html = readFileSync(resolve(SITE_ROOT, 'index.html'), 'utf8');
  // Both views start hidden (boot/loading/failure) and are shown by app.js
  // for the resolved route only; the catalog list is populated from the
  // validated manifests, so no catalog links are hard-coded in markup.
  assert.match(html, /<main[^>]*data-album-view[^>]*\bhidden\b/, 'album view hidden during boot');
  assert.match(html, /data-catalog-view[^>]*\bhidden\b/, 'catalog view hidden during boot');
  assert.ok(html.includes('data-catalog-list'), 'catalog list container present (links are generated)');
  // Transport aside is always in DOM (single player implementation) but
  // starts hidden: it is shown only in the album view, never on the
  // catalog. Exactly one shared notice subtree exists in boot markup; it
  // may be relocated between a page slot and a transport slot at runtime
  // so loading/catalog notices stay usable without the player while
  // playback errors stay with the transport. Placement itself is owned by
  // the e2e viewport tests — cardinality here must never duplicate.
  const transportTag = html.match(/<aside[^>]*data-player[^>]*>/)?.[0] ?? '';
  assert.ok(transportTag, 'transport aside present in DOM');
  assert.match(transportTag, /data-status="loading"/, 'transport starts in loading status');
  assert.match(transportTag, /\bhidden\b/, 'transport starts hidden (album views only)');
  const countElementsWithAttr = (attr) =>
    (html.match(new RegExp(`<[^>]*\\b${attr}(?:\\s[^>]*)?>`, 'g')) ?? []).length;
  for (const attr of ['data-notice', 'data-status-text', 'data-retry', 'data-restart', 'data-live']) {
    assert.equal(
      countElementsWithAttr(attr),
      1,
      `exactly one boot-markup [${attr}] element (notice may move slots, never duplicate)`,
    );
  }
  assert.match(html, /data-status-text>Ładowanie albumów…</, 'initial loading text in notice');
  // The native picker is replaced by the catalog: no picker markup at all.
  // The album view carries a real relative back link to the catalog.
  assert.doesNotMatch(html, /data-album-picker|data-album-select|id="album-select"/, 'picker markup removed');
  assert.match(html, /<h1[^>]*>[\s\S]*?OusGroup[\s\S]*?<\/h1>/, 'catalog landing heading is the restrained OusGroup h1');
  assert.match(html, /<h[2-6][^>]*>[\s\S]*?Dyskografia[\s\S]*?<\/h[2-6]>/, 'discography section heading present');
  assert.ok(html.includes('data-cover-stage'), 'album artwork stage hook present');
  assert.ok(html.includes('data-cover-back'), 'album back artwork hook present');
  assert.ok(html.includes('data-artwork-toggle'), 'front/back artwork toggle hook present');
  assert.match(html, /data-back-link/, 'back link hook present');
  assert.match(html, /href="\.\/"[^>]*>Wszystkie albumy<\/a>/, 'back link href="./" with text "Wszystkie albumy"');
  for (const attr of [
    'data-play-toggle',
    'data-prev',
    'data-next',
    'data-seek',
    'data-retry',
    'data-restart',
    'data-live',
    'data-volume-box',
    'data-catalog-view',
    'data-catalog-list',
    'data-back-link',
    'data-mute',
    'data-volume',
    'data-now-title',
    'data-state-text',
    'data-elapsed',
    'data-total',
    'data-credits',
    'data-artist',
    'data-album-title',
    'data-album-meta',
    'data-cover',
    'data-cover-fallback',
    'data-cover-stage',
    'data-cover-back',
    'data-artwork-toggle',
  ]) {
    assert.ok(html.includes(attr), `index.html must contain ${attr}`);
  }
  assert.doesNotMatch(html, /src="album\.js"|from '\.\/album\.js'/, 'app must not load the removed album.js');
  assert.doesNotMatch(html, /\/audio\/\d+\.m4a/, 'no hard-coded legacy audio URLs in markup');
});

test('favicon link discovers to a local self-contained SVG in site/', () => {
  const html = readFileSync(resolve(SITE_ROOT, 'index.html'), 'utf8');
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
