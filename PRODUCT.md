# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Audience and listener task

A listener arriving from a link on a phone or computer should recognise the
release and be able to start listening without an account. When OusGroup has
multiple releases, the listener can recognise and select an available album and
then identify its artist, title, artwork and tracklist.

## Known facts

- OusGroup is an independent music project. The current catalog contains two
  releases in presentation order:
  - the 2026 album `19:22` by `Tech` (album id `19-22`, ten tracks; direct link
    <https://janmrow.github.io/ousgroup/?album=19-22>; mix/master credits from
    the supplied tracklist are Mix & Master: Michos for 01 and 03–09, Tech for
    02, Hugiz for 10; track 10 is marked Bonus Track). It publishes the
    existing front cover derivatives and back artwork `artwork/back.webp`
    (1920×1148 from the supplied 6853×4096 `back.png`) with Polish alt text and
    matching report artwork.
  - `(N)asz (W)spólny (P)rojekt` by `Tech` (album id `nwp`, 2016, 33 tracks;
    direct link <https://janmrow.github.io/ousgroup/?album=nwp>; track 33
    `Mantua` is a Bonus Track). `releaseDate` is `2016` per owner confirmation
    (the front cover carries a `NIELEGAL II 2015` mark and the bonus WAV carries
    a 2016 creation date); the catalog shows `2016`. Its display
    tracklist follows the supplied back cover, which resolves filename
    differences for tracks 04 (`Wsiadasz?`), 18 (`Wszystko FUNKcjonuje jak
    należy`), 22 (`Czy jeszcze to odzyskam?`), 23 (`Co się dzieje z Techem?`)
    and 27 (`Ślady Feat. Łysy`). Album credit `Wykonawcy: Tech x Łysy` comes from
    the cover; producer credits come from the supplied track filenames
    (`Produkcja: Łysy` except tracks 10, 20 and 32; `Mantua` credits Łysy,
    Dj Monk and DarkBeatz). The release supplies front and back artwork as
    published WebP assets; the back loads on demand after a catalog hover
    preview or an album artwork toggle.
- `19:22` is the album title, not a duration or elapsed-time display.
- The site is a static, data-driven multi-album catalog and player under
  `/ousgroup/`: `site/catalog.json` lists album IDs in presentation order; each
  release is a self-contained directory `site/albums/<id>/` with `album.json`,
  `artwork/*.webp` and audio `audio/NN.m4a`. Album-specific title/artist/track
  facts are not hardcoded in application logic. Plain HTML, CSS and JavaScript
  modules, one native audio element, relative URLs, no external fonts, no runtime
  dependencies and no backend; album/artwork URLs resolve relative to each album
  manifest. Adding a catalog entry makes a future release appear automatically
  without an application change. The HTML references one content-derived
  release token for the stylesheet, module entry and transitive `player.js`
  import so normal deployments cannot pair cached assets from different
  releases; metadata fetches share a bounded ~15s catalog deadline, and an
  inline bootstrap fallback plus required-DOM validation show an actionable
  reloadable error (never infinite loading) when assets or initialization fail.
  The fallback watchdog remains active until the application and stylesheet
  settle, and if its timeout fires before the body exists it renders the error
  as soon as the body arrives, so a stalled stylesheet still yields an
  actionable reloadable error. A terminal bootstrap failure also shuts down an
  already initialized application: rendering, lifecycle synchronization,
  history navigation, playback controls and previously registered Media Session
  handlers stay inert, active audio is stopped and stale Media Session
  metadata is cleared, while stylesheet or pending-metadata completion cannot
  clear the fallback; only the explicit reload recovery starts the app again.
