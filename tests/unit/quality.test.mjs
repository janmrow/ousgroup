// Quality source selection / pending / bounded fallback, at the lowest layer.
//
// createPlayer quality contract (matches site/player.js + album.js):
// - preference is supplied at construction as `quality` ('wysoka' |
//   'bezstratna', missing/null must mean 'wysoka'), switched mid-session
//   via `player.setQuality(q)`, and
// - tracks carry `sources: { opus, flac, mp3 }` URLs, as in album.js.
// FakeAudio default supports only MP3, so the pre-existing player.test.mjs
// MP3 assertions remain valid without modification.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPlayer } from '../../site/player.js';
import { FakeAudio } from './fake-audio.mjs';

const url = (n, ext) => `/ousgroup/audio/${String(n).padStart(2, '0')}.${ext}`;

function makeQualityTracks(count = 3) {
  return Array.from({ length: count }, (_, index) => {
    const mp3 = url(index + 1, 'mp3');
    const ogg = url(index + 1, 'ogg');
    const flac = url(index + 1, 'flac');
    return {
      sources: { opus: ogg, flac, mp3 },
    };
  });
}

function setupQuality({ quality = 'wysoka', support = {}, manual = false } = {}) {
  const audio = new FakeAudio();
  audio.autoResolve = !manual;
  for (const [format, result] of Object.entries(support)) audio.support(format, result);
  let currentQuality = quality;
  const changes = [];
  const player = createPlayer({
    audio,
    tracks: makeQualityTracks(3),
    onChange: (state) => changes.push({ ...state }),
    quality: currentQuality,
  });
  const setQuality = (next) => {
    currentQuality = next;
    const setter = player.setQuality ?? player.setQualityPreference ?? player.updateQuality;
    if (typeof setter === 'function') setter.call(player, next);
    if (typeof player.sync === 'function') player.sync();
  };
  return { audio, player, changes, setQuality };
}

// Selected-vs-actual must be distinguishable in the snapshot the UI renders.
function probeQuality(state) {
  const pick = (...keys) => {
    for (const key of keys) if (state[key] != null) return state[key];
    return undefined;
  };
  const normQuality = (v) => (v == null ? v
    : /bezstrat|lossless/i.test(String(v)) ? 'bezstratna'
      : /wysok|high/i.test(String(v)) ? 'wysoka' : String(v));
  const normFormat = (v) => (v == null ? v
    : /flac/i.test(String(v)) ? 'flac'
      : /mp3|mpeg/i.test(String(v)) ? 'mp3'
        : /ogg|opus/i.test(String(v)) ? 'opus' : String(v));
  return {
    selected: normQuality(pick('quality', 'selectedQuality', 'qualityPreference', 'preference')),
    actual: normFormat(pick('actualFormat', 'currentFormat', 'loadedFormat', 'format', 'currentSrcFormat')),
  };
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function namedError(name) {
  const error = new Error(name);
  error.name = name;
  return error;
}

function ignore(result) {
  Promise.resolve(result).catch(() => {});
}

async function resolvePendingPlays(audio) {
  for (let i = 0; i < 5; i += 1) {
    const pending = audio.lastUnsettledPlay();
    if (!pending) break;
    pending.resolve();
    await settle();
  }
  await settle();
}

// One genuine startup failure, signalled both ways a browser may report it
// (media `error` event and play() rejecting NotSupportedError). A correct
// player reacts once, whichever signal it listens to.
async function failStartupOnce(audio) {
  const request = audio.lastUnsettledPlay();
  assert.ok(request, 'expected a pending play() attempt to fail');
  audio.failMedia(4);
  request.reject(namedError('NotSupportedError'));
  await settle();
}

test('source selection: supported primary wins, empty canPlayType means MP3, lossless fallback is MP3 not Opus, missing preference defaults to Wysoka', async () => {
  const cases = [
    // [quality, support, expected src, expected srcHistory]
    ['wysoka', { opus: 'probably', flac: 'probably', mpeg: 'probably' }, url(1, 'ogg'), [url(1, 'ogg')]],
    ['wysoka', { opus: 'maybe', mpeg: 'probably' }, url(1, 'ogg'), [url(1, 'ogg')]],
    ['wysoka', { opus: '', mpeg: 'probably' }, url(1, 'mp3'), [url(1, 'mp3')]],
    ['bezstratna', { flac: 'maybe', opus: 'probably', mpeg: 'probably' }, url(1, 'flac'), [url(1, 'flac')]],
    ['bezstratna', { flac: '', opus: 'probably', mpeg: 'probably' }, url(1, 'mp3'), [url(1, 'mp3')]],
    [null, { opus: 'probably', mpeg: 'probably' }, url(1, 'ogg'), [url(1, 'ogg')]],
  ];
  for (const [quality, support, expectedSrc, expectedHistory] of cases) {
    const { audio, player } = setupQuality({ quality, support });
    ignore(player.play());
    await settle();
    assert.equal(player.getState().status, 'playing', `quality=${quality}`);
    assert.equal(audio.src, expectedSrc, `quality=${quality} support=${JSON.stringify(support)}`);
    assert.deepEqual(audio.srcHistory, expectedHistory, `quality=${quality} must not probe other formats`);
  }
});

test('changing quality before first playback causes zero loads/requests, then applies to the first load', async () => {
  const { audio, player, setQuality } = setupQuality({
    quality: 'wysoka',
    support: { opus: 'probably', flac: 'probably', mpeg: 'probably' },
  });

  setQuality('bezstratna');
  await settle();
  assert.equal(audio.src, '');
  assert.deepEqual(audio.srcHistory, []);
  assert.equal(audio.playCalls, 0);
  assert.equal(audio.loadCalls, 0);

  ignore(player.play());
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(1, 'flac'));
});

