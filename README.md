# OusGroup — album catalog and player

Static, data-driven catalog and music player for **OusGroup**:
<https://janmrow.github.io/ousgroup/>. The current catalog contains two
releases in presentation order:

- **Tech — 19:22** (album id `19-22`, 2026, ten tracks; `19:22` is the album
  title, not a running time). It publishes both front cover derivatives and
  back artwork. Direct link:
  <https://janmrow.github.io/ousgroup/?album=19-22>.
- **Tech — (N)asz (W)spólny (P)rojekt** (album id `nwp`, 2016, 33 tracks
  including the bonus track `Mantua`). Its display tracklist follows the
  supplied back cover, and it includes both front cover and back artwork as
  published release assets. Direct link:
  <https://janmrow.github.io/ousgroup/?album=nwp>.

Plain HTML, CSS and JavaScript modules under `/ousgroup/`: one native `<audio>`
element, relative asset URLs compatible with the `/ousgroup/` deployment path, no
runtime dependencies and no backend. `site/catalog.json` lists album IDs in
presentation order; each album is self-contained under
`site/albums/<album-id>/` with `album.json`, `artwork/*.webp` and `audio/NN.m4a`.
Album-specific facts are never hardcoded in application code; adding a catalog
entry makes a future release appear automatically.

```text
site/
  catalog.json                 # presentation order (currently ["19-22", "nwp"])
  index.html, styles.css, app.js, player.js, favicon.svg
  albums/19-22/
    album.json
    artwork/cover.webp + cover-128/320/640.webp + back.webp
    audio/01.m4a … 10.m4a
  albums/nwp/
    album.json
    artwork/cover.webp + cover-128/320/640.webp + back.webp
    audio/01.m4a … 33.m4a
tools/
  audio-policy.mjs, artwork-policy.mjs  # shared standards/checks (no FFmpeg)
  catalog.mjs                  # metadata contract, path safety, size limits
  verify-catalog.mjs           # npm run verify:catalog (FFmpeg-free)
  verify-audio.mjs             # npm run verify:audio (FFmpeg/ffprobe)
  version-assets.mjs           # npm run version:assets (release token stamp/check)
  smoke-production.mjs         # post-deploy GitHub Pages smoke (Playwright Chromium + GET Range audio)
  encode-audio.mjs             # AAC encode + bounded uniform gain search
  artwork.mjs                  # WebP derivatives (FFmpeg/libwebp)
  import-album.mjs             # npm run import:album
  serve.mjs                    # local static server for site/
docs/
  AUDIO_STANDARD.md, ARTWORK_STANDARD.md, ALBUM_RELEASE.md
  templates/album.json         # source manifest template
reports/
  19-22.json                   # authoritative technical release report
  nwp.json                     # authoritative technical release report
```

## Audio format and migration evidence

Every track is delivered as exactly one canonical **AAC-LC 256 kb/s** file
(`audio/NN.m4a`, MPEG-4 audio container, MIME `audio/mp4`, codec identifiers
`mp4a.40.2` / `mp4a`), encoded from lossless 44.1 or 48 kHz stereo WAV/FLAC
masters. The authoritative policy is `docs/AUDIO_STANDARD.md` and
`tools/audio-policy.mjs`; there is no quality selector, lossless playback mode,
format prioritization, codec fallback or quality preference. The obsolete
`ousgroup.quality` localStorage value is ignored.

AAC-LC with a 256 kb/s encoder target was chosen for high-quality music playback,
broad native browser support, reasonable asset size and one simple source path per
track. The 256 kb/s value is the configured encoder target (`-b:a 256k`); measured
average output bitrate is content-dependent and is recorded with a 280 kb/s upper
safeguard and 240 kb/s diagnostic warning threshold, not a mandatory lower band.
AAC is lossy and is never advertised as lossless.

### Tech — 19:22 (album 19-22)

The ten `19-22` audio files were migrated from their PR #7 locations byte-for-byte
without re-encoding. They were originally encoded directly from the supplied
lossless 44.1 kHz 16-bit stereo WAV masters with a single uniform **−3.7 dB**
gain reduction (`volume=-3.7dB`) determined in PR #7, keeping decoded AAC True
Peak at or below **−1.0 dBTP**. No compression, limiting, EQ, per-track
normalization, noise reduction, restoration or remastering was applied; original
masters remained untouched and outside the repository. FFmpeg 8.0.1 versions,
measured parameters, warnings and SHA-256 checksums are recorded in
[`reports/19-22.json`](reports/19-22.json). Re-encoding determinism is not claimed
or tested here.

| File | Bytes | Stream bitrate | Source TP | Corrected AAC TP |
| --- | ---: | ---: | ---: | ---: |
| `site/albums/19-22/audio/01.m4a` | 3,706,642 | 262 kb/s | −0.300 | −3.504 |
| `site/albums/19-22/audio/02.m4a` | 10,170,226 | 260 kb/s | +1.562 | −1.473 |
| `site/albums/19-22/audio/03.m4a` | 7,071,465 | 267 kb/s | −0.300 | −3.173 |
| `site/albums/19-22/audio/04.m4a` | 9,310,801 | 265 kb/s | −0.300 | −1.260 |
| `site/albums/19-22/audio/05.m4a` | 5,907,715 | 265 kb/s | −0.300 | −3.312 |
| `site/albums/19-22/audio/06.m4a` | 5,229,240 | 259 kb/s | −0.300 | −3.024 |
| `site/albums/19-22/audio/07.m4a` | 8,942,704 | 265 kb/s | −0.291 | −1.210 |
| `site/albums/19-22/audio/08.m4a` | 8,718,690 | 265 kb/s | −0.300 | −1.556 |
| `site/albums/19-22/audio/09.m4a` | 7,250,171 | 262 kb/s | −0.300 | −2.372 |
| `site/albums/19-22/audio/10.m4a` | 7,047,980 | 261 kb/s | +0.341 | −2.781 |
| **Total (10 files)** | **73,355,634** | **264.7 kb/s avg overall** | | |

