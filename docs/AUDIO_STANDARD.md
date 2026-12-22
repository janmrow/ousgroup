# OusGroup audio standard

**Standard version: 1.** `tools/audio-policy.mjs` is the single implementation of
these constants and checks; the encoder, verifier, importer and catalog validator
import it rather than keeping their own thresholds. Changes to this standard are
separate engineering decisions, not part of a routine album release.

## Distribution format

Every published track is exactly one file at `albums/<album-id>/audio/NN.m4a`
(where `NN` is the two-digit track number):

- AAC-LC profile (`profile=LC`, FFmpeg `-profile:a aac_low`), codec tag `mp4a`.
- M4A/MP4 container with major brand `M4A`.
- 256 kb/s encoding target (`-b:a 256k`). The target is the required encoder
  configuration; measured average output bitrate is content-dependent, recorded
  in the release report and not held to a mandatory lower band. Low-complexity,
  quiet or silent material can legitimately measure well below 240 kb/s with the
  same target (for example, a pure tone around 220 kb/s or digital silence around
  2 kb/s). Measured output must be finite, positive and at or below the
  **280 kb/s upper safeguard**; measured values below 240 kb/s produce a
  diagnostic warning, never a rejection. Files are never padded or gain-inflated
  to meet a size or bitrate target.
- One audio stream only, stereo (2 channels).
- Source sample rate preserved without resampling; supported rates are 44100 Hz
  and 48000 Hz.
- Fast start layout: top-level `moov` before `mdat`.
- Complete decode must succeed; duration must agree with the lossless source
  within 0.001 s; metadata tags `artist`, `album`, `track` (`N/total`) and `title`
  (with ` (Bonus Track)` when flagged) must match `album.json`.
- Decoded True Peak at or below **-1.0 dBTP**, measured over the full decoded AAC
  stream with FFmpeg `ebur128=peak=true` (per-frame metadata plus the summary
  true-peak measurement). A finite peak is recorded in dBTP. Successfully
  measured digital silence has no finite logarithmic peak value and is recorded
  as the explicit JSON-safe value `truePeakDb: null` (meaning -inf dBTP);
  missing, malformed, contradictory or failed True Peak measurements fail
  validation rather than becoming zero. Extremely quiet material with a finite
  measurement is recorded as a finite number.
- Physical file size sanity-checked against duration and the 280 kb/s upper
  safeguard, with no mandatory lower bitrate-derived size floor because valid
  low-complexity output can be very small; MP4 structure and complete decoding
  remain required.

There is no quality selector, alternative delivery codec/container, lossless
playback mode or codec fallback. AAC is lossy and is never described as lossless.

## Lossless sources

Masters stay outside the published site and are never modified. Accepted masters
are WAV with 16/24/32-bit PCM (`pcm_s16le`, `pcm_s24le`, `pcm_s32le`) or FLAC, with
exactly one audio stream, stereo channels and a supported sample rate. The actual
probe codec and container are checked against the file extension; a lossy file
renamed `.wav`, a mono/5.1 master or an unsupported rate is rejected with an
actionable error. Unsupported channel layouts are never silently downmixed and
unsupported rates are never silently resampled.

## Processing policy

Preserve the artistic character of each release. Do not apply dynamic
compression, limiting, equalization, individual track normalization, noise
reduction, artificial enhancement, unnecessary resampling or lossy-to-lossy
transcoding. Never use a lossy delivery file as an encoding source.

If decoded True Peak exceeds -1.0 dBTP, the only permitted correction is one
uniform gain reduction applied identically to every track in that album, followed
by re-encoding from the lossless sources. Do not reuse an earlier album's gain as
a default. Relative track loudness, dynamics and stereo image are preserved.
Measured digital silence (`null` true peak) is treated as below the ceiling and
never triggers artificial gain or signal injection; an all-silent album receives
0 dB gain.

### Uniform gain procedure (bounded)

1. Measure decoded True Peak of every lossless source (read-only analysis).
2. Derive the practical lower bound on a 0.1 dB grid: the smallest reduction
   (starting at 0 dB) that brings the highest source peak to -1.0 dBTP or below.
   This is the starting candidate, never a fixed album default.
3. Test candidates from that lower bound downward in 0.1 dB steps to a hard cap
   of **12.0 dB** total reduction. For each candidate, encode from lossless
   sources into staging (encoding may stop early once a track fails) and fully
   decode/measure each encoded AAC output. The first candidate where all tracks
   pass is selected; failed candidates are removed. The search terminates once
   the cap is reached with a diagnostic error; it never loops indefinitely or
   relaxes the ceiling.
4. Record the applied gain, search attempts and decoded measurements in the
   release report. Source masters whose own peaks exceed the ceiling are reported
   as a warning: reducing gain does not repair clipping already baked into a
   master and is not claimed to do so.

The migrated Tech – 19:22 assets retain their PR #7 uniform **-3.7 dB** reduction
and were not re-encoded. Future albums determine their own gain; an album whose
decoded AAC already passes receives 0 dB gain.

## Verification

FFmpeg and ffprobe are required only for album preparation and full audio
verification; `npm test` and the runtime site never invoke them.

- `npm run verify:audio` verifies every catalog album (or a given album ID / album
  directory): probe codec/profile/tag/container/stream count/sample rate/channels/
  measured bitrate/duration/tags, full decode, fast-start layout, file size and
  decoded True Peak using the shared policy. Low measured bitrate warnings are
  reported without failing; invalid measurements fail closed.
- `npm run verify:catalog` is FFmpeg-free and checks metadata, file structure,
  basic MP4 (`ftyp`/M4A, `moov` before `mdat`, `mp4a` entry) and WebP integrity,
  durations/sizes, report schema and publication limits. It cannot prove
  decodability or True Peak; full audio verification remains part of import and
  release checks.
- Failed verification exits non-zero with actionable diagnostics and never
  publishes a partial album.

### Report compatibility (standard version 1)

New reports record `encoding.maxMeasuredBitrateBps` (280000),
`encoding.lowBitrateWarningThresholdBps` (240000) and `targetBitrateBps`
(256000); per-track `output.bitrateBps` is the content-dependent measured average
and `truePeakDb` is a finite dBTP number or explicit `null` for measured digital
silence. Existing historical reports using the earlier
`encoding.bitrateRangeBps: [240000, 280000]` field and finite measurements remain
valid without rewriting their evidence; the legacy lower bound is now only the
diagnostic warning threshold.
