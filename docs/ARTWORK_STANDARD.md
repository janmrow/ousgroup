# OusGroup artwork standard

**Standard version: 1.** Artwork policy for published albums; originals stay
outside the published site and are never modified or discarded.

## Distribution assets

- Format: WebP, high quality (importer uses FFmpeg/libwebp quality 82 on the
  supplied RGB pixel values, metadata/embedded profiles stripped). sRGB is the
  expected color space for supplied artwork; wide-gamut/non-sRGB ICC profiles
  are not color-managed or converted. Source files carrying an embedded ICC
  profile are detected via FFprobe frame side data and trigger an import warning;
  other unusual source color spaces still require manual confirmation before
  release. Device-specific formats, external URLs, recoloring,
  cropping, stretching, redrawing or upscaling are not used.
- Front cover: `artwork/cover.webp`, original aspect ratio preserved, longest side
  capped at approximately **1200 px** (the importer never upscales a smaller
  original). Responsive smaller variants `artwork/cover-<width>.webp` (default
  128/320/640 where smaller than the main image) are generated so phones and the
  transport avoid downloading the full cover unnecessarily. Manifest `width` and
  `height` must match the actual WebP.
- Optional back artwork: `artwork/back.webp`, original aspect ratio, longest side
  capped at approximately **1920 px**, no upscaling. It is optional; the runtime
  shows back-cover interaction only for releases that publish it and never
  invents artwork or UI for missing assets.
- Source artwork may be PNG, JPEG or WebP; actual image codec, dimensions and
  extension are validated during import. Unsupported/corrupt images fail with a
  clear error.

## Runtime behavior

The catalog view requests only front-cover artwork for the releases on load
(never audio or back artwork); direct album entry requests only that album's
cover. Loading manifests, browsing the catalog or navigating between releases
never preloads audio. Front covers use manifest `width`/`height` attributes,
responsive `srcset` from the manifest variants and layout-appropriate `sizes`;
covers are rendered complete with `object-fit: contain` (catalog tiles in a
consistent square frame, album/main cover sized from the front manifest aspect
ratio) without cropping or stretching. Back artwork (`artwork/back.webp`) is
loaded only on demand: a catalog hover preview on devices matching
`(hover: hover) and (pointer: fine)` with a non-touch pointer, or the album
artwork toggle (`Obróć`, front initially) on first activation. Preview/toggle
transitions are short crossfades disabled by `prefers-reduced-motion`; the
layout box is stable across sides. Albums without back artwork get no back
image/preview/control and stay fully usable. If an image fails to load, the
catalog keeps the caption link readable and usable with the manifest `alt` text
in a surface-coloured placeholder, the album view keeps a surface-coloured
placeholder with the manifest `alt` text and never displays a previous album's
cover, a pending back request shows `Wczytuję` with `aria-busy` and a live
announcement and can be cancelled, a failed back load restores/keeps the front
cover with navigation and playback intact, announces failure and exposes a
`Ponów` retry, cancelled or obsolete requests stay silent, and transport
artwork is hidden rather than showing a broken image icon. `alt` text is
required for the cover and preserved from supplied
material (optional back `alt` is preserved too) — never invent artwork facts in
metadata.

The existing Tech – 19:22 sRGB WebP cover derivatives (128/320/640/960 px) were
migrated without re-encoding; the 960 px derivative is `cover.webp`. Its
`back.webp` (1920×1148) was derived from the supplied 6853×4096 `back.png`
using the same standard WebP pipeline; the source carried no embedded ICC
profile, and the audio assets remain byte-identical.

`npm run verify:catalog` verifies referenced WebP files exist, are non-empty and
match manifest dimensions, and enforces the published cover/back size caps and
canonical `cover-<width>.webp` variant set; true image quality/appearance remains
a manual review of the imported result.
