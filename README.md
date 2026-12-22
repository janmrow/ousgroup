# OusGroup — Tech, 19:22

Static web player for **19:22** by **Tech** (OusGroup): <https://janmrow.github.io/ousgroup/>.
`19:22` is the album title, not a running time.

Plain HTML, CSS and JavaScript modules under `/ousgroup/`: one native `<audio>` element,
relative asset paths, no runtime dependencies and no backend. Audio is lazy: nothing under
`audio/` is requested until the first Play or track gesture.

## Audio format

Every track is delivered as one canonical **AAC-LC 256 kb/s** file in an MPEG-4 audio
container: `audio/NN.m4a`, MIME type `audio/mp4`, codec identifier `mp4a.40.2`. There is no
quality selector, lossless playback mode, format prioritization, codec fallback, pending
quality change, quality hint or quality preference. The obsolete `ousgroup.quality`
`localStorage` value has no influence on playback and is not migrated.

AAC-LC at 256 kb/s was chosen for high-quality music playback with broad native support in
modern browsers and devices, reasonable asset size and one simple source path per track.
AAC is lossy and is never advertised as lossless.

All ten tracks were encoded from the verified lossless FLAC assets that were previously in
`site/audio/` (originally derived from the supplied WAV masters; never from MP3 or Opus).
The recordings were not normalized, remastered, resampled, gain-adjusted or truncated:
sample rate stays 44.1 kHz, channels stay stereo, and title/artist/album/track metadata is
preserved. Encoding used FFmpeg 8.0.1 with the native AAC encoder:

```sh
ffmpeg -i input.flac -map 0:a:0 -map_metadata -1 -map_chapters -1 \
  -c:a aac -profile:a aac_low -b:a 256k \
  -movflags +faststart -fflags +bitexact \
  -metadata artist="Tech" -metadata album="19:22" \
  -metadata track="N/10" -metadata title="..." -f ipod output.m4a
```

Each output was verified with `ffprobe` and a full `ffmpeg` decode: AAC-LC (`profile=LC`,
`codec_tag_string=mp4a`), MPEG-4/M4A container, 44.1 kHz stereo, one audio stream only,
matching tags, appropriate average bitrate (260–268 kb/s), duration within 0.0007 s of the
source after AAC delay/padding, and a valid fast-start layout (`moov` before `mdat`).

| File | Bytes | Stream bitrate |
|---|---:|---:|
| `site/audio/01.m4a` | 3,708,093 | 262 kb/s |
| `site/audio/02.m4a` | 10,202,350 | 260 kb/s |
| `site/audio/03.m4a` | 7,075,433 | 267 kb/s |
| `site/audio/04.m4a` | 9,375,869 | 267 kb/s |
| `site/audio/05.m4a` | 5,967,673 | 268 kb/s |
| `site/audio/06.m4a` | 5,272,013 | 262 kb/s |
| `site/audio/07.m4a` | 9,022,045 | 268 kb/s |
| `site/audio/08.m4a` | 8,754,456 | 266 kb/s |
| `site/audio/09.m4a` | 7,260,885 | 262 kb/s |
| `site/audio/10.m4a` | 7,046,027 | 261 kb/s |
| **Total (10 files)** | **73,684,844** | **265.9 kb/s avg** |

Before migration, `site/audio/` held 30 files: MP3 88,695,003 bytes + Ogg Opus 43,056,008
bytes + FLAC 224,709,501 bytes = 356,460,512 bytes. The new AAC delivery is 73,684,844
bytes, a reduction of 282,775,668 bytes (~79.3%). The whole `site/` artifact shrank from
356,697,697 bytes to 73,913,180 bytes (~73.9 MB decimal / 70.5 MiB), within GitHub Pages
limits (1 GB site, 100 MiB per file).

### Compatibility and limitations

Targets: iOS/iPadOS 18+, Android 10+, current macOS, Windows 10 and 11, current mainstream
Linux distributions, and modern Chrome, Safari, Edge and Firefox. AAC-LC is natively
supported across these targets, but playback may depend on available system codecs in
some Linux browser configurations. There is deliberately no legacy codec fallback.

Automated checks run in Electron/Chromium only (Node.js 24.20.0, Cypress 15.21.2 /
Electron 138 headless). They do not verify Safari, Firefox, Android, iOS or physical-device
compatibility; audible playback, real network interruption and additional browsers remain
manual release checks.