True Peak is dBTP (FFmpeg `ebur128=peak=true` over a full decode, same quantity
reported as dBFS). The source masters already carry peaks above the ceiling
(strongest on tracks 02 and 10); reducing gain lowers decoded AAC peaks but does
not repair clipping baked into the masters. Perceptual quality and audible
playback were not listening-tested. `npm run verify:audio` passes all ten tracks
with `AAC-LC`, `44100 Hz`, stereo, measured bitrate 259–267 kb/s, duration within
0.001 s, expected tags, fast-start layout (`moov` before `mdat`), complete decode
and decoded True Peak −3.504 to −1.210 dBTP.

### Tech — (N)asz (W)spólny (P)rojekt (album nwp)

`nwp` was imported through the same importer with its own bounded gain search on
the 0.1 dB grid. The retained original archive contained 33 stereo 44.1 kHz
masters: 32 32-bit float WAV files and one 24-bit PCM WAV (`BonusTrack … Mantua`,
track 33). An initial import converted the 32 float files to 32-bit PCM at unity
with FFmpeg and the importer then selected −4.6 dB; that conversion clamped
out-of-range float samples at integer full scale. The retained originals were
audited without integer quantization: all 33 matched the verified track mapping
and inventory hashes, all were stereo 44.1 kHz with identical frame counts, no
non-finite samples were present, and **2,804 samples** (1,338 positive, 1,466
negative) in **22 of the 32 float masters** were outside ±1.0, up to a maximum
absolute sample of **1.04338002** on track 27. Position-by-position comparison
confirmed every one of those samples had been clamped at integer full scale in
the old prepared copies; the separate original True Peak measurement reached
**+1.720 dBTP** on track 02 (30 originals exceeded −1 dBTP). The detailed audit
and hashes are retained privately with the originals, not committed or published.

The 0.1 dB grid's **smallest sufficient common attenuation** to keep the largest
sample strictly inside signed integer range is **−0.4 dB**
(`1.04338002 × 10^(−0.4/20) = 0.99642019 < 1`, whereas −0.3 dB gives `1.00795819
> 1`). This attenuation was applied in double precision **before** integer
quantization, identically to all 33 tracks including the 24-bit bonus, producing
fresh prepared PCM WAV copies (32-bit for tracks 01–32, 24-bit for track 33)
with no per-track normalization, limiting, EQ, resampling, compression or
filters, preserving stereo, sample rate and frame counts. All 258,070,690
prepared samples were verified against `original × 10^(−0.4/20)` within a
justified **≤ 0.5 LSB** round-to-nearest tolerance (max 0.5 LSB, mean 0.2499
LSB), with zero saturation, channel changes or frame changes (prepared sample
range −0.98998823 to +0.99642019). A small reproducible check confirms that
distinct over-range samples `1.05` and `1.20` (and negative `−1.05` / `−1.20`)
all collapse to the integer rails at unity conversion, but remain distinct and
in range after sufficient attenuation (1.6 dB in that check, output signed hex
`6fc9ff3c`, `7fc24845`, `903600c4`, `803db7bb`). Existing originals and old
prepared copies remain privately retained and unmodified.

The importer then re-ran from the fresh prepared inputs with its own bounded
search and selected a single uniform **−3.9 dB** reduction after 16 attempts
(never reused from `19-22`). Preparation gain **−0.4 dB** plus importer gain
**−3.9 dB** gives a **combined −4.3 dB reduction versus the original masters**,
within the 12.0 dB combined limit. In [`reports/nwp.json`](reports/nwp.json),
`encoding.uniformGainDb` is the importer-only −3.9 dB, `source.sha256` and
`source.truePeakDb` describe the post-attenuation **prepared PCM inputs** (not
the original float masters), and `output.sha256` describes the published M4A
files; original-master hashes are retained privately and are not the report's
source hashes. The replacement produced 33 AAC-LC 44.1 kHz stereo M4A files
(256 kb/s target, fast start, complete decode, decoded True Peak **−25.352 to
−1.777 dBTP**) totaling **97,229,849 bytes**; measured average bitrate is
226.6–271.1 kb/s (tracks 10 at 233.3, 20 at 226.6 and 32 at 229.6 kb/s record
the non-fatal below-240 kb/s diagnostic warning). Prepared-input peaks still
trigger source warning entries on 30 tracks (maximum +1.319 dBTP) because the
originals carry peaks above the ceiling; uniform gain lowers decoded peaks and
does not repair any clipping already present in the recordings. Full per-track
measurements, prepared-input/output hashes, artwork dimensions and warnings are
in [`reports/nwp.json`](reports/nwp.json).

