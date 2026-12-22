# OusGroup — multi-album player

Static, data-driven music player for **OusGroup**:
<https://janmrow.github.io/ousgroup/>. The current catalog contains one release,
**19:22** by **Tech** (2026, ten tracks; `19:22` is the album title, not a running
time).

Plain HTML, CSS and JavaScript modules under `/ousgroup/`: one native `<audio>`
element, relative asset URLs compatible with the `/ousgroup/` deployment path, no
runtime dependencies and no backend. `site/catalog.json` lists album IDs in
presentation order; each album is self-contained under
`site/albums/<album-id>/` with `album.json`, `artwork/*.webp` and `audio/NN.m4a`.
Album-specific facts are never hardcoded in application code.

```text
site/
  catalog.json                 # presentation order (currently ["19-22"])
  index.html, styles.css, app.js, player.js, favicon.svg
  albums/19-22/
    album.json
    artwork/cover.webp + cover-128/320/640.webp
    audio/01.m4a … 10.m4a
tools/
  audio-policy.mjs, artwork-policy.mjs  # shared standards/checks (no FFmpeg)
  catalog.mjs                  # metadata contract, path safety, size limits
  verify-catalog.mjs           # npm run verify:catalog (FFmpeg-free)
  verify-audio.mjs             # npm run verify:audio (FFmpeg/ffprobe)
  encode-audio.mjs             # AAC encode + bounded uniform gain search
  artwork.mjs                  # WebP derivatives (FFmpeg/libwebp)
  import-album.mjs             # npm run import:album
  serve.mjs                    # local static server for site/
docs/
  AUDIO_STANDARD.md, ARTWORK_STANDARD.md, ALBUM_RELEASE.md
  templates/album.json         # source manifest template
reports/
  19-22.json                   # authoritative technical release report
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
`cover-128/320/640.webp`; its `back.png` is not published or embedded (its palette
and rhythm guide the layout). Only the active album cover is loaded; a failed
cover image shows a surface-coloured placeholder with the manifest `alt` text and
never a stale previous cover.

## Listener experience

With a single catalog album, the page keeps the simple existing experience and
does not render a release picker. With multiple albums, a restrained native
`<select>` labelled **Wybierz album** appears above the album heading with
options in catalog order (`artist – title · year`), and the same tracklist,
credits and fixed transport are reused.

- All album manifests (`catalog.json` + `albums/<id>/album.json`) are fetched at
  boot so the picker labels come from the manifests without duplicating metadata
  in the catalog. No audio is requested before a play/track gesture; browsing or
  switching albums does not download audio tracks.
- Selecting another album stops the previous audio, clears the old source, starts
  the selected album idle at track 01 and never autoplays. Volume/muted preference
  is preserved. Track selection, previous/next, automatic progression and ended
  replay stay inside the active album. Stale play promises, media events, load
  attempts and seek previews are guarded by generation/tokens.
- Title, meta line, cover, tracklist, credits, transport, document title and
  Media Session metadata update together; no previous album's artwork or Media
  Session details remain authoritative.
- Catalog or album-manifest loading failures hide the album view, disable
  transport controls and show a Polish error notice with an explicit **Spróbuj
  ponownie** retry; no apparently functional player points at missing data.
  Track-level errors, blocked autoplay, retry, seek preview/cancel, keyboard
  Space semantics, stale event protection, 320 px layout and reduced motion are
  preserved from the existing player.

## Compatibility and limitations

Targets: iOS/iPadOS 18+, Android 10+, current macOS, Windows 10/11, current
mainstream Linux and modern Chrome, Safari, Edge and Firefox. AAC-LC is natively
supported across these targets, though playback may depend on available system
codecs in some Linux browser configurations; there is deliberately no legacy
codec fallback. The default `npm test` E2E run uses Electron 138 (headless
Chromium). No standalone Chrome, Firefox, Safari or Edge binary was available in
this environment, so those browsers, mobile and physical devices, real network
interruption, audible playback and system-codec availability remain manual
release checks (not inferred from Electron). Audio uses stable static URLs,
native decoding and browser HTTP caching; there is no application media cache,
offline mode, service worker or backend. GitHub Pages controls production cache
headers; the local server sends `Cache-Control: no-cache` for development only.

## Local development

Requires Node.js 24 and npm. Run `npm ci`, then `npm start`, and open
<http://127.0.0.1:4173/ousgroup/>. FFmpeg is not required for development, tests
or playback; only album media tools (`import:album`, `verify:audio`, optional
`tools/encode-audio.mjs`/`tools/verify-audio.mjs`) invoke it. The local server
serves only `site/` under `/ousgroup/`, supports HTTP Range (`206`/`Content-Range`,
`416` for invalid ranges), rejects dot-prefixed/hidden segments and path traversal,
and serves `.m4a` as `audio/mp4`, `.webp` as `image/webp` and `.json` as
`application/json`.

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

   Then inspect the report and diff, confirm only the new album/catalog/report
   changed for a routine release, and create a focused release PR. Audio/artwork
   standard changes are separate engineering decisions; application/importer
   changes require their own tests/review and must not be bundled into routine
   imports.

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

Current published tree: 21 files, approximately 73.6 MB decimal (9.2% of the
800 MB warning threshold, 7.4% of the 1 GB limit). No Git LFS, CDN, external
storage or history rewriting is used.

## Tests

`npm test` starts `tools/serve.mjs` on an ephemeral port and runs the FFmpeg-free
unit suite (`node --test tests/unit/*.test.mjs`) followed by Cypress E2E in
Electron. `npm run test:unit`, `npm run test:e2e` (expects port 4173) and
`npm run test:integration` also exist. The integration suite uses real FFmpeg on
small synthetic lossless inputs and is separate so normal development/CI remains
independent of FFmpeg.

- Unit tests cover metadata/schema/path/date/size validation, catalog/filesystem
  consistency, FFmpeg-free tool helpers, album-relative URL resolution, player
  album-switch stale-event/race guarantees, lazy loading, volume preservation,
  catalog/album switch unit fixtures, migration byte identity/checksum evidence,
  server MIME/range/traversal and legacy-format isolation, and importer
  orchestration/rollback via fake subprocesses (orchestration evidence only —
  never claimed as proof of real AAC encoding).
- Cypress E2E plays real AAC audio in Chromium/Electron (and locally installed
  Chrome/Firefox when run): the full existing single-album regression suite
  (progress, pause/resume, seeking/keyboard seek, rapid switching, stale events,
  missing/invalid audio recovery, legacy quality isolation, Range/206,
  accessibility, 320 px phone layout, Media Session/volume) plus multi-album
  discovery/selection with small synthetic fixture albums (real short AAC audio
  fixture, correct asset per album, idle-on-switch/no autoplay/no audio while
  browsing, within-album progression, rapid switching, failure/retry and artwork
  fallback).
- `tests/integration/import-real.test.mjs` (via `npm run test:integration`)
  demonstrates real-FFmpeg import of small synthetic 44.1/48 kHz WAV/FLAC tracks
  with generated artwork, including bounded gain correction and failed-import
  safety (the fake-tool unit tests cover publication-failure injection and
  rollback orchestration).

Local test readiness, remote CI and GitHub Pages deployment are separate states.
Before a hardware-verified release, do a short manual pass on phone and desktop:
listening, autoplay gesture, keyboard/focus, narrow width, 200% zoom, safe areas,
reduced motion, screen reader and network interruption.

## Deployment

`.github/workflows/pages.yml` runs `npm ci`, `npm run verify:catalog` and
`npm test` on pull requests to `main` and pushes to `main` with `contents: read`.
On a successful push to `main` it uploads the tested `site/` directory with
`actions/upload-pages-artifact@v5`; a separate `deploy` job with `pages: write`
and `id-token: write` deploys with `actions/deploy-pages@v5`. Failure screenshots
are kept as a 7-day artifact only on failure.

One-time setup: **Settings → Pages → Build and deployment → Source = GitHub
Actions**. Until this multi-album milestone is merged and deployed, production
still serves the previous generation assets, so the new paths are not
production-validated yet. After deployment, verify
<https://janmrow.github.io/ousgroup/> and minimal asset headers/ranges:

```sh
curl -sI https://janmrow.github.io/ousgroup/catalog.json
curl -sI https://janmrow.github.io/ousgroup/albums/19-22/album.json
curl -sI https://janmrow.github.io/ousgroup/albums/19-22/audio/01.m4a
curl -sI -H 'Range: bytes=0-99' https://janmrow.github.io/ousgroup/albums/19-22/audio/01.m4a
```

Expect `200` with JSON content types for the metadata; `200` with
`Content-Type: audio/mp4`, `Accept-Ranges: bytes` and length `3706642` for the
first audio request; and `206` with `Content-Range: bytes 0-99/3706642`,
`Content-Length: 100` for the range request. In the browser network panel,
playback should request only the selected `.m4a`, start without downloading whole
files first, seek within a track, show no quality selector, and request no audio
before a playback gesture; with a second published album, the **Wybierz album**
picker should list releases in catalog order and switching should stop playback
and leave the new album idle.

Remaining manual release checks: audible playback and AAC-LC decoding on
iOS/iPadOS 18+, Android 10+, macOS, Windows 10/11, mainstream Linux, Safari and
Edge; autoplay gesture; network interruption/error/retry; keyboard/focus, screen
reader, 200% zoom, safe areas, reduced motion and narrow/desktop layout; and
GitHub Pages MIME/range/cache behavior. True Peak values were measured with
FFmpeg 8.0.1 `ebur128`; other meters/encoder versions may report slightly
different values, and clipping already present in source masters remains.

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