Audio uses stable static URLs, native decoding and browser HTTP caching. Repeated playback
may reuse cached responses, but retention and offline playback are not guaranteed; there is
no application cache, service worker or backend. GitHub Pages controls production headers;
the local server's `Cache-Control: no-cache` is dev-only.

## Local development

Requires Node.js 24 and npm. Run `npm ci`, then `npm start`, and open
<http://127.0.0.1:4173/ousgroup/>. FFmpeg is not required for development, tests or
playback. The local server serves only `site/` beneath `/ousgroup/`, supports HTTP byte
ranges (`206`/`Content-Range`) and returns `404` for missing or out-of-scope paths. Audio
media type: `audio/mp4` (`.m4a`).

### Architecture

- `site/album.js` — centralized album metadata, ASCII source paths, titles, durations,
  credits and one canonical `src` (`audio/NN.m4a`) per track.
- `site/player.js` — playback logic only: play/pause, selection, previous/next, seeking,
  automatic progression, stale-event/promise protection, buffering/error/retry states and
  Media Session-friendly state snapshots. It accepts the audio element and does not touch
  the DOM.
- `site/app.js` — binds DOM controls, the Polish live region, error UI, volume and Media
  Session hooks.
- `site/index.html`, `site/styles.css`, `site/favicon.svg`, `site/artwork/` — static page,
  local SVG favicon and sRGB WebP front-cover derivatives (`back.png` is not embedded; its
  palette and rhythm guide the layout). `site/audio/` holds exactly ten `.m4a` files.
- `tools/serve.mjs` — local static server; `tools/encode-audio.mjs` — manual media helper.

## Tests

`npm test` runs the unit suite (`node --test`) and Cypress E2E in Electron; `tests/run.mjs`
starts `tools/serve.mjs` on an ephemeral port and shuts it down afterwards.
`npm run test:unit` and `npm run test:e2e` also exist (`test:e2e` expects `npm start` on
port 4173).

- Unit tests use a controlled fake media element to check promise/event order and player
  reliability: one canonical source per track, no quality/format state, stale
  errors/rejections, rapid switching, `sync()` reconciliation, error/retry without format
  fallback, local-server `audio/mp4` MIME and byte ranges, presence of exactly ten valid
  `.m4a` assets with MP4 fast-start layout, and absence of legacy delivery assets.
- E2E tests play real AAC audio in Chromium: progress, pause/resume, seeking, track
  switching and automatic progression, rapid switching and stale events, missing/invalid
  audio recovery and explicit retry without requesting another format, legacy
  `ousgroup.quality` isolation, removed quality controls, keyboard/pointer controls,
  accessibility and mobile/desktop layouts. No audio request occurs before playback intent.
- `node .opencode/check.mjs` validates the OpenCode harness configuration only.

Local test readiness, remote CI and GitHub Pages deployment are separate states. Before a
hardware-verified release, do a short manual pass on phone and desktop: listening, autoplay
gesture, keyboard/focus, narrow width, 200% zoom, safe areas, reduced motion, screen reader
and network interruption.

## Media preparation and verification

Original WAV/FLAC masters, `front.png`, `back.png` and `Tracklista.txt` stay outside Git;
only web derivatives in `site/` are committed, and normal development/tests/CI never access
the masters. Keep masters outside `site/` and outside normal Git tracking (WAV and FLAC
files are ignored).

For future albums, use one reproducible workflow:

1. Put lossless WAV or FLAC masters in a directory outside the repository, named with a
   two-digit track prefix matching `site/album.js` (for example `01. Title.wav` or
   `01.flac`). Sources must be stereo and match the durations in `album.js`.
2. Run the helper with a separate output directory so committed files stay untouched and
   collision protection remains active:

   ```sh
   node tools/encode-audio.mjs /path/to/masters /tmp/19-22-aac
   ```

   The helper requires FFmpeg/ffprobe only here. It validates lossless source format
   (FLAC or 16/24/32-bit PCM WAV), stereo channels and duration; refuses to overwrite
   existing outputs or use the masters directory as output; encodes AAC-LC 256 kb/s `.m4a`
   with fast start and metadata from `album.js`; fully decodes and probes every output for
   codec/profile/container/sample rate/channels/bitrate/duration/tags/single stream;
   verifies `moov` precedes `mdat`; removes partial outputs on failure; and prints each
   file size and the total.
