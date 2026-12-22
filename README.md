# OusGroup — Tech, 19:22

Static web player for **19:22** by **Tech** (OusGroup): <https://janmrow.github.io/ousgroup/>.
`19:22` is the album title, not a running time.

Plain HTML, CSS and JavaScript modules under `/ousgroup/`: one native `<audio>` element,
relative asset paths, no runtime dependencies and no backend. Audio is lazy: nothing under
`audio/` is requested until the first Play or track gesture.

## Audio quality

The labelled native **Jakość dźwięku** radio toggle offers exactly two Polish options:

| Option | Primary source | Compatibility fallback |
|---|---|---|
| **Wysoka** (default) | Opus 160 kb/s VBR, `audio/NN.ogg` | MP3 320 kb/s CBR |
| **Bezstratna** | Native FLAC, `audio/NN.flac` | MP3 320 kb/s CBR |

Existing MP3 files (`audio/NN.mp3`, 320 kb/s CBR) are byte-for-byte unchanged and used only
when the browser lacks the primary format or a startup load/decode fails once; MP3 is not
a third selectable quality. Measured sizes: Opus 43,056,008 bytes total (10 files,
155.4 kb/s average, ~1.2 MB/min); FLAC 224,709,501 bytes total (10 files, ~6 MB/min;
largest `site/audio/02.flac` 27,990,521 bytes); MP3 88,695,003 bytes total. The whole
`site/` artifact is 356,697,697 bytes (~356.7 MB decimal / 340.2 MiB), within GitHub Pages
limits (1 GB site, 100 MiB per file).

- The preference persists in one namespaced `localStorage` key, `ousgroup.quality`.
  Missing, invalid or inaccessible storage falls back to Wysoka without blocking playback.
- Changing quality never interrupts, restarts, seeks or replaces the loaded recording; it
  applies on the next source load, and fallback never overwrites the preferred quality. The
  Polish hint normally shows the preferred format with a compact data estimate, names the
  actual loaded format while a quality change is pending, and shows `Tryb zgodności · MP3`
  on fallback; MP3 and Opus are never labelled lossless.
- Source choice uses `audio.canPlayType` (no browser sniffing). A genuine startup
  load/decode failure falls back at most once to MP3 for the same track. Autoplay
  restrictions, voluntary cancellation (`AbortError`), ordinary buffering, network errors
  and mid-playback failures do not trigger fallback or a silent restart. A failed MP3
  fallback uses the existing error message and retry path.
- Audio uses stable static URLs, native decoding and browser HTTP caching. Repeated
  playback may reuse cached responses, but retention and offline playback are not
  guaranteed; there is no application cache, service worker or backend. GitHub Pages
  controls production headers; the local server's `Cache-Control: no-cache` is dev-only.
- Opus support is broad but older Safari lacks Ogg Opus (Safari 18.4 added it on matching
  OS versions), and native FLAC support varies by browser/version. Capability detection is
  advisory; MP3 fallback covers unsupported or failed startup decoding. Automated checks
  run in Electron/Chromium only (Node.js 24.20.0, Cypress 15.21.2 / Electron 138 headless);
  Safari, Firefox, Android, physical devices, real network interruption and audible
  playback have not been tested here.

## Local development

Requires Node.js 24 and npm. Run `npm ci`, then `npm start`, and open
<http://127.0.0.1:4173/ousgroup/>. The local server serves only `site/` beneath
`/ousgroup/`, supports HTTP byte ranges (`206`/`Content-Range`) and returns `404` for
missing or out-of-scope paths. Media types: `audio/mpeg` (`.mp3`), `audio/ogg` (`.ogg`,
Ogg Opus) and `audio/flac` (`.flac`).

### Architecture

- `site/album.js` — centralized album metadata, ASCII source paths, titles, durations,
  credits and one `sources` map (`opus`, `flac`, `mp3`) per track.
- `site/player.js` — playback/quality/fallback logic; accepts the audio element and does
  not touch the DOM. `site/app.js` binds DOM controls, the Polish quality hint/live region,
  error UI, volume and Media Session hooks.