test('changing quality while playing/paused does not interrupt, restart or replace the loaded recording; resume keeps it; next load uses it', async () => {
  const { audio, player, setQuality } = setupQuality({
    quality: 'wysoka',
    support: { opus: 'probably', flac: 'probably', mpeg: 'probably' },
  });

  ignore(player.playTrack(0));
  await settle();
  audio.finishLoading(120);
  audio.advanceTime(25);
  assert.equal(audio.src, url(1, 'ogg'));

  setQuality('bezstratna');
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(1, 'ogg'), 'loaded source must not be replaced');
  assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
  assert.equal(audio.currentTime, 25, 'position must not restart');
  assert.equal(audio.paused, false);

  ignore(player.pause());
  await settle();
  assert.equal(player.getState().status, 'paused');
  ignore(player.play());
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(1, 'ogg'), 'resume must keep the loaded source');
  assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
  assert.equal(audio.currentTime, 25);

  ignore(player.next());
  await settle();
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(2, 'flac'), 'new preference applies at the next source load');
  assert.deepEqual(audio.srcHistory, [url(1, 'ogg'), url(2, 'flac')]);
});

test('genuine startup failure falls back exactly once to MP3 of the same track, plays, and does not overwrite the preferred quality', async () => {
  const { audio, player } = setupQuality({
    quality: 'bezstratna',
    support: { opus: 'probably', flac: 'probably', mpeg: 'probably' },
    manual: true,
  });

  ignore(player.playTrack(0));
  assert.equal(audio.lastUnsettledPlay()?.src, url(1, 'flac'));
  await failStartupOnce(audio);
  await resolvePendingPlays(audio);

  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(1, 'mp3'), 'fallback target is MP3, not Opus');
  assert.deepEqual(audio.srcHistory, [url(1, 'flac'), url(1, 'mp3')], 'exactly one fallback load');

  audio.autoResolve = true;
  ignore(player.next());
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(2, 'flac'), 'next load must use the preferred quality again, not stuck-on-MP3');
});

test('when the MP3 fallback also fails startup there is no retry loop: recoverable error, and retry recovers', async () => {
  const { audio, player } = setupQuality({
    quality: 'bezstratna',
    support: { flac: 'probably', opus: 'probably', mpeg: 'probably' },
    manual: true,
  });

  ignore(player.playTrack(0));
  await failStartupOnce(audio);
  await settle();
  const fallbackRequest = audio.lastUnsettledPlay();
  assert.ok(fallbackRequest, 'expected the single MP3 fallback play() attempt');
  assert.equal(fallbackRequest.src, url(1, 'mp3'));
  audio.failMedia(4);
  fallbackRequest.reject(namedError('NotSupportedError'));
  await settle();
  await settle();

  const failed = player.getState();
  assert.equal(failed.selectedIndex, 0);
  assert.equal(failed.status, 'error');
  assert.equal(typeof failed.error, 'string');
  assert.ok(failed.error.length > 0);
  assert.deepEqual(audio.srcHistory, [url(1, 'flac'), url(1, 'mp3')], 'no second fallback / loop');
  assert.equal(audio.playCalls, 2);

  audio.autoResolve = true;
  ignore(player.retry());
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().error, null);
  assert.match(audio.src, /\/01\.(flac|mp3)$/);
});