3. Inspect the verified output, then copy the new `NN.m4a` files into `site/audio/` (and
   update `site/album.js` when adding an album or track). Never commit the masters or run
   FFmpeg during normal development, tests or deployment.

For this migration, the ten previously verified lossless FLAC assets were used as the
encoding source; all replacement `.m4a` files were generated and validated before the old
MP3, Ogg Opus and FLAC delivery assets were removed from the current tree. Front artwork
derivatives are WebP quality 82 from the supplied sRGB 4096×4096 PNG (metadata stripped,
ImageMagick 7.1.2), about 4–113 KB each.

## Deployment

`.github/workflows/pages.yml` runs `npm ci` and `npm test` on pull requests to `main` and
pushes to `main`, with `contents: read` only. On a successful push to `main` it uploads the
tested `site/` directory with `actions/upload-pages-artifact@v5`; a separate `deploy` job
with `pages: write` and `id-token: write` deploys with `actions/deploy-pages@v5`. Failure
screenshots are kept as a 7-day artifact only on failure.

One-time setup: **Settings → Pages → Build and deployment → Source = GitHub Actions**.
After a push-to-main deployment, check <https://janmrow.github.io/ousgroup/>: paths under
`/ousgroup/`; `audio/01.m4a` served as `audio/mp4`; `Range: bytes=0-99` returns `206` with a
consistent `Content-Range`; playback requests only `.m4a` files and works without a quality
selector.

Remaining manual release checks: audible playback and AAC-LC decoding on iOS/iPadOS 18+,
Android 10+, macOS, Windows 10/11, mainstream Linux, and real Chrome/Safari/Edge/Firefox;
autoplay gesture behavior; network interruption/error/retry; keyboard/focus, screen reader,
200% zoom, safe areas, reduced motion and narrow/desktop layout; and GitHub Pages MIME,
range and cache behavior.

## OpenCode harness

Instructions live in `AGENTS.md`, product context in `PRODUCT.md`, and roles, model IDs,
permissions and hard policies only in `opencode.jsonc`. Validate with
`node .opencode/check.mjs` (effective roles, models/providers, representative developer
autonomy, prohibited operations and child boundaries; it does not run product tests or
live agents), then run `opencode`.

`developer` is the primary autonomous agent with shell, external-directory, file,
network, Git and GitHub CLI access by default. Hard policies still deny privilege
escalation, obvious destructive system or worktree operations, force-pushes, direct
pushes to `main`, remote branch deletion, PR merging and protected credential files.
`tester` may edit only `tests/`; `tester`, `reviewer` and `ux` do not inherit developer
shell access, and `reviewer` and `ux` are read-only. These rules are practical
guardrails, not an OS sandbox: task scope in `AGENTS.md` remains the main boundary.

A normal implementation request authorizes a task branch from `origin/main`, commits, a
non-force push to that branch and an open PR against `main` using native `git`/`gh`; it
stops without merging. Publication is skipped only when the task explicitly excludes
it. Do not rely on saved "always allow" approvals: they are local, project-scoped and
not part of the repository. If project roles look missing, check
`OPENCODE_DISABLE_PROJECT_CONFIG`: while set, project config is ignored; start a clean
shell without it and verify with `opencode debug agents --standalone` and
`node .opencode/check.mjs`.

## Sources and licences

- Ponytail 5.4.0 — DietrichGebert/ponytail, pinned at
  `c01848810e995f356b91dfcf5d1d24fa8c5dda67`: `ponytail` and `ponytail-review`, unmodified;
  shared MIT licence in `.opencode/skills/ponytail/LICENSE`.
- Impeccable 4.13.16 — pbakaus/impeccable, pinned at
  `e27f603ee6259fd7a7bc1429b9006a1bb3f16bca`: selected references only (`mode-persuade`,
  `operate`, `craft-floor`, plus `LICENSE` and `NOTICE.md`) behind the local
  `impeccable-ousgroup` profile; no engine, hooks, commands, server or detectors are
  installed. See `.opencode/skills/impeccable-ousgroup/NOTICE.md`. Updating a skill requires
  a deliberate replacement from a new pinned SHA after reviewing the diff and rerunning
  `node .opencode/check.mjs`.

The root MIT `LICENSE` covers the OusGroup code and tests only. The audio recordings and
artwork are not licensed by MIT; this repository grants no licence to the music or
artwork, whose rights remain with their respective holders. Artist and mix/master credits
are reproduced from the supplied release materials without asserting further rights.
