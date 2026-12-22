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

- OusGroup is an independent music project. The current catalog contains one
  release: the 2026 album `19:22` by `Tech` (ten tracks; mix/master credits from
  the supplied tracklist are Mix & Master: Michos for 01 and 03–09, Tech for 02,
  Hugiz for 10; track 10 is marked Bonus Track).
- `19:22` is the album title, not a duration or elapsed-time display.
- The site is a static, data-driven multi-album player under `/ousgroup/`:
  `site/catalog.json` lists album IDs in presentation order; each release is a
  self-contained directory `site/albums/<id>/` with `album.json`, `artwork/*.webp`
  and audio `audio/NN.m4a`. Album-specific title/artist/track facts are not
  hardcoded in application logic. Plain HTML, CSS and JavaScript modules, one
  native audio element, relative URLs, no external fonts, no runtime dependencies
  and no backend; album/artwork URLs resolve relative to each album manifest.
- With one catalog entry the listener experience stays the current simple page
  with no release picker or empty navigation. With multiple entries a restrained
  native `<select>` labelled "Wybierz album" appears above the album heading,
  with options in catalog order (`artist – title · year`); single-album behavior
  remains otherwise unchanged. All album manifests are fetched at boot (small
  metadata only) to populate the picker without duplicating metadata in the
  catalog; audio and artwork are not downloaded by browsing the picker, and audio
  is only requested on a playback gesture.
- Selecting another album stops the previous playback, starts the selected album
  idle at track 01, never autoplays, keeps volume/muted preference, updates
  artwork/title/meta/tracklist/credits/document title/Media Session, and keeps
  previous/next/automatic progression/ended replay within the active album.
  Stale audio events, play() promises, seek previews and load attempts are
  guarded; catalog or album manifest loading failures disable the transport and
  show a Polish error with an explicit retry rather than a functional-looking
  player. Artwork load failure keeps a surface box with the supplied alt text and
  never shows a previous album's cover.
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
  published site size is about 73.6 MB decimal, well below the documented
  800 MB early-warning threshold, 1 GB GitHub Pages published-site limit, 50 MiB
  Git per-file warning, 100 MiB hard file limit and 100 GB/month soft bandwidth
  limit (bandwidth is not measurable from the tree).
- Listening uses native browser decoding and static relative URLs with lazy
  `<audio preload="none">`; repeated playback may reuse browser HTTP cache but
  retention/offline playback is not guaranteed, and no application-managed media
  cache, service worker or backend exists. Transport/tracklist/artwork palette
  is grounded in the supplied covers (square front shown in natural proportions,
  dark teal to burnt orange palette and numbered rhythm guide the tracklist
  without duplicating the printed list). The UI remains Polish, mobile-first,
  keyboard accessible with visible focus and a live status region.

## Open questions

- Publication terms and rights for the recordings and artwork are not documented
  in this repository; the MIT licence covers code and tests only and grants no
  licence to music or artwork. Future releases require confirmed publication
  authorization before import/publishing.
- Physical-device listening and browser coverage (iOS/iPadOS 18+, Android 10+,
  macOS, Windows 10/11, mainstream Linux, Chrome, Safari, Edge, Firefox) and real
  network interruption still need manual confirmation before treating a release
  as verified on hardware. AAC-LC playback may depend on available system codecs
  in some Linux browser configurations; no legacy codec fallback is provided.
  Automated tests run in Electron/Chromium only. Chrome, Firefox, Safari, Edge,
  mobile and physical devices remain unverified in this environment.
  Multi-album selection was exercised with small synthetic fixture albums in
  tests, not by adding a fake production release.
- Source masters for `19:22` are not in the repository, so their original
  SHA-256 checksums cannot be recorded in `reports/19-22.json`; delivered M4A
  output checksums are recorded and the audio bytes match PR #7.
