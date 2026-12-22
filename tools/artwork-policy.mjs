// Artwork policy constants and pure sizing calculations, kept FFmpeg-free so
// catalog validation and the importer share one source of truth.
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
