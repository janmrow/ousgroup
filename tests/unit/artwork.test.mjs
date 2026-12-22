// tools/artwork.mjs pure contract: ARTWORK_SPEC pins and
// computeArtworkDerivatives geometry (no FFmpeg invoked here; real WebP
// conversion is exercised by the importer integration test).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ARTWORK_SPEC, artworkWarnings, computeArtworkDerivatives } from '../../tools/artwork.mjs';

test('ARTWORK_SPEC pins cover max 1200, back max 1920, webp quality 82 and the 128/320/640 variant widths', () => {
  assert.equal(ARTWORK_SPEC.version, 1);
  assert.equal(ARTWORK_SPEC.coverMaxLongSide, 1200);
  assert.equal(ARTWORK_SPEC.backMaxLongSide, 1920);
  assert.deepEqual([...ARTWORK_SPEC.variantWidths], [128, 320, 640]);
  assert.equal(ARTWORK_SPEC.webpQuality, 82);
  assert.deepEqual({ ...ARTWORK_SPEC.sourceCodecs }, {
    '.png': 'png',
    '.jpg': 'mjpeg',
    '.jpeg': 'mjpeg',
    '.webp': 'webp',
  });
  assert.ok(Object.isFrozen(ARTWORK_SPEC));
});

test('computeArtworkDerivatives: square source within caps keeps size and emits width-128/320/640 variants below the main width', () => {
  const { main, variants } = computeArtworkDerivatives(960, 960, { kind: 'cover' });
  assert.deepEqual(main, { width: 960, height: 960 });
  assert.deepEqual(variants, [
    { width: 128, height: 128 },
    { width: 320, height: 320 },
    { width: 640, height: 640 },
  ]);
});

test('computeArtworkDerivatives: oversized cover is capped at 1200 on the long side preserving aspect, variants keep that aspect', () => {
  const { main, variants } = computeArtworkDerivatives(2400, 1200, { kind: 'cover' });
  assert.deepEqual(main, { width: 1200, height: 600 });
  assert.deepEqual(variants, [
    { width: 128, height: 64 },
    { width: 320, height: 160 },
    { width: 640, height: 320 },
  ]);

  // Portrait source: cap applies to height, variants are still width-based.
  const portrait = computeArtworkDerivatives(1000, 3000);
  assert.deepEqual(portrait.main, { width: 400, height: 1200 });
  assert.deepEqual(portrait.variants, [
    { width: 128, height: 384 },
    { width: 320, height: 960 },
  ]);
});

test('computeArtworkDerivatives: no upscaling — small covers get only variants strictly below the main width', () => {
  assert.deepEqual(computeArtworkDerivatives(300, 200).main, { width: 300, height: 200 });
  assert.deepEqual(computeArtworkDerivatives(300, 200).variants, [{ width: 128, height: 85 }]);
  assert.deepEqual(computeArtworkDerivatives(128, 128).variants, [], '128px main has no smaller variant');
  assert.deepEqual(computeArtworkDerivatives(100, 100).variants, []);
  // A 640-wide main excludes the 640 variant (strictly below).
  assert.deepEqual(
    computeArtworkDerivatives(640, 640).variants.map((variant) => variant.width),
    [128, 320],
  );
});

test('computeArtworkDerivatives: back artwork caps at 1920 and never gets cover variants', () => {
  const { main, variants } = computeArtworkDerivatives(3840, 2160, { kind: 'back' });
  assert.deepEqual(main, { width: 1920, height: 1080 });
  assert.deepEqual(variants, []);
  // Under the cap the back keeps its size.
  assert.deepEqual(computeArtworkDerivatives(1000, 500, { kind: 'back' }).main, { width: 1000, height: 500 });
});

test('computeArtworkDerivatives rejects invalid dimensions and unknown kinds', () => {
  for (const [width, height] of [[0, 100], [-1, 100], [100, 0], [1.5, 100], [NaN, 100], ['100', 100]]) {
    assert.throws(() => computeArtworkDerivatives(width, height), /Invalid artwork dimensions/, `${width}x${height}`);
  }
  assert.throws(() => computeArtworkDerivatives(100, 100, { kind: 'spine' }), /Unknown artwork kind/);
});

test('artworkWarnings warns only when a source probe reports an embedded ICC profile', () => {
  assert.deepEqual(artworkWarnings({ cover: { probe: { iccProfileBytes: null } } }), []);
  const warnings = artworkWarnings({
    cover: { probe: { iccProfileBytes: 564 } },
    back: { probe: { iccProfileBytes: 128 } },
  });
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /cover artwork carries an embedded ICC profile \(564 bytes\)/);
  assert.match(warnings[1], /back artwork carries an embedded ICC profile \(128 bytes\)/);
  assert.ok(warnings.every((warning) => /sRGB color-space assumption/.test(warning)));
});