- With multiple catalog entries, `/ousgroup/` opens a Polish discography
  landing view: a restrained `OusGroup` h1, a `Dyskografia` section with the
  catalog release count, and one native link (`?album=<id>`) per release in
  catalog order. Each link covers an uncropped front-cover image in a
  consistent square (`object-fit: contain`) frame with responsive
  `srcset`/`sizes` from the manifest, and a caption with artist, title, year
  (or `—` when `releaseDate` is absent), track count and a visible
  `Otwórz album` affordance. The responsive grid stacks on narrow screens and
  reflows for future releases; no transport, skip link or picker appears on
  the catalog, and no bottom transport space is reserved. The catalog requests
  only front-cover artwork at init (never audio or back artwork). On
  hover-capable fine pointers (`(hover: hover) and (pointer: fine)`, non-touch
  pointer), hovering a link with `artwork.back` loads that back cover on demand
  and crossfades it into the same frame; pointer leave restores the front,
  failure leaves the front and link usable, and keyboard/touch never trigger
  the preview. Opening a release uses real relative URLs and the History API
  (`?album=<id>` album view, `./` “Wszystkie albumy” back link) with `popstate`
  support for Back/Forward, reload and direct entry; direct album entry
  requests only that album's front artwork. Unknown or malformed album IDs fall
  back to the catalog with a short Polish explanation without echoing the input
  or constructing media paths from it.
- The album view starts on the front cover. When the manifest publishes
  `artwork.back`, a compact 44 px button (`Obróć`, aria-label
  `Obróć na tylną okładkę` / `Obróć na przednią okładkę`, so the visible label
  is part of the accessible name) toggles front and back for mouse, touch and
  keyboard (Enter/Space); the back is loaded only on first activation. While a
  slow request is pending the button shows `Wczytuję` with `aria-busy`,
  announces the pending state and remains cancellable; a failed request keeps
  the front cover, container and playback usable, announces failure and turns
  the button into a retry (`Ponów`) that reloads the back on the next
  activation. Cancelled or obsolete requests never flip the cover or announce
  stale results. The back crossfades within the stable front-proportioned stage
  using `object-fit: contain` so the complete artwork and proportions are
  preserved without layout shift. Toggling changes only artwork and its Polish
  announcement; it never changes playback state, selected track, playback
  position, volume, Media Session state or the existing interactive HTML
  tracklist. Returning to the catalog or switching albums resets to front and
  clears stale back state or pending loads; albums without back artwork hide
  the control. Reduced motion disables transitions and decorative movement.
- With one catalog entry the existing single-release shortcut remains: the
  album opens directly at `/ousgroup/` with no catalog view and no back link.
  All album manifests are fetched at boot (small metadata only) so invalid
  manifests fail closed with the existing all-or-retry Polish error notice and
  explicit retry. One shared notice/status/live-region/retry/restart subtree
  exists: initial loading, manifest-failure and catalog notices stay in the
  page slot outside the hidden transport so they remain usable without the
  player, while album playback errors, blocked guidance and ended/replay move
  into the fixed transport so text and action stay visible with the transport at
  any scroll position, with one live announcement and one copy of each action.
  Expanding the transport expands bottom clearance and minimally moves only an
  in-view selected row clear of the notice; it does not force-scroll to the top
  or steal focus, and clearance is not shrunk on notice dismissal so the scroll
  position does not jump. Focus returns to the originating catalog link (and
  saved scroll position) on return.
- Opening or switching an album starts it idle at track 01, never autoplays and
  keeps volume/muted preference in the document. Only explicit playback intent
  requests audio. Returning to the catalog stops playback, pauses and clears the
  audio source, invalidates pending play/seek/artwork work, clears Media Session
  metadata and stale announcements, resets the theme, and prevents global Space,
  media keys, stale promises/events or `pageshow` from restarting hidden
  playback; same-view anchors and focus changes do not interrupt playback.
  Stale audio events, play() promises, seek previews and load attempts are
  guarded; track selection, previous/next, automatic progression, ended replay,
  seeking, retry and Media Session stay within the active album. From an
  `error` or `blocked` state on a non-first track, Previous immediately selects
  the preceding track paused without autoplay and clears the obsolete failure;
  Next follows the same paused recovery to the following track, and Previous on
  the first track is a safe no-op while explicit retry/resume remains available.
  Healthy Previous keeps the three-second restart-current-track rule.
  Track-level
  artwork load failure keeps a surface box with the supplied alt text and never
  shows a previous album's cover; catalog cover failure keeps the caption link
  readable and usable with the alt text fallback.
