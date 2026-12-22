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
- 256 kb/s target (`-b:a 256k`); measured average stream bitrate must stay in the
  accepted 240-280 kb/s band.
- One audio stream only, stereo (2 channels).
- Source sample rate preserved without resampling; supported rates are 44100 Hz
  and 48000 Hz.
- Fast start layout: top-level `moov` before `mdat`.
- Complete decode must succeed; duration must agree with the lossless source
  within 0.001 s; metadata tags `artist`, `album`, `track` (`N/total`) and `title`
  (with ` (Bonus Track)` when flagged) must match `album.json`.
- Decoded True Peak at or below **-1.0 dBTP**, measured on the decoded AAC stream
  with FFmpeg `ebur128=peak=true` (`lavfi.r128.true_peak`).
- Physical file size sanity-checked against duration and the bitrate band.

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
  bitrate/duration/tags, full decode, fast-start layout, file size and decoded
  True Peak using the shared policy.
- `npm run verify:catalog` is FFmpeg-free and checks metadata, file structure,
  basic MP4 (`ftyp`/M4A, `moov` before `mdat`, `mp4a` entry) and WebP integrity,
  durations/sizes and publication limits. It cannot prove decodability or True
  Peak; full audio verification remains part of import and release checks.
- Failed verification exits non-zero with actionable diagnostics and never
  publishes a partial album.