test('non-codec failures and states never trigger MP3 fallback', async () => {
  { // NotAllowedError (autoplay gesture): blocked, same source, gesture resumes it.
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', mpeg: 'probably' },
      manual: true,
    });
    ignore(player.playTrack(0));
    audio.lastUnsettledPlay().reject(namedError('NotAllowedError'));
    await settle();
    assert.equal(player.getState().status, 'blocked');
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);

    audio.autoResolve = true;
    ignore(player.play());
    await settle();
    assert.equal(player.getState().status, 'playing');
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')], 'gesture recovery must not reload as MP3');
  }
  { // Current AbortError: an error, but not a codec-incompatibility fallback.
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', mpeg: 'probably' },
      manual: true,
    });
    ignore(player.playTrack(0));
    audio.lastUnsettledPlay().reject(namedError('AbortError'));
    await settle();
    assert.equal(player.getState().status, 'error');
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
  }
  { // Ordinary buffering must not be mistaken for incompatibility.
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', mpeg: 'probably' },
    });
    ignore(player.playTrack(0));
    await settle();
    audio.finishLoading(100);
    audio.stall();
    await settle();
    assert.ok(['playing', 'buffering'].includes(player.getState().status));
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
  }
  { // Failure after playback has begun must not silently restart the track as MP3.
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', mpeg: 'probably' },
    });
    ignore(player.playTrack(0));
    await settle();
    audio.finishLoading(100);
    audio.advanceTime(30);
    assert.equal(player.getState().status, 'playing');
    audio.failMedia(3);
    await settle();
    assert.equal(player.getState().status, 'error');
    assert.equal(audio.src, url(1, 'ogg'));
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')], 'no mid-playback silent restart');
  }
});

test('snapshot distinguishes selected quality from actual format (pending and fallback)', async () => {
  const support = { opus: 'probably', flac: 'probably', mpeg: 'probably' };

  const { audio, player, setQuality } = setupQuality({ quality: 'bezstratna', support });
  ignore(player.playTrack(0));
  await settle();
  let probe = probeQuality(player.getState());
  assert.equal(probe.selected, 'bezstratna', `state keys: ${Object.keys(player.getState()).join(',')}`);
  assert.equal(probe.actual, 'flac', `state keys: ${Object.keys(player.getState()).join(',')}`);
  assert.equal(audio.src, url(1, 'flac'));

  setQuality('wysoka');
  await settle();
  probe = probeQuality(player.getState());
  assert.equal(probe.selected, 'wysoka');
  assert.equal(probe.actual, 'flac', 'while pending the actual format is still the loaded FLAC');
  assert.equal(audio.src, url(1, 'flac'));

  const fallback = setupQuality({ quality: 'bezstratna', support, manual: true });
  ignore(fallback.player.playTrack(0));
  await failStartupOnce(fallback.audio);
  await resolvePendingPlays(fallback.audio);
  assert.equal(fallback.player.getState().status, 'playing');
  assert.equal(fallback.audio.src, url(1, 'mp3'));
  probe = probeQuality(fallback.player.getState());
  assert.equal(probe.selected, 'bezstratna', 'fallback must not overwrite the preferred quality');
  assert.equal(probe.actual, 'mp3', 'actual format must be reported honestly, never as lossless');
});

test('stale media error event with no current audio.error does not corrupt healthy B after switching from A', async () => {
  const { audio, player, changes } = setupQuality({
    quality: 'wysoka',
    support: { opus: 'probably', flac: 'probably', mpeg: 'probably' },
  });

  ignore(player.playTrack(0));
  await settle();
  audio.finishLoading(90);
  audio.advanceTime(10);
  assert.equal(audio.src, url(1, 'ogg'));

  ignore(player.playTrack(1));
  await settle();
  audio.finishLoading(80);
  audio.advanceTime(7);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(2, 'ogg'));

  // Loading B cleared any error from A; a queued stale 'error' event for A
  // now arrives while audio.error is null. It must be ignored completely.
  assert.equal(audio.error, null);
  const changesBefore = changes.length;
  const playsBefore = audio.playCalls;
  audio.emit('error');
  await settle();

  assert.equal(changes.length, changesBefore, 'stale error must cause no state change');
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().error, null);
  assert.equal(audio.src, url(2, 'ogg'));
  assert.deepEqual(audio.srcHistory, [url(1, 'ogg'), url(2, 'ogg')]);
  assert.equal(audio.playCalls, playsBefore);
  assert.equal(audio.paused, false);

  // Later healthy handling is unaffected.
  audio.advanceTime(12);
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().currentTime, 12);
  assert.equal(audio.src, url(2, 'ogg'));
});