- The `nwp` album view uses a small scoped palette derived from its sepia/olive
  front artwork (`html[data-album-theme="nwp"]`) covering page, transport, focus,
  selected track, seek and `meta[name="theme-color"]` (`#1e1a12`), reset on exit
  and on the catalog. `19-22` and any future album without a scoped theme keep
  the default dark teal/burnt-orange palette and `#072125` theme color; there are
  no schema fields and no runtime color extraction. The catalog itself keeps the
  default palette. The `19:22` album layout/colors/tracklist/controls are
  preserved apart from the minimal `Wszystkie albumy` back link and the
  on-demand back-artwork toggle; picker-specific `data-multi` cover sizing is
  removed.
- Audio standard version 1: every track is delivered once as AAC-LC with the
  mandatory 256 kb/s encoder target (`-b:a 256k`) in an M4A/MP4 container
  (`mp4a`, major brand M4A), stereo, source sample rate preserved without
  resampling for at least 44.1 kHz and 48 kHz, fast start, one stream, metadata
  tags, complete decode and decoded True Peak ≤ -1.0 dBTP. The 256 kb/s target is
  distinct from content-dependent measured average output bitrate: low-complexity,
  quiet or silent material can legitimately measure well below 240 kb/s, measured
  bitrate is recorded in reports, must be finite/positive with a 280 kb/s upper
  safeguard, and values below 240 kb/s only emit a diagnostic warning. Valid
  measured digital silence is represented as explicit `truePeakDb: null` (-inf
  dBTP) and accepted below the ceiling; missing, malformed or failed measurements
  fail closed. There is no quality selector, lossless playback mode, format
  prioritization, codec fallback or quality preference; the obsolete
  `ousgroup.quality` localStorage value is ignored. AAC is lossy and is never
  advertised as lossless.
- The migrated `19-22` release preserves all PR #7 delivered assets
  byte-for-byte: ten M4A files with their original uniform −3.7 dB gain reduction
  (applied to the original lossless WAV masters before encoding, never
  re-encoded during migration), original track order/titles/durations/credits and
  the sRGB WebP cover derivatives (128/320/640/960 px). Source masters remain
  outside the repository; their clipping and decoded True Peak facts are recorded
  in `reports/19-22.json`.
