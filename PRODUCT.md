# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Audience and listener task

A listener arriving from a link on a phone or computer should recognise the release
and be able to start listening without an account.

## Known facts

- OusGroup is an independent music project; its first release is the 2026 album `19:22` by
  `Tech`.
- `19:22` is the album title, not a duration or elapsed-time display.
- Supplied release materials contain ten WAV masters, `front.png`, `back.png` and
  `Tracklista.txt`; the web release delivers each track once as AAC-LC 256 kb/s in an
  MPEG-4 audio container (`audio/NN.m4a`, `audio/mp4`, `mp4a.40.2`) derived directly from
  the original lossless WAV masters with a single uniform −3.7 dB gain reduction and
  verified decoded True Peak ≤ −1.0 dBTP, plus sRGB WebP derivatives of the front
  artwork. There are no MP3, Ogg Opus or FLAC delivery assets.
- Listeners get one canonical high-quality audio source per track and make no decision
  about quality or format. There is no quality selector, lossless playback mode, format
  prioritization, codec fallback, pending quality change, quality preference persistence
  or quality hint. The obsolete `ousgroup.quality` localStorage value is ignored.
- AAC-LC was chosen for high-quality music playback, broad modern browser compatibility,
  reasonable asset size and minimal implementation complexity. It is lossy and is never
  advertised as lossless.
- The tracklist is ordered 01–10: Parabola Lotu, 3Bit, Szpony, Tora! Tora!,
  Ale Szczerze..., Pozytywka, Mój Taniec, X-Razy, Środki Masowego Peklażu and
  Hypnotic-Tattoo (Bonus Track). Credits from the tracklist: Mix & Master by Michos
  for 01 and 03–09, Tech for 02, Hugiz for 10.
- The page is static HTML, CSS and JavaScript modules under `/ousgroup/` using one
  native audio element, relative paths, no external fonts, no runtime dependencies
  and no backend. Audio uses native browser decoding and static URLs; repeated
  playback may reuse browser HTTP cache but retention is not guaranteed, and no
  application-managed media cache or offline mode is provided.
- The transport, tracklist and artwork palette are grounded in the supplied covers:
  the square front is shown in its natural proportions, and the back's dark teal to
  burnt orange palette and tight numbered rhythm guide the HTML tracklist without
  duplicating the printed list.

## Open questions

- Publication terms and rights for the recordings and artwork are not documented in
  this repository; the MIT licence covers code only and grants no licence to music or
  artwork.
- Physical-device listening and browser coverage (iOS/iPadOS 18+, Android 10+, macOS,
  Windows 10/11, mainstream Linux, Chrome, Safari, Edge, Firefox) and real network
  interruption still need manual confirmation before treating the release as verified on
  hardware. AAC-LC playback may depend on available system codecs in some Linux browser
  configurations; no legacy codec fallback is provided. Automated CI tests run in
  Electron/Chromium only; the Cypress suite was also validated locally in Chrome 160 and
  Firefox 151, while Safari, Edge, mobile and physical devices remain unverified.