test('rejection-first startup failure: NotSupportedError with absent/code 3-4 media error falls back once to MP3; stale queued error afterwards ignored', async () => {
  for (const code of [4, 3, null]) {
    const label = `media error code=${code}`;
    const { audio, player, changes } = setupQuality({
      quality: 'bezstratna',
      support: { opus: 'probably', flac: 'probably', mpeg: 'probably' },
      manual: true,
    });

    ignore(player.playTrack(0));
    const request = audio.lastUnsettledPlay();
    assert.ok(request, `${label}: expected a pending FLAC play() attempt`);
    assert.equal(request.src, url(1, 'flac'), label);

    // Set the media error WITHOUT dispatching 'error': only the play()
    // rejection branch can trigger the fallback in this test.
    audio.error = code === null ? null : { code, message: 'media error' };
    request.reject(namedError('NotSupportedError'));
    await settle();
    await resolvePendingPlays(audio);

    assert.equal(player.getState().status, 'playing', label);
    assert.equal(audio.src, url(1, 'mp3'), label);
    assert.deepEqual(audio.srcHistory, [url(1, 'flac'), url(1, 'mp3')], `${label}: exactly one fallback load`);
    let probe = probeQuality(player.getState());
    assert.equal(probe.selected, 'bezstratna', label);
    assert.equal(probe.actual, 'mp3', label);

    // The FLAC attempt's queued 'error' event arrives only now, after the
    // fallback load()/play() cleared audio.error: it must be ignored.
    assert.equal(audio.error, null, label);
    const changesBefore = changes.length;
    const playsBefore = audio.playCalls;
    audio.emit('error');
    await settle();
    assert.equal(changes.length, changesBefore, `${label}: stale error must cause no state change`);
    assert.equal(player.getState().status, 'playing', label);
    assert.equal(player.getState().error, null, label);
    assert.equal(audio.src, url(1, 'mp3'), label);
    assert.deepEqual(audio.srcHistory, [url(1, 'flac'), url(1, 'mp3')], label);
    assert.equal(audio.playCalls, playsBefore, label);

    // Preference kept, behaviourally: the next load is FLAC again.
    audio.autoResolve = true;
    ignore(player.next());
    await settle();
    assert.equal(player.getState().status, 'playing', label);
    assert.equal(audio.src, url(2, 'flac'), `${label}: preference kept`);
    probe = probeQuality(player.getState());
    assert.equal(probe.selected, 'bezstratna', label);
    assert.equal(probe.actual, 'flac', label);
  }
});

test('NotSupportedError rejection with media error code 1/2 does not fall back', async () => {
  for (const code of [2, 1]) {
    const label = `media error code=${code}`;
    const { audio, player } = setupQuality({
      quality: 'bezstratna',
      support: { opus: 'probably', flac: 'probably', mpeg: 'probably' },
      manual: true,
    });

    ignore(player.playTrack(0));
    const request = audio.lastUnsettledPlay();
    assert.ok(request, `${label}: expected a pending FLAC play() attempt`);
    assert.equal(request.src, url(1, 'flac'), label);

    // Code 2 = network, code 1 = aborted: neither is a codec failure, so the
    // rejection must surface as an error, never as an MP3 fallback. Again no
    // 'error' event is dispatched, isolating the rejection branch's gating.
    audio.error = { code, message: 'media error' };
    request.reject(namedError('NotSupportedError'));
    await settle();
    await settle();

    const state = player.getState();
    assert.equal(state.selectedIndex, 0, label);
    assert.equal(state.status, 'error', label);
    assert.equal(typeof state.error, 'string', label);
    assert.ok(state.error.length > 0, label);
    assert.equal(audio.src, url(1, 'flac'), label);
    assert.deepEqual(audio.srcHistory, [url(1, 'flac')], `${label}: no fallback load`);
    assert.equal(audio.playCalls, 1, label);
    const probe = probeQuality(state);
    assert.equal(probe.selected, 'bezstratna', label);
    assert.equal(probe.actual, 'flac', `${label}: actual format stays the primary, not mp3`);
  }
});