- `nwp` was imported through the existing pipeline with its own album-wide
  uniform gain reduction selected by bounded gain search. It delivers 33
  AAC-LC 44.1 kHz stereo M4A files (256 kb/s target, fast start, complete decode,
  decoded True Peak **−25.352 to −1.777 dBTP**), **97,229,849 audio bytes**,
  measured bitrate 226.6–271.1 kb/s (tracks 10 at 233.3, 20 at 226.6 and 32 at
  229.6 kb/s carry the non-fatal diagnostic below 240 kb/s), plus front WebP
  cover 1200×1148 with 128×122/320×306/640×612 variants and back WebP
  1801×1417; all facts, warnings and measurements are in `reports/nwp.json`.
  The supplied sources were 32 32-bit float WAV files and one 24-bit PCM WAV
  (33 tracks total); audio standard v1 accepts 16/24/32-bit integer PCM
  (`pcm_s16le`/`pcm_s24le`/`pcm_s32le`) or FLAC. The retained originals were
  audited without integer quantization before replacement: all 33 stereo
  44.1 kHz tracks matched the verified mapping and inventory hashes, had no
  non-finite samples, and 2,804 samples (1,338 positive, 1,466 negative) in 22
  of the 32 float masters exceeded ±1.0, with maximum absolute sample
  1.04338002 (track 27); all were clamped at integer full scale in the earlier
  unity-converted copies, and separate original True Peak reached +1.720 dBTP
  (track 02). The smallest sufficient common attenuation on the 0.1 dB grid,
  **−0.4 dB**, was applied in double precision before integer quantization to
  all 33 tracks including the 24-bit bonus, producing fresh prepared PCM WAV
  copies (32-bit for 01–32, 24-bit for 33) with preserved stereo, 44.1 kHz rate
  and frame counts and no normalization/limiting/EQ/resampling/filters. All
  258,070,690 prepared samples matched original × gain within ≤0.5 LSB
  round-to-nearest (max 0.5, mean 0.2499 LSB) with zero saturation and channel
  changes; a reproducible check shows 1.05/1.20 and −1.05/−1.20 collapse to
  integer rails at unity but remain distinct after 1.6 dB attenuation. The
  importer then selected **−3.9 dB** after 16 attempts on the prepared inputs,
  giving **−4.3 dB total reduction versus original masters** (preparation −0.4
  plus importer −3.9, within the 12 dB combined limit). In `reports/nwp.json`,
  `encoding.uniformGainDb` is importer-only −3.9 dB, `source.sha256` /
  `source.truePeakDb` describe the prepared PCM inputs, and `output.sha256`
  describes published M4As; original-master hashes are retained privately, not
  published. Prepared-input peaks still produce source warnings above −1 dBTP on
  30 tracks (max +1.319 dBTP); uniform gain does not repair clipping already
  present in the recordings. Both supplied JPEG artworks carried embedded ICC
  profiles (3144 bytes) and are sRGB; WebP derivatives preserve RGB values with
  profiles stripped without color-managed conversion, and the import report
  records the manual sRGB confirmation warning. The replacement changed only
  `site/albums/nwp/audio/*.m4a` and `reports/nwp.json`; catalog, `album.json`
  (including owner-confirmed year 2016, titles, credits, order and bonus flag),
  artwork and all `19-22` assets stayed unchanged.
