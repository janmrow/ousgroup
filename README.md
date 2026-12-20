# OusGroup — Tech, 19:22

Static web player for the album **19:22** by **Tech** (OusGroup). It presents the ten
tracks in album order, the supplied front artwork as responsive sRGB WebP derivatives,
and one native audio player. Listeners choose **Wysoka** (Opus 160 kb/s VBR, MP3
fallback) or **Bezstratna** (native FLAC, MP3 fallback). `19:22` is the album title,
not a running time.

## Listen locally

Requires Node.js 24 and npm.

```sh
npm ci
npm start
```

Open <http://127.0.0.1:4173/ousgroup/>. `npm start` serves only `site/` beneath
`/ousgroup/`, with byte-range support for audio (`206`/`Content-Range`) and `404` for
missing or out-of-scope paths. Media types are `audio/mpeg` for `.mp3`, `audio/ogg` for
`.ogg` (Ogg Opus) and `audio/flac` for `.flac`.

- Nothing is requested from `audio/` before the first Play or track-row gesture:
  the `<audio>` element has `preload="none"` and no initial `src`. Changing the
  quality preference before first playback also makes no audio request.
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

The album data (ASCII source paths, numbers, titles, import-computed durations and
confirmed mix/master credits) lives in `site/album.js`; one sources map per track keeps
the Opus, FLAC and MP3 URLs together. `site/player.js` owns playback logic and receives
the audio element as an argument; `site/app.js` binds the DOM.

### Quality, compatibility and caching

- The tracklist header contains one native `<select>` labelled **Jakość dźwięku** with
  exactly **Wysoka** (default) and **Bezstratna**. The short hint below it describes the
  selection, shows **Zmiana od następnego utworu** while a loaded track predates a
  preference change, and shows **Tryb zgodności · MP3** when the loaded source is the
  MP3 fallback. MP3 or Opus playback is never described as lossless. The selector stays
  enabled and keeps its position and keyboard focus in every state.
- The preference is persisted in one namespaced localStorage key,
  `ousgroup.quality`. Missing, invalid or inaccessible storage (for example a throwing
  `getItem`/`setItem`) falls back to Wysoka without preventing playback.
- Changing quality never interrupts, restarts, seeks or replaces the loaded recording;
  the new preference applies on the next source load (first playback, next/previous,
  natural transition, replay or retry). Pause/resume keeps the loaded source and
  position. A fallback never overwrites the preferred quality.
- Source selection uses native `audio.canPlayType` checks, not browser or user-agent
  names: Wysoka prefers `audio/ogg; codecs="opus"` and otherwise uses MP3; Bezstratna
  prefers `audio/flac` and otherwise uses MP3. `maybe`/`probably` are treated as
  advisory. A genuine startup decode/load failure falls back at most once to MP3 for
  that source load; autoplay restrictions, intentional cancellation (`AbortError`),
  ordinary buffering, network errors and mid-playback failures do not trigger a
  fallback or silently restart the track. A failing MP3 fallback exposes the existing
  error/retry path.
- All media use ordinary static URLs, one per encoded format, with stable paths, no
  prefetching, no cache-busting query strings and no application-managed cache (no
  service worker, Cache Storage, IndexedDB media, Blob loading or offline download).
  Repeated playback may reuse browser HTTP-cached responses, including partial
  responses, under the browser's own caching rules, but retention of complete
  recordings across sessions is not guaranteed. GitHub Pages controls production HTTP
  headers; the local server's existing `Cache-Control: no-cache` is development-only
  and does not claim to reproduce production caching.
- Ogg Opus support is broad in current browsers, but older Safari environments lack
  it (Safari 18.4 introduced Ogg Opus on corresponding Apple operating system versions);
  native FLAC support also varies by browser/version. Capability detection is advisory
  and the MP3 fallback covers unsupported or failed startup decoding. Local automated
  checks run in Electron/Chromium; Safari, Firefox, Android and physical iOS devices
  have not been tested here.

## Layout

