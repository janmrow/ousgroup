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
  capped at approximately **1920 px**, no upscaling. It is optional; the player
  does not force every release to have one or invent UI just to display it.
- Source artwork may be PNG, JPEG or WebP; actual image codec, dimensions and
  extension are validated during import. Unsupported/corrupt images fail with a
  clear error.

## Runtime behavior

The catalog view requests only front-cover artwork for the releases it lists
(never audio or back artwork); direct album entry requests only that album's
cover. Loading manifests, browsing the catalog or navigating between releases
never preloads audio. Front covers use manifest `width`/`height` attributes,
responsive `srcset` from the manifest variants and layout-appropriate `sizes`;
the main album cover and catalog covers are shown in their natural aspect ratio
without cropping. If an image fails to load, the catalog keeps the caption link
readable and usable with the manifest `alt` text in a surface-coloured
placeholder, the album view keeps a surface-coloured placeholder with the
manifest `alt` text and never displays a previous album's cover, and transport
artwork is hidden rather than showing a broken image icon. Back artwork
(`artwork/back.webp`) is a published release asset when supplied but is not
displayed or downloaded by the runtime. `alt` text is required for the cover and
preserved from supplied material — never invent artwork facts in metadata.

The existing Tech – 19:22 sRGB WebP cover derivatives (128/320/640/960 px) were
migrated without re-encoding; the 960 px derivative is `cover.webp`.

`npm run verify:catalog` verifies referenced WebP files exist, are non-empty and
match manifest dimensions, and enforces the published cover/back size caps and
canonical `cover-<width>.webp` variant set; true image quality/appearance remains
a manual review of the imported result.