The corrective replacement changed only `site/albums/nwp/audio/*.m4a` and
`reports/nwp.json`; `site/catalog.json`, `site/albums/nwp/album.json` (including
the owner-confirmed `2016` year and all titles, credits, order, artwork entries
and bonus flag), `site/albums/nwp/artwork/*.webp` and all `19-22` assets remain
unchanged. Both supplied JPEG artworks carried embedded ICC profiles (3144
bytes) and are sRGB; the existing WebP derivatives were preserved with RGB
pixel values and profiles stripped without color-managed conversion, and the
import report records the manual sRGB confirmation warning. Audible playback and
perceptual quality were not listening-tested.

### Future albums

`docs/AUDIO_STANDARD.md` defines the permanent standard: AAC-LC with a 256 kb/s
encoder target, M4A container, one file per track, lossless WAV/FLAC sources
verified by actual codec, 44.1/48 kHz stereo preserved without resampling, decoded
True Peak ≤ −1.0 dBTP (finite dBTP or explicit `null` for measured digital
silence in reports; per-frame + summary measurement rejects missing/malformed
measurements), low measured bitrates warned rather than rejected, no
lossy-to-lossy transcoding and no compression/limiting/EQ/normalization.
Whenever True Peak correction is needed, the importer derives a fresh album-wide
uniform gain on a bounded 0.1 dB grid from source-derived lower bound to a 12 dB
cap, re-encodes from lossless sources at each candidate and measures decoded AAC
output; it never reuses an earlier album's gain or silently relaxes the ceiling.

## Artwork

Artwork standard version 1 (`docs/ARTWORK_STANDARD.md`): WebP derivatives from
supplied originals in their RGB pixel values (sRGB is expected for supplied
artwork; embedded ICC profiles trigger an import warning and profiles/metadata
are stripped without color-managed ICC conversion), original aspect ratio
preserved, no crop/stretch/recolor/upscale;
front cover capped around 1200 px longest side with smaller responsive
variants (128/320/640) and optional back artwork capped around 1920 px. Originals
stay outside the published site and are never modified. `19-22` retains its
existing sRGB WebP front derivatives named `cover.webp` (960 px) and
`cover-128/320/640.webp`; it also publishes `back.webp` (1920×1148) converted
from the supplied 6853×4096 PNG `back.png` with the standard WebP pipeline
(quality 82, Lanczos scaling, metadata stripped, no upscaling or recoloring),
with Polish alt text and matching `reports/19-22.json` artwork. `nwp` publishes
`cover.webp` (1200×1148) with `cover-128.webp` (128×122), `cover-320.webp`
(320×306), `cover-640.webp` (640×612) and `back.webp` (1801×1417); both supplied
JPEGs were sRGB and carried an embedded 3144-byte ICC profile, which was
stripped without color-managed conversion (recorded as a manual-confirmation
warning in `reports/nwp.json`).

The catalog and direct album entry download only front covers via manifest
`srcset`/`sizes` (never audio or back art on init). Back artwork is optional and
loaded on demand: on the catalog, hovering a release link on a device matching
`(hover: hover) and (pointer: fine)` with a non-touch pointer previews the back
cover in the same fixed square frame and restores the front on pointer leave;
on the album view, a compact `Obróć` button switches front/back (front first)
and loads the back only on first activation; pending requests show `Wczytuję`
with `aria-busy` and a live pending announcement, can be cancelled, and a
failed request keeps the front cover, link/container and playback usable,
announces failure and turns the button into a `Ponów` retry. Both front and
back use `object-fit: contain`, preserving complete artwork and proportions
without
cropping, stretching or layout movement. Keyboard and touch activation never
trigger the catalog preview and open albums directly; albums without
`artwork.back` omit the preview/control. Cancelled or obsolete back requests
never flip the cover or announce stale results. A failed catalog cover keeps
the caption link readable and usable with the manifest `alt` text in the
placeholder; a failed album cover shows a surface-coloured placeholder with the
manifest `alt` text and never a stale previous cover; transport artwork is
hidden on failure.

## Listener experience

With multiple catalog entries, `/ousgroup/` opens a Polish discography landing
view: a restrained `OusGroup` heading, a `Dyskografia` section with the release
count, and one native link (`?album=<id>`) per album in catalog order. Each link
covers an uncropped responsive front cover in a consistent square frame and a
caption with artist, title, year (or `—` when `releaseDate` is absent), track
count and a visible `Otwórz album` affordance. The grid stacks on narrow screens
and reflows for future albums; the catalog has no transport, skip link, picker
or reserved bottom space. Back artwork previews on hover for hover-capable fine
pointers only, and front/back cards swap with a short crossfade within the same
frame. With exactly one catalog entry, the existing single-release shortcut
remains: `/ousgroup/` opens that album directly with no catalog view and no back
link.

- All album manifests (`catalog.json` + `albums/<id>/album.json`) are fetched and
  validated at boot (small metadata only). No audio is requested before playback
  intent. Back artwork is never requested at init: the catalog loads only front
  covers, direct album entry requests only that album's front cover, and a back
  cover is requested only when its catalog hover preview or album toggle is used.