- Future albums are imported from lossless WAV/FLAC masters with a documented
  source manifest using `npm run import:album -- <source-dir> [--dry-run]
  [--replace]`. The importer validates metadata/paths, analyzes actual source
  codecs/rates/channels, encodes tracks from lossless sources (re-encoding from
  lossless sources for each bounded uniform-gain candidate), derives a bounded
  album-specific uniform gain reduction on a 0.1 dB grid (0–12 dB cap) from
  decoded AAC True Peak (never reusing an earlier album's gain), converts
  supplied artwork to WebP preserving its RGB pixel values (sRGB expected;
  embedded ICC/metadata profiles are stripped without color-managed conversion)
  without cropping/stretching/recoloring/upscaling
  (cover cap ~1200 px longest side, optional back ~1920 px, responsive cover
  variants), stages and verifies everything, writes `reports/<id>.json` outside
  the site, then atomically updates the album directory and catalog with rollback
  on failure. No compression/limiting/EQ/per-track normalization/resampling or
  lossy-to-lossy transcoding is applied. The importer never modifies sources and
  never commits/pushes/deploys.
- `docs/AUDIO_STANDARD.md`, `docs/ARTWORK_STANDARD.md`, `docs/ALBUM_RELEASE.md`
  and `docs/templates/album.json` are the authoritative standards/workflow.
  `npm run verify:catalog` (FFmpeg-free) checks metadata, canonical paths/files,
  basic MP4/WebP integrity, size limits and reports; `npm run verify:audio`
  (FFmpeg/ffprobe) performs full decode/True Peak/bitrate verification (finite
  positive measured bitrate with 280 kb/s upper safeguard, low-bitrate warnings
  only, explicit `null` true peak for measured digital silence). Current
  published site tree is 61 files, 171,680,641 bytes (171.7 MB decimal; 21.5% of
  the 800 MB early-warning threshold and 17.2% of the 1 GB GitHub Pages
  published-site limit), well below the 50 MiB Git per-file warning, 100 MiB hard
  file limit and 100 GB/month soft bandwidth limit (bandwidth is not measurable
  from the tree).
- Listening uses native browser decoding and static relative URLs with lazy
  `<audio preload="none">`; repeated playback may reuse browser HTTP cache but
  retention/offline playback is not guaranteed, and no application-managed media
  cache, service worker or backend exists. Transport/tracklist/artwork palette
  is grounded in the supplied covers (front shown in natural proportions
  without cropping, dark teal/burnt orange for `19:22` and default UI, scoped
  sepia/gold for `nwp`, and numbered rhythm guide the tracklist without
  duplicating the printed list). The main cover has a practical 120 px minimum
  width bounded by the available column, and on short viewports
  (`max-height: 32rem`) the layout compacts intro spacing, places the back link
  beside a compact title (1.25rem, or 1.5rem on desktop where the sticky intro
  also stops sticking), and keeps the complete front-cover stage and artwork
  toggle clear of the fixed transport at scroll top. On short wide viewports
  (`min-width: 860px`) the intro scrolls naturally while the full artwork and
  touch controls remain reachable without requiring the whole intro above the
  fold. At the 120 px minimum cover width in short landscape
  (`max-height: 32rem`, `min-width: 30rem`) the artwork toggle sits beside the
  stage rather than covering the artwork, keeping its 44 px target and the
  transport clearance. At or below 340 CSS px the fixed transport stacks
  metadata above controls with a content-sized metadata row instead of a
  vertical flex-basis gap (about 152 px tall at 320×568 for normal one-line titles); error and
  blocked notices stay readable and actionable without horizontal overflow or
  overlapping controls. Typography keeps the system sans-serif stack (full
  Polish glyph coverage, zero external fonts) with a restrained brand/section
  hierarchy, tabular numerals for years, counts and durations, and consistent
  weights and spacing across catalog, album and transport.
  Responsive `sizes` mirrors the catalog/main cover formulas. The UI remains
  Polish, mobile-first, keyboard accessible with visible focus and a live status
  region.

## Open questions

- Publication terms and rights for the recordings and artwork are not documented
  in this repository; the MIT licence covers code and tests only and grants no
  licence to music or artwork. Inclusion of the second release `nwp` and its
  front/back artwork in this public PR was explicitly requested by the owner;
  future releases still require confirmed publication authorization before
  import/publishing. Audible quality of `nwp` is not listening-tested: the
  corrective −0.4 dB pre-quantization attenuation, numeric sample/quantization
  checks and the importer's remaining uniform gain are technical measurements,
  not a perceptual listening claim.
- Physical-device listening and browser coverage (iOS/iPadOS 18+, Android 10+,
  macOS, Windows 10/11, mainstream Linux, Chrome, Safari, Edge, Firefox) and real
  network interruption still need manual confirmation before treating a release
  as verified on hardware. AAC-LC playback may depend on available system codecs
  in some Linux browser configurations; no legacy codec fallback is provided.
  Automated tests run in Electron/Chromium plus targeted mobile Chromium and
  WebKit checks (bootstrap/error recovery, artwork toggle/playback isolation
  and real reduced-motion CSS). Standalone Chrome, Firefox, Safari, Edge, full
  mobile interaction and physical devices remain unverified in this
  environment.
  Catalog, catalog hover/touch back-artwork preview, album artwork toggling,
  URL navigation, reset, failure behavior, notice/transport visibility with
  real viewport bounds, short landscape covers and portrait resize restore are
  exercised with deterministic synthetic fixture albums and a real-catalog
  Cypress test; visual evidence comes from local phone/desktop renders, while
  audible playback, touch hardware, 200% browser zoom and screen-reader behavior
  remain manual release checks.
- Source masters for `19:22` are not in the repository, so their original
  SHA-256 checksums cannot be recorded in `reports/19-22.json`; delivered M4A
  output checksums are recorded and the audio bytes match PR #7.
