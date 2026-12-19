# OusGroup — Tech, 19:22

Static web player for the album **19:22** by **Tech** (OusGroup). It presents the ten
tracks in album order, the supplied front artwork as responsive sRGB WebP derivatives,
and one native audio player. `19:22` is the album title, not a running time.

## Listen locally

Requires Node.js 24 and npm.

```sh
npm ci
npm start
```

Open <http://127.0.0.1:4173/ousgroup/>. `npm start` serves only `site/` beneath
`/ousgroup/`, with byte-range support for audio (`206`/`Content-Range`) and `404` for
missing or out-of-scope paths.

- Nothing is requested from `audio/` before the first Play or track-row gesture:
  the `<audio>` element has `preload="none"` and no initial `src`.
- On a phone the first viewport shows `Tech – 19:22`, the cover, Play and the start of
  the tracklist. The same single transport stays available while scrolling, with a
  safe-area inset and content padding so the last row and focus are not covered.
- Tapping another row starts that track from the beginning; tapping the current row
  toggles play/pause. Previous returns to 0 after 3 seconds (or on track 01), otherwise
  selects the previous track; next selects the next track and is disabled on track 10.
  Prev/next during pause keep the pause.
- A natural end advances once to the next track. After the bonus track, playback stops
  and the UI offers **Odtwórz album ponownie** from track 01.
- The time slider works by touch, mouse and keyboard, stays disabled until a finite
  duration is known, and only seeks within that duration. Track rows and times use
  tabular numerals; the title is typographically distinct from time counters.
- Errors show a named message and **Spróbuj ponownie** without guessing between file
  and network failure; any other row remains selectable. A blocked `play()` shows a
  resume path via the next gesture. Media Session metadata and supported actions are
  added when available and ignored safely when not. Returning to the tab calls
  `sync()` to reconcile state with the media element.
- Volume and mute appear only when the media element's volume is actually writable
  and only in the desktop layout; on iOS the controls stay hidden.

The album data (ASCII file names, numbers, titles, import-computed durations and
confirmed mix/master credits) lives in `site/album.js`. `site/player.js` owns playback
logic and receives the audio element as an argument; `site/app.js` binds the DOM.

## Layout

```text
site/                 complete static artifact (HTML, CSS, JS modules, audio/, artwork/)
tests/unit/           node:test logic tests with a controlled fake media element
tests/e2e/            Cypress tests against real MP3 files and a real browser
tests/run.mjs         runs both suites with automatic server start/readiness/shutdown
tools/serve.mjs       local static server for /ousgroup/ with HTTP Range
cypress.config.mjs    Cypress configuration (tests/e2e, Electron/Chromium)
.github/workflows/pages.yml
```

## Tests

```sh
npm test
```

`npm test` runs the unit suite (`node --test`) and Cypress E2E in Electron, using
`tests/run.mjs` to start `tools/serve.mjs` on an ephemeral port, wait for readiness,
run both suites, and always close the server. Unit tests drive promises and media
events, including a late rejection from track A after B starts and a rejection from
the current track B. E2E runs in Chromium with real MP3 playback: zero audio requests
before Play, keyboard and pointer use, seek, natural track transitions, the last-track
ending and restart, and an intercepted `404` with recovery. Failure screenshots are
kept in the git-ignored `cypress/screenshots/`; there are no arbitrary `cy.wait` calls.
`npm run test:unit` and `npm run test:e2e` are also available (`test:e2e` expects the
local server on port 4173).

### Manual smoke test

Perform this on a phone and a desktop browser before treating a release as verified:

1. Open `/ousgroup/`; confirm `Tech – 19:22`, cover, Play and the top of the tracklist
   fit the first phone viewport, with no horizontal scrolling or clipped long title.
2. Check the network panel: zero requests under `audio/` until the first gesture.
3. Start track 01 directly, pause, resume, switch rows, press prev before/after 3 s,
   press next on row 10 (disabled), and seek with touch, mouse and arrow/Home/End keys.
4. Let a track end naturally and confirm one transition; let track 10 end and confirm
   the album stops with **Odtwórz album ponownie** starting from 01.
5. Block `audio/*.mp3` (or stop the server after page load) and trigger playback:
   verify the error message, **Spróbuj ponownie**, and switching to another row.
6. Tab through the whole page: visible 3 px focus ring, row 10 and credits not hidden
   by the transport; check 200% zoom, reduced motion, and contrast.
7. On desktop test volume/mute; on iOS confirm volume controls are absent. If the
   browser exposes Media Session, check metadata (Tech, 19:22, current title, front
   artwork) and play/pause/prev/next actions; test resume after backgrounding.

## Media pipeline

Original WAV masters, `front.png`, `back.png` and `Tracklista.txt` stay outside Git;
only web derivatives in `site/` are committed.

### Audio

All ten source WAVs are 44.1 kHz, 16-bit, stereo PCM. Each was encoded separately to
`site/audio/01.mp3` … `10.mp3` with FFmpeg 8.0.1 / libmp3lame 3.101 (LAME3.101),
320 kb/s CBR, preserving channel layout, sample rate, dynamics, ends and relative
loudness. No gain change, normalisation, crossfade, trimming, chapters or embedded
cover art was applied. `-fflags +bitexact` suppresses FFmpeg's automatic encoder tag,
so only the four verified tags artist, album, track and title are written:

```sh
ffmpeg -v error -xerror -nostdin -n -i "$input" \
  -map 0:a:0 -map_metadata -1 -map_chapters -1 \
  -c:a libmp3lame -b:a 320k -write_xing 1 -fflags +bitexact \
  -metadata artist=Tech -metadata album=19:22 \
  -metadata track="$number/10" -metadata title="$title" "$output"
```