- In the album view, when `artwork.back` exists, a compact 44 px `Obróć` button
  with Polish `aria-label` (`Obróć na tylną okładkę` / `Obróć na przednią okładkę`,
  containing the visible `Obróć` text) toggles front and back for mouse, touch
  and keyboard (Enter/Space); the back
  loads on first activation and crossfades within the stable front-proportioned
  stage using `object-fit: contain`. A pending load shows `Wczytuję` with
  `aria-busy` and a live announcement, and can be cancelled; a load failure
  keeps the front, container and playback usable, announces failure and exposes
  a `Ponów` retry (accessible name `Nie udało się wczytać tylnej okładki. Ponów`)
  that requests the back again. Cancelled or obsolete requests never flip the
  cover or announce stale results; returning to the catalog or switching albums
  resets to front and clears stale back state/loaders; albums without back
  artwork hide the control. Toggling never affects playback state, selected
  track, position, volume, Media Session or the generated HTML tracklist.
  Reduced motion removes transitions and decorative movement.
- Ordinary link activation uses relative URLs and the History API
  (`?album=<id>`, plus `./` on the **Wszystkie albumy** back link) without a
  reload, with `popstate` handling for Back/Forward, modified clicks left to the
  browser, direct entry and reload preserved. Unknown or malformed album IDs
  return to the catalog with a short Polish explanation that never echoes the
  ID; media paths are resolved only from validated catalog entries. Focus returns
  to the originating catalog link and saved scroll position on return; skip
  links, document title/meta description and live announcements follow the
  visible view.
- Opening an album starts it idle at track 01 and never autoplays. The album
  view reuses the existing title/cover/tracklist/credits layout, the one player
  implementation, one control set and one native `<audio preload="none">`, with
  a minimal `Wszystkie albumy` back link. Track selection, previous/next, seek,
  retry, automatic progression, ended replay and Media Session stay inside the
  active album; stale play promises, media events, load attempts and seek
  previews are guarded by generation/tokens. From `error` or `blocked` on a
  non-first track, Previous/Next switch to the adjacent track immediately
  paused without autoplay and clear the obsolete failure/state; Previous on the
  first track is a safe no-op while explicit retry/resume stays available.
  Healthy Previous keeps the three-second restart-current-track rule.
- Returning to the catalog stops playback, pauses and clears the audio source,
  invalidates pending play/seek/artwork work, clears stale Media Session metadata
  and announcements, closes seek previews and resets the theme. Volume/muted
  preference is preserved in the document. Global Space, media keys, stale
  promises/events and `pageshow` cannot restart hidden playback; same-view
  anchors and focus changes do not interrupt playback. Reopening the same album
  starts fresh and idle.
- The `nwp` album view applies a small scoped sepia/gold palette
  (`html[data-album-theme="nwp"]`) grounded in its front cover to page,
  transport, focus, active track, seek and `meta[name="theme-color"]`
  (`#1e1a12`), reset on exit; `19-22`, the catalog and any future album without a
  scoped theme retain the default dark teal/burnt-orange palette and `#072125`
  theme color. No schema fields or runtime color extraction are used. Typography
keeps the system sans-serif stack (full Polish glyph coverage, no external font
services or dependencies) with a restrained brand/section hierarchy, tabular
numerals for years/counts/durations and consistent weights and spacing.
- A single shared notice, status text, retry button, replay button and live
  region are kept in the DOM; the notice moves between a page slot and the
  transport slot. Initial loading, manifest-failure and catalog notices stay in
  the page slot without the transport so they remain usable on the catalog
  route. On an album view, playback errors, blocked-autoplay guidance and the
  ended/replay action live inside the fixed transport, so their explanation and
  action are visible and operable with the transport at any scroll position
  without forcing a scroll to the top or taking focus. When a notice grows the
  transport, the transport clearance expands and any in-view selected row that
  would be covered moves clear by the smallest necessary amount; clearance is
  not shrunk below that maximum until album re-entry, so dismissing a notice
  does not clamp or jump the scroll position. One live announcement and one copy
  of each action are preserved. Catalog or album-manifest loading failures hide
  the views and transport and disable controls rather than showing a misleading
  player; retry recovers the full catalog with focus restored to a useful
  control. Track-level errors, blocked autoplay, retry, seek preview/cancel,
  keyboard Space semantics, stale event protection, 320 px layout and reduced
  motion are preserved from the existing player.
- The main album cover has a practical **120 px minimum width bounded by the
  available column width** (`width: max(120px, min(...))` with `max-width:
  100%`), so height-constrained short landscape viewports cannot collapse it to
  zero while normal portrait and desktop sizes are unchanged; responsive
  `sizes` mirrors the formula. On short viewports (`max-height: 32rem`) the
  layout compacts intro spacing, places the back link beside a compact title
  (1.25rem, or 1.5rem on desktop where the intro also stops being sticky), and
  keeps the complete front-cover stage and artwork toggle clear of the fixed
  transport at scroll top. The full artwork and touch controls remain reachable
  without requiring the whole intro above the fold. Original aspect ratio is
  preserved without cropping. At or below 340 px wide the fixed transport stacks
  metadata above its controls with a content-sized metadata block (about 152 px
  tall at 320×568 for normal one-line titles; no flex-basis empty column), while
  error/blocked notices remain readable and actionable without horizontal
  overflow or overlapping controls. On narrow screens (≤360 px) the artwork
  toggle uses a tighter pill straddling the stage corner while keeping its
  44 px height and `Obróć` text. At the 120 px minimum cover width in short
  landscape (`max-height: 32rem`, `min-width: 30rem`) the toggle sits beside
  the stage instead of covering the artwork, keeping the 44 px target and
  transport clearance unchanged.