- `site/index.html`, `site/styles.css`, `site/favicon.svg`, `site/artwork/` — static page, local
  SVG favicon and sRGB WebP front-cover derivatives (`back.png` is not embedded; its palette
  and rhythm guide the layout). `site/audio/` holds all 30 derivatives (10 each MP3, Opus,
  FLAC). `tools/serve.mjs` is the local static server; `tools/encode-audio.mjs` is the manual
  media helper.

## Tests

`npm test` runs the unit suite (`node --test`) and Cypress E2E in Electron; `tests/run.mjs`
starts `tools/serve.mjs` on an ephemeral port and shuts it down afterwards.
`npm run test:unit` and `npm run test:e2e` also exist (`test:e2e` expects `npm start` on
port 4173).

- Unit tests use a controlled fake media element to check promise/event order: source
  selection, quality-change notifications, pending switches, bounded MP3 fallback, stale
  errors/rejections, `sync()` error reconciliation, local-server MIME/Range responses and
  presence of all 30 non-empty media assets.
- E2E tests play real audio in Chromium: Opus/FLAC progress and seeking, FLAC-to-MP3
  fallback, keyboard/pointer controls, transitions, quality persistence, storage errors,
  failure and retry. No audio request occurs before playback intent.
- `node .opencode/check.mjs` validates the OpenCode harness configuration only.

Local test readiness, remote CI and GitHub Pages deployment are separate states. Before a
hardware-verified release, do a short manual pass on phone and desktop: listening, autoplay
gesture, keyboard/focus, narrow width, 200% zoom, safe areas, reduced motion, screen reader
and network interruption.

## Media preparation and verification

Original WAV masters, `front.png`, `back.png` and `Tracklista.txt` stay outside Git; only
web derivatives in `site/` are committed, and normal development/tests/CI never access the
masters. The ten supplied WAV masters were verified as stereo 16-bit PCM at 44.1 kHz with
durations matching `site/album.js` (total 36:56.72 / 2216.720 s) and SHA-256 compared to the
supplied manifest. Opus and FLAC were encoded directly from those WAVs (never from a lossy
derivative) with Node.js 24 and FFmpeg 8.0.1 (`libopus` and native `flac`). The helper
verifies source format/duration, refuses to overwrite existing outputs, fully decodes
every new file, checks codec/container/channels/sample rate/bit depth/tags/duration
(including Opus's 312-sample / 6.5 ms pre-skip), and compares decoded `pcm_s16le` SHA-256
hashes between each WAV source and its FLAC output. All ten FLAC pairs matched; Opus
averages 155.4 kb/s at its 160 kb/s VBR target.

Use a separate output directory so the committed derivatives stay untouched and the
no-overwrite safeguard remains active:

```sh
node tools/encode-audio.mjs /path/to/extracted/19-22 /tmp/19-22-derived
```

Inspect the verified output, then deliberately replace the committed Opus/FLAC files only
if regeneration is intended; existing MP3 files are not produced by the helper. Front
artwork derivatives are WebP quality 82 from the supplied sRGB 4096×4096 PNG (metadata
stripped, ImageMagick 7.1.2), about 4–113 KB each.

## Deployment

`.github/workflows/pages.yml` runs `npm ci` and `npm test` on pull requests to `main` and
pushes to `main`, with `contents: read` only. On a successful push to `main` it uploads the
tested `site/` directory with `actions/upload-pages-artifact@v5`; a separate `deploy` job
with `pages: write` and `id-token: write` deploys with `actions/deploy-pages@v5`. Failure
screenshots are kept as a 7-day artifact only on failure.

One-time setup: **Settings → Pages → Build and deployment → Source = GitHub Actions**.
After a push-to-main deployment, check <https://janmrow.github.io/ousgroup/>: paths under
`/ousgroup/`; `audio/01.ogg` as `audio/ogg`, `audio/01.flac` as `audio/flac`,
`audio/01.mp3` as `audio/mpeg`; `Range: bytes=0-99` returns `206` with a consistent
`Content-Range`; both **Wysoka** and **Bezstratna** play the expected primary format or a
documented MP3 fallback in the network panel.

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
