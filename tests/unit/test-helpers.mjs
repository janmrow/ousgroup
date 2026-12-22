// Shared builders for the multi-album test suite: synthetic-but-structurally
// valid MP4/WebP bytes (no FFmpeg at test runtime), a minimal published site
// that passes tools/verify-catalog.mjs, a source-album directory for the
// importer, and directory snapshots for byte-identical before/after checks.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

function mp4Box(type, payload) {
  const buffer = Buffer.alloc(8 + payload.length);
  buffer.writeUInt32BE(buffer.length, 0);
  buffer.write(type, 4, 'ascii');
  payload.copy(buffer, 8);
  return buffer;
}

function uint32be(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value, 0);
  return buffer;
}

// Minimal fast-start MP4: ftyp (M4A major brand), moov containing an mp4a
// sample entry, then mdat padded to roughly `durationSeconds` at 256 kb/s so
// the file-size sanity band in tools/audio-policy.mjs accepts it. Boxes tile
// the file exactly.
export function makeMp4Bytes(durationSeconds = 2, { includeMp4a = true } = {}) {
  const ftyp = mp4Box(
    'ftyp',
    Buffer.concat([Buffer.from('M4A ', 'ascii'), uint32be(0), Buffer.from('M4A ', 'ascii'), Buffer.from('mp42', 'ascii')]),
  );
  const moovPayload = Buffer.alloc(64);
  if (includeMp4a) Buffer.from('mp4a', 'ascii').copy(moovPayload, 0);
  const moov = mp4Box('moov', moovPayload);
  const targetBytes = Math.max(1024, Math.round(durationSeconds * 32000));
  const mdatPayloadBytes = Math.max(0, targetBytes - ftyp.length - moov.length - 8);
  const mdat = mp4Box('mdat', Buffer.alloc(mdatPayloadBytes));
  return Buffer.concat([ftyp, moov, mdat]);
}