## Compatibility and limitations

Targets: iOS/iPadOS 18+, Android 10+, current macOS, Windows 10/11, current
mainstream Linux and modern Chrome, Safari, Edge and Firefox. AAC-LC is natively
supported across these targets, though playback may depend on available system
codecs in some Linux browser configurations; there is deliberately no legacy
codec fallback. The default `npm test` E2E run uses Electron 138 (headless
Chromium), plus targeted mobile Chromium and WebKit checks through Playwright
(bootstrap/error recovery, artwork toggle/playback isolation and real
reduced-motion CSS). Standalone Chrome, Firefox, Safari or Edge, full mobile
interaction, physical devices, real network interruption, audible listening and
system-codec availability remain manual release checks. Audio uses stable static
URLs, native decoding and browser HTTP caching; there is no application media
cache, offline mode, service worker or backend. Application HTML references
one content-derived release token (`?v=<token>`) for the stylesheet, module
entry and transitive `player.js` import; regenerate it with
`npm run version:assets` after changing `app.js`, `player.js` or `styles.css`.
Metadata requests use a bounded ~15s overall catalog deadline, and an inline
bootstrap fallback plus missing-DOM validation keep failures actionable instead
of leaving the loading screen indefinitely. The fallback watchdog stays armed
until both the application and its stylesheet have settled, and if the timeout
fires before `<body>` exists it applies the error UI when the body arrives, so
a stalled stylesheet still produces an actionable reloadable error. Once that
failure is terminal, an already initialized app is shut down: rendering,
lifecycle sync, routing, playback controls and registered Media Session
handlers stay inert, active audio stops and stale Media Session metadata is
cleared; releasing the stylesheet or completing pending metadata cannot clear
the fallback, and only the explicit retry reload recovers. GitHub
Pages controls production cache headers; the local server sends
`Cache-Control: no-cache` for development only.

## Local development

Requires Node.js 24 and npm. Run `npm ci`, then `npm start`, and open
<http://127.0.0.1:4173/ousgroup/>. FFmpeg is not required for `npm test`,
local public playback or the local server; the album media tools
(`import:album`, `verify:audio`, optional `tools/encode-audio.mjs`/
`tools/verify-audio.mjs`) and the separate real-FFmpeg integration suite
(`npm run test:integration`) invoke it. The local server
serves only `site/` under `/ousgroup/`, supports HTTP Range (`206`/`Content-Range`,
`416` for invalid ranges), rejects dot-prefixed/hidden segments and path traversal,
and serves `.m4a` as `audio/mp4`, `.webp` as `image/webp` and `.json` as
`application/json`. After editing `site/app.js`, `site/player.js` or
`site/styles.css`, run `npm run version:assets` to stamp the shared release
token into `index.html` and the `player.js` import (the unit suite fails if it
drifts).

## Adding an album

The permanent procedure is [`docs/ALBUM_RELEASE.md`](docs/ALBUM_RELEASE.md). A
routine release is a content operation, not an application rewrite:

1. Put lossless WAV/FLAC masters, supplied artwork and a source manifest prepared
   from `docs/templates/album.json` in a directory outside `site/` and the
   repository's published tree (masters are never committed). Do not invent
   metadata, credits, dates or rights; ask the user for material gaps.
2. Preflight without writing anything:

   ```sh
   npm run import:album -- /path/to/source-album --dry-run
   ```

   Dry-run validates metadata/paths, symlinks, source mapping, conflicts, source
   audio codecs/sample rates/channels/durations, artwork plans and projected
   publication size, and explicitly lists encoding/gain/WebP/report/publication as
   remaining steps.
3. Import:

   ```sh
   npm run import:album -- /path/to/source-album
   ```

   The importer stages generated assets outside `site/`, encodes AAC-LC 256 kb/s
   from lossless sources with its own bounded uniform gain search, prepares WebP
   artwork, verifies staged structure and audio, writes `reports/<id>.json`, then
   atomically publishes `site/albums/<id>/` and appends the album ID to
   `site/catalog.json`. It leaves sources untouched, refuses implicit overwrite
   (existing album/report conflicts fail; deliberate replacement requires
   `--replace`), cleans staging and rolls back on any failure, and never commits,
   pushes or deploys.
4. Verify and test:

   ```sh
   npm run verify:catalog
   npm run verify:audio
   npm test
   node .opencode/check.mjs
   ```

   Restart or reload the page: a new catalog entry appears automatically in
   catalog order with no application change (a second entry switches
   `/ousgroup/` from the single-release shortcut to the catalog; no metadata is
   duplicated in `catalog.json`). Then inspect the report and diff, confirm only
   the new album/catalog/report changed for a routine release, and create a
   focused release PR. Audio/artwork standard changes are separate engineering
   decisions; application/importer changes require their own tests/review and
   must not be bundled into routine imports.