Every MP3 was fully decoded with FFmpeg and checked with ffprobe: each is stereo,
44.1 kHz, 320 kb/s CBR (packets 1044/1045 bytes), with durations matching the WAV
sources within 0.001 s and total duration 36:56.72. MP3 is lossy; browsers decode
LAME/Xing delay and padding individually, so sample-accurate gapless playback is not
promised. No >50 ms silence at -60 dB was detected at track edges, so boundaries are
not padded by us; any boundary gap is browser-dependent.

### Artwork

The supplied front is a square 4096×4096 sRGB PNG; the back is a 6853×4096 wide
artwork. Derivatives were made with ImageMagick 7.1.2 (auto-orient, opaque alpha
removed, sRGB, metadata stripped) and saved as WebP quality 82:

```sh
magick front.png -auto-orient -alpha off -colorspace sRGB -strip \
  -resize 960x960 -quality 82 -define webp:method=6 site/artwork/front-960.webp
```

The same command produced `front-640.webp` (46.5 KB), `front-320.webp` (16.6 KB) and
`front-128.webp` (4.3 KB); `front-960.webp` is 112.6 KB. The cover uses a `srcset`
(320/640/960) and the transport/Media Session artwork uses 128/640. `back.png` is not
embedded as an image: its dark teal → burnt orange palette, black lower mass and tight
numbered tracklist rhythm guide the page, avoiding a second printed tracklist on top
of the HTML one. Original PNGs, WAVs, ZIP and source tracklist are not committed.

## Sizes, limits and deployment

`site/` contains only page code, WebP derivatives and ten MP3s: 88,920,149 bytes
(88.9 MB decimal / 84.8 MiB). The largest file is `audio/02.mp3` (12,473,031 bytes).
The ten MP3s total 88,695,003 bytes (88.7 MB decimal / 84.6 MiB).
Excluding music, initial transfer is about 66 KB on a 1× phone (code + 320w cover +
128px thumbnail) up to about 162 KB on a 2× desktop (code + 960w + 128px); one full
album playback transfers about 88.7 MB of MP3s plus the artwork/code.

Limitations: single static album, no loop/shuffle/queue management, no backend,
analytics, service worker or runtime dependencies; playback after natural track end
and background behaviour remain subject to browser autoplay/audio policies. Automated
checks run in headless Chromium/Electron; sound output, physical iOS/Android safe
areas, screen-reader speech and real network interruption still need the manual device
smoke test above.

`.github/workflows/pages.yml` runs `npm ci` and `npm test` on pull requests to `main`
and pushes to `main`, with default `contents: read` only. Older PR runs for the same PR
are cancelled; main runs are serialized. Only after a successful push-to-main test does
the workflow archive the tested `site/` directory with `actions/upload-pages-artifact@v5`;
a separate `deploy` job with `pages: write` and `id-token: write` (only there) deploys
it with `actions/deploy-pages@v5` to the `github-pages` environment. Cypress failure
screenshots are uploaded as a 7-day artifact only on failure. No secrets, agent calls
or `pull_request_target` are used: this repository is public, so pushing to `main`
publishes the files.

One-time owner setup: in **Settings → Pages → Build and deployment**, set **Source** to
**GitHub Actions**. After an actual push-to-main deployment, check
`https://<owner>.github.io/ousgroup/`, asset paths under `/ousgroup/`, MP3
`Content-Type: audio/mpeg`, and a `Range: bytes=0-99` response returning `206` with
`Content-Range`. Local test readiness, remote CI and Pages deployment are separate
states.

## OpenCode harness

This repository keeps its OpenCode harness rules in `AGENTS.md`, product context in
`PRODUCT.md`, and roles, model IDs and permissions in `opencode.jsonc`. OpenCode V2
(verified with 2.6.4) uses the OpenCode Go provider by default; Node.js 24 is needed for
the local harness check:

```sh
node .opencode/check.mjs
opencode
```

The local check validates effective role permissions, hard policies, provider
restriction, model catalog and pinned skill paths; it does not execute tests or agents.
`developer` is the sole coordinator/Git writer; `tester` edits only `tests/` and derives
risk-based tests; `ux` is read-only and assesses renders; `reviewer` is read-only in a
fresh session and reviews a committed SHA against its BASE. External directories,
publishing, destructive Git operations, protected secret files and privilege escalation
remain approval-gated or denied. These rules are guardrails, not an OS sandbox.

## Sources and licences

- Ponytail 5.4.0 — DietrichGebert/ponytail
  `c01848810e995f356b91dfcf5d1d24fa8c5dda67`: `ponytail` and `ponytail-review`
  skills, used unmodified; the shared MIT licence in
  `.opencode/skills/ponytail/LICENSE` covers both skills.
- Impeccable 4.13.16 — pbakaus/impeccable
  `e27f603ee6259fd7a7bc1429b9006a1bb3f16bca`: selected references only
  (`mode-persuade`, `operate`, `craft-floor`, plus `LICENSE` and `NOTICE.md`)
  behind the local `impeccable-ousgroup` profile; no engine, hooks, commands,
  server, or detectors are installed.
- Updating a skill means a deliberate replacement from a new pinned SHA after
  reviewing the diff and re-running `node .opencode/check.mjs`.

The root MIT `LICENSE` covers the OusGroup code and tests. The audio recordings and
artwork are not licensed by MIT, and this repository grants no licence to the music or
artwork; their rights remain with their respective holders. Artist and mix/master
credits are reproduced from the supplied release materials without asserting further
rights. External skills retain their own licences.
