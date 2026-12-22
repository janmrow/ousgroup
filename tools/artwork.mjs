// Artwork derivatives: WebP at high quality, original aspect ratio, no
// upscaling, capped longest side. Uses FFmpeg/libwebp already required for
// album preparation; original source artwork is never modified.
import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';

import { runAudioTool, probeImage } from './verify-audio.mjs';

export const ARTWORK_SPEC = Object.freeze({
  version: 1,
  coverMaxLongSide: 1200,
  backMaxLongSide: 1920,
  variantWidths: Object.freeze([128, 320, 640]),
  webpQuality: 82,
  sourceCodecs: Object.freeze({
    '.png': 'png',
    '.jpg': 'mjpeg',
    '.jpeg': 'mjpeg',
    '.webp': 'webp',
  }),
});

function fitWithin(width, height, maxLongSide) {
  const longest = Math.max(width, height);
  const scale = Math.min(1, maxLongSide / longest);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function computeArtworkDerivatives(width, height, { kind = 'cover' } = {}) {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new Error(`Invalid artwork dimensions: ${width}x${height}`);
  }
  if (kind !== 'cover' && kind !== 'back') {
    throw new Error(`Unknown artwork kind: ${kind}`);
  }
  const main = fitWithin(
    width,
    height,
    kind === 'cover' ? ARTWORK_SPEC.coverMaxLongSide : ARTWORK_SPEC.backMaxLongSide,
  );
  const variants = [];
  if (kind === 'cover') {
    for (const targetWidth of ARTWORK_SPEC.variantWidths) {
      if (targetWidth >= main.width) continue;
      variants.push({
        width: targetWidth,
        height: Math.max(1, Math.round((targetWidth * height) / width)),
      });
    }
  }
  return { main, variants };
}

export function probeSourceArtwork(sourcePath, label) {
  const extension = /\.([A-Za-z0-9]+)$/.exec(sourcePath)?.[1]?.toLowerCase();
  const expectedCodec = ARTWORK_SPEC.sourceCodecs[`.${extension ?? ''}`];
  if (!expectedCodec) {
    throw new Error(`${label}: unsupported artwork extension; use PNG, JPEG or WebP`);
  }
  const info = probeImage(sourcePath);
  const streams = info.streams ?? [];
  const stream = streams[0] ?? {};
  if (streams.length !== 1 || stream.codec_type !== 'video') {
    throw new Error(`${label}: expected exactly one still image stream`);
  }
  if (stream.codec_name !== expectedCodec) {
    throw new Error(
      `${label}: actual image codec is ${JSON.stringify(stream.codec_name)}, expected ${expectedCodec} for .${extension}`,
    );
  }
  const width = Number(stream.width);
  const height = Number(stream.height);
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new Error(`${label}: invalid image dimensions ${stream.width}x${stream.height}`);
  }
  return { width, height, codec: stream.codec_name };
}

function convertToWebp(sourcePath, outputPath, width, height) {
  runAudioTool('ffmpeg', [
    '-v', 'error', '-xerror', '-nostdin', '-n',
    '-i', sourcePath,
    '-map', '0:v:0',
    '-frames:v', '1',
    '-vf', `scale=${width}:${height}:flags=lanczos,format=bgra`,
    '-c:v', 'libwebp',
    '-quality', String(ARTWORK_SPEC.webpQuality),
    '-preset', 'picture',
    '-map_metadata', '-1',
    outputPath,
  ]);
  if (!existsSync(outputPath) || statSync(outputPath).size === 0) {
    throw new Error(`FFmpeg did not produce artwork output: ${basename(outputPath)}`);
  }
}

export function analyzeAlbumArtwork(resolvedArtwork) {
  const analyze = (entry, key, kind) => {
    const probe = probeSourceArtwork(entry.sourcePath, `artwork.${key}`);
    return {
      entry,
      probe,
      derivatives: computeArtworkDerivatives(probe.width, probe.height, { kind }),
    };
  };
  const cover = analyze(resolvedArtwork.cover, 'cover', 'cover');
  const back = resolvedArtwork.back ? analyze(resolvedArtwork.back, 'back', 'back') : null;
  return { cover, back };
}

export function prepareAlbumArtwork(resolvedArtwork, albumDir) {
  const artworkDir = join(albumDir, 'artwork');
  mkdirSync(artworkDir, { recursive: true });
  const created = [];
  try {
    const coverSource = resolvedArtwork.cover;
    const coverProbe = probeSourceArtwork(coverSource.sourcePath, 'artwork.cover');
    const cover = computeArtworkDerivatives(coverProbe.width, coverProbe.height, { kind: 'cover' });
    const coverPath = join(artworkDir, 'cover.webp');
    if (existsSync(coverPath)) throw new Error('Refusing to overwrite artwork/cover.webp');
    created.push(coverPath);
    convertToWebp(coverSource.sourcePath, coverPath, cover.main.width, cover.main.height);

    const coverManifest = {
      src: 'artwork/cover.webp',
      width: cover.main.width,
      height: cover.main.height,
      alt: coverSource.alt,
    };
    if (coverSource.credits) coverManifest.credits = coverSource.credits;
    if (cover.variants.length > 0) {
      coverManifest.variants = [];
      for (const variant of cover.variants) {
        const src = `artwork/cover-${variant.width}.webp`;
        const output = join(artworkDir, `cover-${variant.width}.webp`);
        if (existsSync(output)) throw new Error(`Refusing to overwrite ${src}`);
        created.push(output);
        convertToWebp(coverSource.sourcePath, output, variant.width, variant.height);
        coverManifest.variants.push({ src, width: variant.width, height: variant.height });
      }
    }

    const manifest = { cover: coverManifest };
    if (resolvedArtwork.back) {
      const backSource = resolvedArtwork.back;
      const backProbe = probeSourceArtwork(backSource.sourcePath, 'artwork.back');
      const back = computeArtworkDerivatives(backProbe.width, backProbe.height, { kind: 'back' });
      const backPath = join(artworkDir, 'back.webp');
      if (existsSync(backPath)) throw new Error('Refusing to overwrite artwork/back.webp');
      created.push(backPath);
      convertToWebp(backSource.sourcePath, backPath, back.main.width, back.main.height);
      const backManifest = {
        src: 'artwork/back.webp',
        width: back.main.width,
        height: back.main.height,
      };
      if (backSource.alt) backManifest.alt = backSource.alt;
      if (backSource.credits) backManifest.credits = backSource.credits;
      manifest.back = backManifest;
    }
    return manifest;
  } catch (error) {
    for (const file of created) {
      if (existsSync(file)) unlinkSync(file);
    }
    throw error;
  }
}