// Minimal WebP: RIFF/WEBP header + one VP8X chunk carrying the dimensions
// (the layout tools/verify-catalog.mjs parses). Dimensions are exact.
export function makeWebpBytes(width, height) {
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

export function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

// Recursive snapshot: relative path -> sha256 of file bytes ('<dir>' for
// directories). Returns null when the directory does not exist.
export function snapshotTree(dir) {
  if (!existsSync(dir)) return null;
  const entries = {};
  const walk = (current, rel) => {
    const names = readdirSync(current).sort();
    for (const name of names) {
      const full = join(current, name);
      const childRel = rel ? `${rel}/${name}` : name;
      const stat = statSync(full);
      if (stat.isDirectory()) {
        entries[`${childRel}/`] = '<dir>';
        walk(full, childRel);
      } else {
        entries[childRel] = sha256Buffer(readFileSync(full));
      }
    }
  };
  walk(dir, '');
  return entries;
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

// A minimal published site (under `root`) with one existing album that passes
// verifySiteCatalog: the six root files, albums/<id>/ with one 2 s track and
// a 64x64 cover, and reports/<id>.json.
export function writeMinimalSite(root, { albumId = 'existing-1' } = {}) {
  const siteRoot = join(root, 'site');
  const reportsDir = join(root, 'reports');
  const albumDir = join(siteRoot, 'albums', albumId);
  mkdirSync(join(albumDir, 'audio'), { recursive: true });
  mkdirSync(join(albumDir, 'artwork'), { recursive: true });
  mkdirSync(reportsDir, { recursive: true });

  writeFileSync(join(siteRoot, 'index.html'), '<!doctype html><title>fixture</title>\n');
  writeFileSync(join(siteRoot, 'styles.css'), '/* fixture */\n');
  writeFileSync(join(siteRoot, 'app.js'), '// fixture\n');
  writeFileSync(join(siteRoot, 'player.js'), '// fixture\n');
  writeFileSync(join(siteRoot, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><text>OUS</text></svg>\n');
  writeJson(join(siteRoot, 'catalog.json'), { version: 1, albums: [albumId] });

  const manifest = {
    version: 1,
    audioStandard: 1,
    id: albumId,
    title: 'Existing Album',
    artist: 'Existing Artist',
    releaseDate: '2001',
    artwork: {
      cover: { src: 'artwork/cover.webp', width: 64, height: 64, alt: 'Existing cover' },
    },
    tracks: [{ number: 1, title: 'Existing Track', src: 'audio/01.m4a', duration: 2 }],
  };
  writeJson(join(albumDir, 'album.json'), manifest);
  writeFileSync(join(albumDir, 'audio', '01.m4a'), makeMp4Bytes(2));
  writeFileSync(join(albumDir, 'artwork', 'cover.webp'), makeWebpBytes(64, 64));
  writeJson(join(reportsDir, `${albumId}.json`), {
    albumId,
    audioStandardVersion: 1,
    tracks: [{ number: 1 }],
  });
  return { siteRoot, reportsDir, albumDir, manifest };
}

// A published album directory (album.json + given tracks/artwork files) for
// publishAlbum staging tests. `title`/`bytes` markers make old vs new
// replacement copies distinguishable byte-for-byte.
export function writePublishedAlbumDir(
  albumDir,
  { id, title = 'Staged Album', duration = 2, coverWidth = 64, coverHeight = 64, trackCount = 1 } = {},
) {
  mkdirSync(join(albumDir, 'audio'), { recursive: true });
  mkdirSync(join(albumDir, 'artwork'), { recursive: true });
  const manifest = {
    version: 1,
    audioStandard: 1,
    id,
    title,
    artist: 'Staged Artist',
    artwork: {
      cover: { src: 'artwork/cover.webp', width: coverWidth, height: coverHeight, alt: `${title} cover` },
    },
    tracks: Array.from({ length: trackCount }, (_, index) => ({
      number: index + 1,
      title: `${title} Track ${index + 1}`,
      src: `audio/${String(index + 1).padStart(2, '0')}.m4a`,
      duration,
    })),
  };
  writeJson(join(albumDir, 'album.json'), manifest);
  for (const track of manifest.tracks) {
    writeFileSync(join(albumDir, ...track.src.split('/')), makeMp4Bytes(duration));
  }
  writeFileSync(join(albumDir, 'artwork', 'cover.webp'), makeWebpBytes(coverWidth, coverHeight));
  return manifest;
}

// A source album for the importer: source-manifest album.json (cover.source,
// tracks[].source, no audioStandard/duration) plus dummy media files whose
// bytes are placeholders — real probing/encoding is the fake toolchain's or
// the real FFmpeg integration test's job, never this builder's.
export function writeSourceAlbum(dir, overrides = {}) {
  const {
    id = 'new-album',
    title = 'New Album',
    artist = 'New Artist',
    releaseDate = '2024-02-29',
    albumCredits = [{ role: 'Producer', name: 'Pat Example' }],
    cover = { source: 'cover.png', alt: 'New cover alt', credits: 'Cover Credit Person' },
    back = { source: 'back.jpg', alt: 'New back alt' },
    tracks = [
      { number: 1, title: 'First Łódź', source: '01.wav' },
      { number: 2, title: 'Second', source: '02.flac', bonus: true, credits: [{ role: 'Mix & Master', name: 'Michos' }] },
    ],
  } = overrides;
  mkdirSync(dir, { recursive: true });
  const manifest = {
    version: 1,
    id,
    title,
    artist,
    ...(releaseDate ? { releaseDate } : {}),
    ...(albumCredits ? { credits: albumCredits } : {}),
    artwork: { cover, ...(back ? { back } : {}) },
    tracks,
  };
  writeJson(join(dir, 'album.json'), manifest);
  const files = [cover.source, ...(back ? [back.source] : []), ...tracks.map((track) => track.source)];
  for (const name of files) {
    const filePath = join(dir, ...name.split('/'));
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, Buffer.from(`dummy source bytes for ${name}\njunk\n`));
  }
  return manifest;
}