`tools/encode-audio.mjs <source-dir> <output-dir>` remains an optional lower-level
utility for encoding a source manifest's audio only; `tools/verify-audio.mjs
[album-id | album-dir]` verifies all catalog albums or one album. Reports live
outside the public site at `reports/<album-id>.json`; `verify:catalog` checks that
each catalog album has its report.

## Catalog and publication limits

`npm run verify:catalog` is FFmpeg-free and validates: unique filesystem-safe
album IDs and valid catalog references; required metadata and strict contract
fields; unique sequential track identities; canonical paths/extensions; every
referenced asset exists; MP4 basic structure (`ftyp`/M4A, `moov` before `mdat`,
`mp4a` entry), size sanity vs duration; WebP header, dimensions matching metadata;
no unexpected files, masters, legacy audio formats (MP3/Ogg/Opus/FLAC/WAV/AAC) or
symlinks in `site/`; exact catalog/album-directory consistency; and publication
size from the actual `site/` tree (not Git history):

- **800 MB decimal early warning** (80% of the 1 GB GitHub Pages published-site
  limit; 1,000,000,000 bytes hard failure).
- **50 MiB per-file warning** and **100 MiB hard file limit** (GitHub's file
  limits; 100 MiB = 104,857,600 bytes).
- GitHub Pages' **100 GB/month soft bandwidth limit** is documented but cannot be
  computed from a directory; it is not approximated with a misleading local
  number. Repository history size is separate from published site size.

Current published tree: 61 files, 171,680,641 bytes (171.7 MB decimal; 21.5% of
the 800 MB warning threshold, 17.2% of the 1 GB limit). No Git LFS, CDN, external
storage or history rewriting is used.

## Tests

`npm test` starts `tools/serve.mjs` on an ephemeral port and runs the FFmpeg-free
unit suite (`node --test tests/unit/*.test.mjs`), Cypress E2E in Electron and the
Playwright mobile bootstrap suite (`tests/mobile/bootstrap.test.mjs`, Chromium
and WebKit). `npm run test:unit`, `npm run test:mobile`, `npm run test:e2e`
(expects port 4173) and `npm run test:integration` also exist. The integration
suite uses real FFmpeg on small synthetic lossless inputs and is separate so
`npm test` stays independent of FFmpeg. Local developers run the same real
integration suite by installing FFmpeg/FFprobe (`ffmpeg -version` and
`ffprobe -version`) and running `npm run test:integration`; it skips with an
explicit missing-tool reason locally, while CI sets `REQUIRE_FFMPEG=1` so a
missing tool fails the required check. Playwright browser binaries are installed
in CI with `npx playwright install --with-deps chromium webkit`.

- Unit tests (139 tests) cover metadata/schema/path/date/size validation,
  catalog/filesystem consistency, an independent `nwp` release regression
  (membership, artist/title/year 2016, 33 tracks, `Mantua` bonus, front/back
  artwork, reused file-integrity checks plus in-memory removal/year-mutation and
  third-release proofs), FFmpeg-free tool helpers, album-relative URL
  resolution, player failure-recovery semantics (Previous/Next from
  error/blocked, failed first track no-op, healthy three-second threshold and
  stale promise/event guards), player stale-event/race guarantees, lazy loading,
  volume preservation, catalog/album switch unit fixtures, migration byte
  identity/checksum evidence, 19-22 back-artwork metadata/report/WebP-dimension
  expectations, boot markup (discography landing, artwork stage/back/toggle)
  for catalog/album views and the single relocatable notice, asset release-token
  consistency, bootstrap markup,
  deterministic production audio Range-probe coverage against a local HTTP
  server (valid 206, HTTP 200 full-response cancellation, MIME/Range header and
  truncated/oversized body failures, explicit timeouts), server
  MIME/range/traversal and legacy-format isolation, and importer
  orchestration/rollback via fake subprocesses (orchestration evidence only —
  never claimed as proof of real AAC encoding).
- Cypress E2E (81 tests in Electron/Chromium) plays real AAC audio and covers
  bootstrap hardening (HTTP/module/init failures, stale-release HTML/DOM
  mismatch, bounded request/body timeouts on a shared catalog deadline, invalid
  manifest JSON and retry recovery), alongside the existing full single-album
  regression suite pinned to one-album `19-22` isolation
  (progress, pause/resume, seeking/keyboard seek, rapid switching, stale events,
  missing/invalid audio recovery, legacy quality isolation, Range/206,
  accessibility, 320 px phone layout, Media Session/volume), the catalog and URL
  navigation suite with deterministic synthetic fixture albums (catalog order,
  captions/neutral `—` and accessible link text, browse-without-listening,
  pushState/popstate focus and modified clicks, direct entry/reload/unknown IDs,
  single-album shortcut, idle-on-open, leave-during-playback reset/late-play/
  seek-preview guards, volume/mute retention, theme reset/default, delayed/
  failed catalog, manifest and artwork recovery with focus, scroll restoration,
  long-text/320px layout, narrow transport content-sizing and 180 px normal
  budget at 320×568 plus long-title/notice error and blocked states at 320×480
  and breakpoint boundaries, Media Session registered action handlers exercised
  through a controlled browser test double including catalog inertness, active
  album retargeting, final-track non-wrap and unsupported actions/setters, and a
  390×844 long-list playback-recovery regression asserting real viewport bounds
  for late-track 404 error/retry, blocked guidance and ended/replay with the
  transport before any control click or scroll-into-view, plus catalog back
  hover preview (on-demand single request, distinct 128×128 front and 256×128
  back fixtures, computed opacity/visibility and natural dimensions,
  object-fit/currentSrc, stable box/proportions, leave restore,
  touch/keyboard/non-hover exclusion, failure fallback), album artwork toggle
  (front initially, no entry back download, Polish labels whose accessible
  name includes the visible `Obróć` text, 44 px target, click/Enter/Space
  repeated toggling, playback/position/volume/Media Session unchanged,
  computed front/back rendering, pending `Wczytuję`/aria-busy/live feedback,
  cancel and late success/failure silence, failure `Ponów` retry with a
  genuinely new request succeeding, front-fallback assistive hiding, no-back
  album remaining usable, reset across navigation, stale src clearing, and
  320px/landscape geometry)), plus an unstubbed real-catalog smoke that
  enumerates `site/catalog.json` dynamically, checks loaded front covers,
  captions/open affordance and unloaded-back expectations, conditions every
  back/toggle assertion on the album manifest so albums without optional back
  artwork stay fully usable without exposing a toggle, exercises real
  back-artwork toggle on every published album that has one, verifies no back
  download on catalog/album entry, plays track
  01 of every published album on its canonical M4A, asserts complete covers
  above the transport with manifest proportions at 1280×720 and 320×568, and
  checks short landscape 568×320 and 1024×360 covers (width floor ≥120 px,
  natural aspect, album metadata, complete cover stage and artwork toggle clear
  above the transport at scroll top, reachable full artwork/first row/play
  control, no overflow) with portrait resize restore on both releases.
- `tests/mobile/bootstrap.test.mjs` (Playwright, mobile Chromium and WebKit)
  covers successful mobile initialization, module-load failure recovery,
  hanging catalog response bodies and hanging stylesheets timing out into a
  persistent terminal fallback verified with real retry clicks (including a
  timeout firing before `<body>` arrives, an empty body finishing while
  DOMContentLoaded is blocked, and stylesheet release not clearing the error),
  failed stylesheets not causing a false watchdog timeout after the app settles,
  WebKit terminal-failure isolation over lifecycle events, routing, Media
  Session actions, stylesheet release and pending manifest completion after a
  direct album initializes, sibling manifest cancellation on failure, a
  returning user with a warmed browser cache across two application releases,
  touch artwork toggle while real track 01 plays (single on-demand back load,
  real front/back computed rendering at manifest sizes, stable stage, labels,
  playback/position/selection unchanged), and real reduced-motion emulation
  checking computed transition/animation durations and scroll behavior with
  the toggle still completing visibly.
- `tests/integration/import-real.test.mjs` (via `npm run test:integration`)
  demonstrates real-FFmpeg import of small synthetic 44.1/48 kHz WAV/FLAC tracks
  with generated artwork, including bounded gain correction and failed-import
  safety (the fake-tool unit tests cover publication-failure injection and
  rollback orchestration).

Local test readiness, remote CI and GitHub Pages deployment are separate states.
Local phone/desktop renders were reviewed for the catalog, `nwp` and the updated
`19:22` view (including 320px stacking, focus ring, themes, both artwork sides
at desktop/portrait/short landscape and zoom/text-zoom simulations), but
automated tests cannot prove audible quality or physical-device behavior.
Before a
hardware-verified release, do a short manual pass on phone and desktop:
listening (including all 33 `nwp` tracks), autoplay gesture, keyboard/focus,
narrow width, 200% zoom, safe areas, reduced motion, screen reader and network
interruption. The corrective −0.4 dB pre-quantization attenuation for `nwp` and
its low-bitrate warnings should be included in that listening review.

## Deployment

`.github/workflows/pages.yml` runs `npm ci`, ensures FFmpeg and FFprobe are
available (installing Ubuntu's `ffmpeg` package only if the runner lacks them),
installs Playwright Chromium and WebKit browsers, then runs
`npm run verify:catalog`, `REQUIRE_FFMPEG=1 npm run test:integration` and
`npm test` on pull requests to `main` and pushes to `main` with
`contents: read`. The integration step fails closed if the tools are missing
rather than accepting a skip. On a successful push to `main` it uploads the
tested `site/` directory with `actions/upload-pages-artifact@v5`; a separate
`deploy` job with `pages: write` and `id-token: write` deploys with
`actions/deploy-pages@v5`. Failure screenshots are kept as a 7-day artifact only
on failure.

Pre-deployment gates run on every PR/push. After the deploy job completes, the
post-deployment `production-smoke` job runs `node tools/smoke-production.mjs`
against the deployed GitHub Pages URL with mobile Chromium, checking that the
catalog becomes available, loading resolves, critical resources return 200, the
catalog/album metadata loads and no fatal initialization errors occur. For
every album discovered dynamically from the deployed `catalog.json` and its
deployed `album.json`, it also sends a bounded GET request with
`Range: bytes=0-99` to that album's manifest-derived audio track and verifies
HTTP `206`, valid `Content-Range` for the requested interval with a valid total
size, `Content-Type: audio/mp4`, `Accept-Ranges: bytes` and a 100-byte body;
unexpected/full responses are cancelled or aborted before consuming the complete
audio asset.

Production smoke verification checks the deployed environment and GitHub Pages
Range/MIME behavior; it is not proof that an unmerged candidate branch is
deployed, and the task/feature branch must not be deployed merely to test
candidate changes. Candidate-code verification is local (and CI on the PR):
`npm run verify:catalog`, `npm test`, `npm run test:integration` and, where
FFmpeg is available, `npm run verify:audio`. Production smoke runs only after a
merged `main` push deploys.

A manual post-deploy check can use <https://janmrow.github.io/ousgroup/> and
GET-based Range verification (HEAD may ignore `Range` on GitHub Pages):

```sh
curl -sI https://janmrow.github.io/ousgroup/catalog.json
curl -sI https://janmrow.github.io/ousgroup/albums/19-22/album.json
curl -sI https://janmrow.github.io/ousgroup/albums/19-22/audio/01.m4a
curl -sS -D - -o /dev/null \
  -H 'Range: bytes=0-99' \
  https://janmrow.github.io/ousgroup/albums/19-22/audio/01.m4a
```

Expect `200` with JSON content types for the metadata; `200` with
`Content-Type: audio/mp4`, `Accept-Ranges: bytes` and length `3706642` for the
first audio HEAD request; and for the GET range request `206` with
`Content-Type: audio/mp4`, `Accept-Ranges: bytes`,
`Content-Range: bytes 0-99/3706642` and `Content-Length: 100`. The audio total
is read from the response/contract, not hardcoded in the smoke. In the browser network panel,
`/ousgroup/` should show the catalog with only front-cover image requests and no
audio requests until a play gesture; hovering a release on a hover-capable
pointer requests only that release's back artwork, and opening
`?album=19-22` or `?album=nwp` directly requests only that album's front
artwork until the `Obróć` control is used. Playback should request only the
selected `.m4a`, start without downloading whole files first, seek within a
track, and show no quality selector. Back and Forward navigation should update
the view without reloading or requesting audio, and returning to the catalog
should stop playback and clear the audio source.

Remaining manual release checks: audible playback and AAC-LC decoding on
iOS/iPadOS 18+, Android 10+, macOS, Windows 10/11, mainstream Linux, Safari and
Edge; autoplay gesture; network interruption/error/retry; keyboard/focus, screen
reader, 200% browser zoom, safe areas, reduced motion and narrow/desktop layout;
and GitHub Pages MIME/range/cache behavior. True Peak values were measured with
FFmpeg 8.0.1 `ebur128`; other meters/encoder versions may report slightly
different values, and clipping already present in source masters remains. The
`nwp` 32-bit float supplied masters were converted to integer PCM source copies
for audio standard v1 (see above); this is a technical import fact, not a
listening-quality verification.

## OpenCode harness

Instructions live in `AGENTS.md` (including album-release discoverability),
product context in `PRODUCT.md`, and roles, model IDs, permissions and hard
policies only in `opencode.jsonc`. Validate with `node .opencode/check.mjs`
(effective roles, models/providers, representative developer autonomy,
prohibited operations and child boundaries; it does not run product tests or live
agents), then run `opencode`.

`developer` is the primary autonomous agent with shell, external-directory, file,
network, Git and GitHub CLI access by default. Hard policies still deny privilege
escalation, obvious destructive system or worktree operations, force-pushes,
direct pushes to `main`, remote branch deletion, PR merging and protected
credential files. `tester` may edit only `tests/`; `tester`, `reviewer` and `ux` do
not inherit developer shell access, and `reviewer` and `ux` are read-only. These
rules are practical guardrails, not an OS sandbox: task scope in `AGENTS.md`
remains the main boundary.

A normal implementation request authorizes a task branch from `origin/main`,
commits, a non-force push to that branch and an open PR against `main` using
native `git`/`gh`; it stops without merging. Publication is skipped only when the
task explicitly excludes it. Do not rely on saved "always allow" approvals: they
are local, project-scoped and not part of the repository. If project roles look
missing, check `OPENCODE_DISABLE_PROJECT_CONFIG`: while set, project config is
ignored; start a clean shell without it and verify with
`opencode debug agents --standalone` and `node .opencode/check.mjs`.

## Sources and licences

- Ponytail 5.4.0 — DietrichGebert/ponytail, pinned at
  `c01848810e995f356b91dfcf5d1d24fa8c5dda67`: `ponytail` and `ponytail-review`,
  unmodified; shared MIT licence in `.opencode/skills/ponytail/LICENSE`.
- Impeccable 4.13.16 — pbakaus/impeccable, pinned at
  `e27f603ee6259fd7a7bc1429b9006a1bb3f16bca`: selected references only
  (`mode-persuade`, `operate`, `craft-floor`, plus `LICENSE` and `NOTICE.md`)
  behind the local `impeccable-ousgroup` profile; no engine, hooks, commands,
  server or detectors are installed. See
  `.opencode/skills/impeccable-ousgroup/NOTICE.md`. Updating a skill requires a
  deliberate replacement from a new pinned SHA after reviewing the diff and
  rerunning `node .opencode/check.mjs`.

The root MIT `LICENSE` covers the OusGroup code and tests only. The audio
recordings and artwork are not licensed by MIT; this repository grants no licence
to the music or artwork, whose rights remain with their respective holders.
Artist and mix/master credits are reproduced from the supplied release materials
without asserting further rights. Publication rights/authorization must be
confirmed before releasing future albums.