```text
site/                 complete static artifact (HTML, CSS, JS modules, audio/, artwork/)
tests/unit/           node:test logic tests with a controlled fake media element
tests/e2e/            Cypress tests against real Opus/FLAC/MP3 files in a real browser
tests/run.mjs         runs both suites with automatic server start/readiness/shutdown
tools/serve.mjs       local static server for /ousgroup/ with HTTP Range
tools/encode-audio.mjs  manual, dependency-free Opus/FLAC encoder + verifier for WAV masters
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
events, including a late rejection from track A after B starts, a rejection from the
current track B, codec selection, pending quality changes, bounded MP3 fallback,
non-codec failures, selected-vs-actual state, and local-server MIME/Range responses.
E2E runs in Chromium with real Opus and FLAC playback and seeking plus MP3 fallback:
zero audio requests before Play (also after changing quality), keyboard and pointer
use, seek, natural track transitions, the last-track ending and restart,
persisted/invalid/throwing storage, quality changes without interrupting playback,
FLAC-to-MP3 fallback honesty, an intercepted `404` with retry/recovery, and an
intercepted total failure. Failure
screenshots are kept in the git-ignored `cypress/screenshots/`; there are no arbitrary
`cy.wait` calls. `npm run test:unit` and `npm run test:e2e` are also available
(`test:e2e` expects the local server on port 4173).

### Manual smoke test

Perform this on a phone and a desktop browser before treating a release as verified:

1. Open `/ousgroup/`; confirm `Tech – 19:22`, cover, Play and the top of the tracklist
   with **Jakość dźwięku** fit the first phone viewport, with no horizontal scrolling or
   clipped long title/select value. The default is **Wysoka**.
2. Check the network panel: zero requests under `audio/` until the first gesture. Change
   the selector to **Bezstratna** and back; confirm still zero requests.
3. Start track 01: Wysoka should request `audio/01.ogg` (or `.mp3` where Opus is
   unsupported); pause, resume, switch rows, press prev before/after 3 s, press next on
   row 10 (disabled), and seek with touch, mouse and arrow/Home/End keys. With
   Bezstratna confirm `audio/01.flac` plays and seeks (or falls back to `.mp3`).
4. While playing, change quality: confirm the current source, position and playback
   continue, the hint reads **Zmiana od następnego utworu**, pause/resume keeps that
   source, and the next track loads the new quality. Reload and confirm the preference
   persists; deny/corrupt localStorage and confirm default Wysoka still plays.
5. Let a track end naturally and confirm one transition; let track 10 end and confirm
   the album stops with **Odtwórz album ponownie** starting from 01.
6. Block `audio/*.flac` (or `audio/*.ogg`) and start a track in that mode: confirm one
   MP3 fallback plays with **Tryb zgodności · MP3**, the selected quality is unchanged,
   and MP3 is not labelled lossless. Block all formats and trigger playback: verify the
   error message, **Spróbuj ponownie**, and switching to another row.
7. Tab through the whole page: visible 3 px focus ring, select keyboard operation,
   row 10 and credits not hidden by the transport; check 200% zoom, reduced motion,
   contrast and that `19:22` never reads as a time counter.
8. On desktop test volume/mute; on iOS confirm volume controls are absent. If the
   browser exposes Media Session, check metadata (Tech, 19:22, current title, front
   artwork) and play/pause/prev/next actions; test resume after backgrounding.

## Media pipeline

Original WAV masters, `front.png`, `back.png` and `Tracklista.txt` stay outside Git;
only web derivatives in `site/` are committed. No normal development command, test or
GitHub Actions workflow accesses the WAV masters.

### Audio

The ten supplied WAV masters were verified with `ffprobe` and SHA-256 against the
supplied manifest: all are stereo PCM, 16-bit, 44.1 kHz, with durations matching the
album metadata exactly (total 36:56.72 / 2216.720 s). All derivatives were encoded
directly from those WAVs, never from a lossy derivative; no gain change, loudness
normalisation, EQ, limiting, trimming, extra silence, crossfade, unnecessary
resampling, chapters or embedded cover art was applied. Opus uses libopus's standard
48 kHz decoded output; the FLAC files preserve the source 44.1 kHz / 16-bit / stereo
PCM sample-for-sample.

The existing ten MP3 files were left byte-for-byte unchanged (320 kb/s CBR,
44.1 kHz stereo, 88,695,003 bytes total) and remain the compatibility fallback. Each
was originally encoded separately with FFmpeg 8.0.1 / libmp3lame 3.101, preserving
channel layout, sample rate, dynamics, ends and relative loudness; `-fflags +bitexact`
suppresses FFmpeg's automatic encoder tag, so only artist, album, track and title are
written. Their metadata and durations were re-verified; no >50 ms silence at -60 dB
was detected at track edges. MP3 is lossy; browsers decode LAME/Xing delay and padding
individually, so sample-accurate gapless playback is not promised.

The new Opus and FLAC derivatives were generated with the repository's small manual
helper (Node.js 24 + FFmpeg 8.0.1 with `libopus` and native `flac`, no runtime
dependencies):

```sh
node tools/encode-audio.mjs /path/to/extracted/19-22
```

It maps each two-digit WAV prefix to the album track, verifies the source format and
duration, encodes each track and verifies the output. The equivalent core FFmpeg
commands are:

```sh
ffmpeg -v error -xerror -nostdin -n -i "$input" \
  -map 0:a:0 -map_metadata -1 -map_chapters -1 \
  -c:a libopus -application audio -b:a 160k -vbr on -compression_level 10 \
  -fflags +bitexact -metadata artist=Tech -metadata album=19:22 \
  -metadata track="$number/10" -metadata title="$title" \
  -f ogg "site/audio/${stem}.ogg"

ffmpeg -v error -xerror -nostdin -n -i "$input" \
  -map 0:a:0 -map_metadata -1 -map_chapters -1 \
  -c:a flac -compression_level 8 -fflags +bitexact \
  -metadata artist=Tech -metadata album=19:22 \
  -metadata track="$number/10" -metadata title="$title" \
  "site/audio/${stem}.flac"
```

The helper fully decodes every new file with `ffmpeg -v error -xerror`, checks codec,
container, channels, sample rate, bit depth (FLAC), metadata tags and duration
(accounting for Opus's 312-sample / 6.5 ms pre-skip), and compares the SHA-256 hash of
decoded `pcm_s16le` bytes between each WAV source and its FLAC output. All ten FLAC
pairs matched; per-track sizes and hashes are printed by the script. Opus files are Ogg
Opus (`.ogg`) at a 160 kb/s VBR target in `audio` application mode with encoder
complexity 10; FLAC files are native `.flac` at compression level 8. Opus reached
155.4 kb/s average over the verified source duration (about 1.17 MB per minute of
listening). No perceptual-transparency or listening-test claim is made here.

| Track | Opus `.ogg` bytes | FLAC `.flac` bytes |
|---|---:|---:|
| 01 Parabola Lotu | 2,226,133 | 11,929,176 |
| 02 3Bit | 5,596,516 | 27,990,521 |
| 03 Szpony | 4,297,584 | 23,520,176 |
| 04 Tora! Tora! | 5,894,388 | 27,924,605 |
| 05 Ale Szczerze... | 3,446,333 | 16,462,211 |
| 06 Pozytywka | 3,360,241 | 12,617,682 |
| 07 Mój Taniec | 5,088,374 | 26,845,223 |
| 08 X-Razy | 4,685,249 | 27,281,867 |
| 09 Środki Masowego Peklażu | 4,156,423 | 24,944,220 |
| 10 Hypnotic-Tattoo (Bonus Track) | 4,304,767 | 25,193,820 |
| **Total** | **43,056,008** | **224,709,501** |

The largest individual asset is `site/audio/02.flac` (27,990,521 bytes / 26.7 MiB);
the largest Opus file is `04.ogg` (5,894,388 bytes). All are well below GitHub's
100 MiB file limit.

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

`site/` is 356,691,530 bytes (356.7 MB decimal / 340.2 MiB): 88,695,003 bytes MP3,
43,056,008 bytes Opus, 224,709,501 bytes FLAC, and 231,018 bytes for page code and
artwork. Excluding music, initial transfer is about 72 KB on a 1× phone (code + 320w
cover + 128px thumbnail) up to about 168 KB on a 2× desktop (code + 960w + 128px); one
full album playback transfers about 43.1 MB of Opus in Wysoka (or 224.7 MB of FLAC in
Bezstratna, or 88.7 MB if MP3 fallback is used) plus artwork/code. This stays under the
GitHub Pages 1 GB published-site limit and the 100 MiB per-file limit, subject to the
separate 100 GB monthly Pages bandwidth soft limit.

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
`https://<owner>.github.io/ousgroup/`, asset paths under `/ousgroup/`, the media types
`audio/ogg` for `audio/01.ogg`, `audio/flac` for `audio/01.flac`, `audio/mpeg` for
`audio/01.mp3`, and a `Range: bytes=0-99` response returning `206` with `Content-Range`
for the new formats as well as MP3. Then play a track in both Wysoka and Bezstratna and
check the browser network panel for the expected primary format and any fallback.
Local test readiness, remote CI and Pages deployment are separate states.

Limitations: single static album, no loop/shuffle/queue management, no backend,
analytics, service worker, offline download or runtime dependencies. Quality switching
applies at the next source load rather than mid-track; MP3 fallback is the only
compatibility path. Playback after natural track end and background behaviour remain
subject to browser autoplay/audio policies. Automated checks run in headless
Chromium/Electron; sound output, physical Safari/Firefox/Android/iOS behaviour, safe
areas, screen-reader speech and real device network interruption still need the manual
smoke test above.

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
