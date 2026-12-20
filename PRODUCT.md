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
  `Tracklista.txt`; the web release keeps MP3 320 kb/s CBR derivatives of the WAVs as
  compatibility fallback and adds Opus 160 kb/s VBR (`.ogg`) and native FLAC
  derivatives, plus sRGB WebP derivatives of the front artwork.
- Listeners choose between `Wysoka` (Opus primary, default) and `Bezstratna` (FLAC
  primary), each falling back to MP3 when the browser lacks the primary format or a
  startup load/decode fails once. The preference persists in one namespaced
  localStorage key and applies on the next source load without interrupting the
  loaded recording; MP3 or Opus playback is never labelled bezstratna.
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
- Physical-device listening and browser coverage (iOS Safari, Android Chrome, desktop,
  Firefox, older Safari without Ogg Opus) and real network interruption still need
  manual confirmation before treating the release as verified on hardware.
