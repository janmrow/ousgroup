// Quality contract is the real one in site/player.js: construction takes
// `quality`, `player.setQuality(q)` switches preference immediately (no
// reload, no sync()), and snapshot exposes `quality` (preferred),
// `loadedQuality` (preference at load time) and `actualFormat` (loaded
// source, 'opus' | 'flac' | 'mp3' | null). Tracks carry sources like
// site/album.js. FakeAudio defaults to MP3-only support.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPlayer } from '../../site/player.js';
import { FakeAudio } from './fake-audio.mjs';

const url = (n, ext) => `/ousgroup/audio/${String(n).padStart(2, '0')}.${ext}`;

function makeQualityTracks(count = 3) {
  return Array.from({ length: count }, (_, index) => ({
    sources: {
      opus: url(index + 1, 'ogg'),
      flac: url(index + 1, 'flac'),
      mp3: url(index + 1, 'mp3'),
    },
  }));
}

function setupQuality({ quality = 'wysoka', support = {}, manual = false } = {}) {
  const audio = new FakeAudio();
  audio.autoResolve = !manual;
  for (const [format, result] of Object.entries(support)) audio.support(format, result);
  const changes = [];
  const player = createPlayer({
    audio,
    tracks: makeQualityTracks(3),
    onChange: (state) => changes.push({ ...state }),
    quality,
  });
  return { audio, player, changes };
}

// Deterministic microtask drain only: FakeAudio auto-resolve and the
// player's play() handlers are all microtasks. No timers, no polling.
async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

function namedError(name) {
  const error = new Error(name);
  error.name = name;
  return error;
}

async function resolvePendingPlays(audio) {
  for (let i = 0; i < 5; i += 1) {
    const pending = audio.lastUnsettledPlay();
    if (!pending) break;
    pending.resolve();
    await flush();
  }
  await flush();
}

// One genuine startup failure, signalled both ways a browser may report it
// (media `error` event and play() rejecting NotSupportedError). A correct
// player reacts once, whichever signal it listens to.
async function failStartupOnce(audio) {
  const request = audio.lastUnsettledPlay();
  assert.ok(request, 'expected a pending play() attempt to fail');
  audio.failMedia(4);
  request.reject(namedError('NotSupportedError'));
  await flush();
}

test('source selection: supported primary wins, empty canPlayType means MP3, lossless fallback is MP3 not Opus, missing preference defaults to Wysoka', async () => {
  const cases = [
    // [quality, support, expected src, expected srcHistory, expected actualFormat]
    ['wysoka', { opus: 'probably', flac: 'probably', mp3: 'probably' }, url(1, 'ogg'), [url(1, 'ogg')], 'opus'],
    ['wysoka', { opus: 'maybe', mp3: 'probably' }, url(1, 'ogg'), [url(1, 'ogg')], 'opus'],
    ['wysoka', { opus: '', mp3: 'probably' }, url(1, 'mp3'), [url(1, 'mp3')], 'mp3'],
    ['bezstratna', { flac: 'maybe', opus: 'probably', mp3: 'probably' }, url(1, 'flac'), [url(1, 'flac')], 'flac'],
    ['bezstratna', { flac: '', opus: 'probably', mp3: 'probably' }, url(1, 'mp3'), [url(1, 'mp3')], 'mp3'],
    [null, { opus: 'probably', mp3: 'probably' }, url(1, 'ogg'), [url(1, 'ogg')], 'opus'],
  ];
  for (const [quality, support, expectedSrc, expectedHistory, expectedFormat] of cases) {
    const { audio, player } = setupQuality({ quality, support });
    assert.equal(player.getState().quality, quality === 'bezstratna' ? 'bezstratna' : 'wysoka', `quality=${quality}`);
    player.play();
    await flush();
    const state = player.getState();
    assert.equal(state.status, 'playing', `quality=${quality}`);
    assert.equal(state.quality, quality === 'bezstratna' ? 'bezstratna' : 'wysoka', `quality=${quality}`);
    assert.equal(state.loadedQuality, quality === 'bezstratna' ? 'bezstratna' : 'wysoka', `quality=${quality}`);
    assert.equal(state.actualFormat, expectedFormat, `quality=${quality}`);
    assert.equal(audio.src, expectedSrc, `quality=${quality} support=${JSON.stringify(support)}`);
    assert.deepEqual(audio.srcHistory, expectedHistory, `quality=${quality} must not probe other formats`);
  }
});

test('changing quality before first playback causes zero loads/requests, emits via onChange, then applies to the first load', async () => {
  const { audio, player, changes } = setupQuality({
    quality: 'wysoka',
    support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
  });

  const changesBefore = changes.length;
  player.setQuality('bezstratna');
  // setQuality emits synchronously and must not need a sync() supplement.
  assert.equal(changes.length, changesBefore + 1);
  assert.equal(changes.at(-1).quality, 'bezstratna');
  assert.equal(changes.at(-1).loadedQuality, null);
  assert.equal(changes.at(-1).actualFormat, null);
  assert.equal(player.getState().quality, 'bezstratna');
  await flush();
  assert.equal(audio.src, '');
  assert.deepEqual(audio.srcHistory, []);
  assert.equal(audio.playCalls, 0);
  assert.equal(audio.loadCalls, 0);

  player.play();
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(1, 'flac'));
  assert.equal(player.getState().loadedQuality, 'bezstratna');
  assert.equal(player.getState().actualFormat, 'flac');
});

test('changing quality while playing/paused does not interrupt, restart or replace the loaded recording; resume keeps it; next load uses it', async () => {
  const { audio, player, changes } = setupQuality({
    quality: 'wysoka',
    support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
  });

  player.playTrack(0);
  await flush();
  audio.finishLoading(120);
  audio.advanceTime(25);
  assert.equal(audio.src, url(1, 'ogg'));

  const changesBefore = changes.length;
  player.setQuality('bezstratna');
  assert.equal(changes.length, changesBefore + 1, 'quality change must emit the updated state');
  assert.equal(changes.at(-1).quality, 'bezstratna');
  assert.equal(changes.at(-1).loadedQuality, 'wysoka', 'loaded recording keeps the preference it was loaded with');
  assert.equal(changes.at(-1).actualFormat, 'opus');
  assert.equal(changes.at(-1).status, 'playing');
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(1, 'ogg'), 'loaded source must not be replaced');
  assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
  assert.equal(audio.currentTime, 25, 'position must not restart');
  assert.equal(audio.paused, false);

  player.pause();
  await flush();
  assert.equal(player.getState().status, 'paused');
  player.play();
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(1, 'ogg'), 'resume must keep the loaded source');
  assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
  assert.equal(audio.currentTime, 25);

  player.next();
  await flush();
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(2, 'flac'), 'new preference applies at the next source load');
  assert.deepEqual(audio.srcHistory, [url(1, 'ogg'), url(2, 'flac')]);
  assert.equal(player.getState().quality, 'bezstratna');
  assert.equal(player.getState().loadedQuality, 'bezstratna');
  assert.equal(player.getState().actualFormat, 'flac');
});

test('genuine startup failure falls back exactly once to MP3 of the same track, plays, and does not overwrite the preferred quality', async () => {
  const { audio, player } = setupQuality({
    quality: 'bezstratna',
    support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
    manual: true,
  });

  player.playTrack(0);
  assert.equal(audio.lastUnsettledPlay()?.src, url(1, 'flac'));
  await failStartupOnce(audio);
  await resolvePendingPlays(audio);

  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().quality, 'bezstratna');
  assert.equal(player.getState().loadedQuality, 'bezstratna');
  assert.equal(player.getState().actualFormat, 'mp3');
  assert.equal(audio.src, url(1, 'mp3'), 'fallback target is MP3, not Opus');
  assert.deepEqual(audio.srcHistory, [url(1, 'flac'), url(1, 'mp3')], 'exactly one fallback load');

  audio.autoResolve = true;
  player.next();
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(2, 'flac'), 'next load must use the preferred quality again, not stuck-on-MP3');
});

test('when the MP3 fallback also fails startup there is no retry loop: recoverable error, and retry recovers', async () => {
  const { audio, player } = setupQuality({
    quality: 'bezstratna',
    support: { flac: 'probably', opus: 'probably', mp3: 'probably' },
    manual: true,
  });

  player.playTrack(0);
  await failStartupOnce(audio);
  await flush();
  const fallbackRequest = audio.lastUnsettledPlay();
  assert.ok(fallbackRequest, 'expected the single MP3 fallback play() attempt');
  assert.equal(fallbackRequest.src, url(1, 'mp3'));
  audio.failMedia(4);
  fallbackRequest.reject(namedError('NotSupportedError'));
  await flush();

  const failed = player.getState();
  assert.equal(failed.selectedIndex, 0);
  assert.equal(failed.status, 'error');
  assert.equal(typeof failed.error, 'string');
  assert.ok(failed.error.length > 0);
  assert.deepEqual(audio.srcHistory, [url(1, 'flac'), url(1, 'mp3')], 'no second fallback / loop');
  assert.equal(audio.playCalls, 2);

  audio.autoResolve = true;
  player.retry();
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().error, null);
  assert.equal(audio.src, url(1, 'flac'), 'retry reloads the preferred primary for the same track');
  assert.equal(player.getState().actualFormat, 'flac');
});

test('non-codec failures and states never trigger MP3 fallback', async () => {
  { // NotAllowedError (autoplay gesture): blocked, same source, gesture resumes it.
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', mp3: 'probably' },
      manual: true,
    });
    player.playTrack(0);
    audio.lastUnsettledPlay().reject(namedError('NotAllowedError'));
    await flush();
    assert.equal(player.getState().status, 'blocked');
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);

    audio.autoResolve = true;
    player.play();
    await flush();
    assert.equal(player.getState().status, 'playing');
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')], 'gesture recovery must not reload as MP3');
  }
  { // Current AbortError: an error, but not a codec-incompatibility fallback.
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', mp3: 'probably' },
      manual: true,
    });
    player.playTrack(0);
    audio.lastUnsettledPlay().reject(namedError('AbortError'));
    await flush();
    assert.equal(player.getState().status, 'error');
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
  }
  { // Ordinary buffering must not be mistaken for incompatibility.
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', mp3: 'probably' },
    });
    player.playTrack(0);
    await flush();
    audio.finishLoading(100);
    audio.stall();
    await flush();
    assert.equal(player.getState().status, 'buffering');
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
    assert.equal(player.getState().actualFormat, 'opus');
  }
  { // Failure after playback has begun must not silently restart the track as MP3.
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', mp3: 'probably' },
    });
    player.playTrack(0);
    await flush();
    audio.finishLoading(100);
    audio.advanceTime(30);
    assert.equal(player.getState().status, 'playing');
    audio.failMedia(3);
    await flush();
    assert.equal(player.getState().status, 'error');
    assert.equal(audio.src, url(1, 'ogg'));
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')], 'no mid-playback silent restart');
    assert.equal(player.getState().actualFormat, 'opus');
  }
});

test('snapshot distinguishes quality (preferred), loadedQuality (at load) and actualFormat (loaded source)', async () => {
  const support = { opus: 'probably', flac: 'probably', mp3: 'probably' };

  const { audio, player, changes } = setupQuality({ quality: 'bezstratna', support });
  player.playTrack(0);
  await flush();
  let state = player.getState();
  assert.equal(state.quality, 'bezstratna');
  assert.equal(state.loadedQuality, 'bezstratna');
  assert.equal(state.actualFormat, 'flac');
  assert.equal(audio.src, url(1, 'flac'));

  const changesBefore = changes.length;
  player.setQuality('wysoka');
  assert.equal(changes.length, changesBefore + 1, 'quality change must emit the updated state');
  assert.equal(changes.at(-1).quality, 'wysoka');
  assert.equal(changes.at(-1).loadedQuality, 'bezstratna');
  assert.equal(changes.at(-1).actualFormat, 'flac');
  await flush();
  state = player.getState();
  assert.equal(state.quality, 'wysoka');
  assert.equal(state.loadedQuality, 'bezstratna', 'while pending the loaded recording is still FLAC');
  assert.equal(state.actualFormat, 'flac');
  assert.equal(audio.src, url(1, 'flac'));

  const fallback = setupQuality({ quality: 'bezstratna', support, manual: true });
  fallback.player.playTrack(0);
  await failStartupOnce(fallback.audio);
  await resolvePendingPlays(fallback.audio);
  assert.equal(fallback.player.getState().status, 'playing');
  assert.equal(fallback.audio.src, url(1, 'mp3'));
  state = fallback.player.getState();
  assert.equal(state.quality, 'bezstratna', 'fallback must not overwrite the preferred quality');
  assert.equal(state.loadedQuality, 'bezstratna');
  assert.equal(state.actualFormat, 'mp3', 'actual format must be reported honestly, never as lossless');
});

test('stale media error event with no current audio.error does not corrupt healthy B after switching from A', async () => {
  const { audio, player, changes } = setupQuality({
    quality: 'wysoka',
    support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
  });

  player.playTrack(0);
  await flush();
  audio.finishLoading(90);
  audio.advanceTime(10);
  assert.equal(audio.src, url(1, 'ogg'));

  player.playTrack(1);
  await flush();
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
  await flush();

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
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().currentTime, 12);
  assert.equal(audio.src, url(2, 'ogg'));
});

test('rejection-first startup failure: NotSupportedError with absent/code 3-4 media error falls back once to MP3; stale queued error afterwards ignored', async () => {
  for (const code of [4, 3, null]) {
    const label = `media error code=${code}`;
    const { audio, player, changes } = setupQuality({
      quality: 'bezstratna',
      support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
      manual: true,
    });

    player.playTrack(0);
    const request = audio.lastUnsettledPlay();
    assert.ok(request, `${label}: expected a pending FLAC play() attempt`);
    assert.equal(request.src, url(1, 'flac'), label);

    // Set the media error WITHOUT dispatching 'error': only the play()
    // rejection branch can trigger the fallback in this test.
    audio.error = code === null ? null : { code, message: 'media error' };
    request.reject(namedError('NotSupportedError'));
    await flush();
    await resolvePendingPlays(audio);

    assert.equal(player.getState().status, 'playing', label);
    assert.equal(audio.src, url(1, 'mp3'), label);
    assert.deepEqual(audio.srcHistory, [url(1, 'flac'), url(1, 'mp3')], `${label}: exactly one fallback load`);
    assert.equal(player.getState().quality, 'bezstratna', label);
    assert.equal(player.getState().actualFormat, 'mp3', label);

    // The FLAC attempt's queued 'error' event arrives only now, after the
    // fallback load()/play() cleared audio.error: it must be ignored.
    assert.equal(audio.error, null, label);
    const changesBefore = changes.length;
    const playsBefore = audio.playCalls;
    audio.emit('error');
    await flush();
    assert.equal(changes.length, changesBefore, `${label}: stale error must cause no state change`);
    assert.equal(player.getState().status, 'playing', label);
    assert.equal(player.getState().error, null, label);
    assert.equal(audio.src, url(1, 'mp3'), label);
    assert.deepEqual(audio.srcHistory, [url(1, 'flac'), url(1, 'mp3')], label);
    assert.equal(audio.playCalls, playsBefore, label);

    // Preference kept, behaviourally: the next load is FLAC again.
    audio.autoResolve = true;
    player.next();
    await flush();
    assert.equal(player.getState().status, 'playing', label);
    assert.equal(audio.src, url(2, 'flac'), `${label}: preference kept`);
    assert.equal(player.getState().quality, 'bezstratna', label);
    assert.equal(player.getState().actualFormat, 'flac', label);
  }
});

test('NotSupportedError rejection with media error code 1/2 does not fall back', async () => {
  for (const code of [2, 1]) {
    const label = `media error code=${code}`;
    const { audio, player } = setupQuality({
      quality: 'bezstratna',
      support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
      manual: true,
    });

    player.playTrack(0);
    const request = audio.lastUnsettledPlay();
    assert.ok(request, `${label}: expected a pending FLAC play() attempt`);
    assert.equal(request.src, url(1, 'flac'), label);

    // Code 2 = network, code 1 = aborted: neither is a codec failure, so the
    // rejection must surface as an error, never as an MP3 fallback. Again no
    // 'error' event is dispatched, isolating the rejection branch's gating.
    audio.error = { code, message: 'media error' };
    request.reject(namedError('NotSupportedError'));
    await flush();

    const state = player.getState();
    assert.equal(state.selectedIndex, 0, label);
    assert.equal(state.status, 'error', label);
    assert.equal(typeof state.error, 'string', label);
    assert.ok(state.error.length > 0, label);
    assert.equal(audio.src, url(1, 'flac'), label);
    assert.deepEqual(audio.srcHistory, [url(1, 'flac')], `${label}: no fallback load`);
    assert.equal(audio.playCalls, 1, label);
    assert.equal(state.quality, 'bezstratna', label);
    assert.equal(state.actualFormat, 'flac', `${label}: actual format stays the primary, not mp3`);
  }
});

// --- sync() reconciliation must follow the same media-error rules ----------
// sync() is called on pageshow/visibilitychange and may observe
// audio.error before the queued 'error' event is delivered. It must not
// diverge from onMediaError()/handlePlayFailure() for the same error.

test('sync() before queued error event: startup codec error falls back once to MP3, intent preserved, stale event and rejection ignored', async () => {
  for (const { quality, primary, code } of [
    { quality: 'bezstratna', primary: url(1, 'flac'), code: 4 },
    { quality: 'wysoka', primary: url(1, 'ogg'), code: 3 },
  ]) {
    const label = `${quality} primary=${primary} code=${code}`;
    const { audio, player, changes } = setupQuality({
      quality,
      support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
      manual: true,
    });

    player.playTrack(0);
    const primaryRequest = audio.lastUnsettledPlay();
    assert.ok(primaryRequest, `${label}: expected a pending primary play() attempt`);
    assert.equal(primaryRequest.src, primary, label);
    assert.equal(player.getState().status, 'loading', label);

    // Current startup media error is already observable on the element, but
    // its queued 'error' event has not been delivered yet. sync() runs first
    // (pageshow/visibilitychange) and must apply the ordinary rules: codec
    // error codes 3/4, not started yet, MP3 supported -> exactly one MP3
    // fallback load of the same track, playback intent preserved.
    audio.error = { code, message: 'media error' };
    player.sync();

    assert.equal(player.getState().selectedIndex, 0, label);
    assert.equal(player.getState().status, 'loading', `${label}: sync must preserve playback intent, not force an error`);
    assert.equal(player.getState().error, null, label);
    assert.equal(player.getState().quality, quality, label);
    assert.equal(player.getState().loadedQuality, quality, label);
    assert.equal(player.getState().actualFormat, 'mp3', label);
    assert.equal(audio.src, url(1, 'mp3'), label);
    assert.deepEqual(audio.srcHistory, [primary, url(1, 'mp3')], `${label}: exactly one fallback load`);
    const fallbackRequest = audio.lastUnsettledPlay();
    assert.ok(fallbackRequest && fallbackRequest !== primaryRequest, `${label}: expected the MP3 fallback play() attempt`);
    assert.equal(fallbackRequest.src, url(1, 'mp3'), label);
    assert.equal(audio.playCalls, 2, label);

    fallbackRequest.resolve();
    await flush();
    assert.equal(player.getState().status, 'playing', label);
    assert.equal(player.getState().actualFormat, 'mp3', label);

    // The interrupted primary attempt now rejects late, and its queued
    // 'error' event arrives. Both are stale: neither may corrupt, restart
    // or replace the playing MP3 fallback.
    const changesBefore = changes.length;
    const playsBefore = audio.playCalls;
    primaryRequest.reject(namedError('NotSupportedError'));
    audio.emit('error');
    await flush();
    assert.equal(changes.length, changesBefore, `${label}: stale signals must cause no state change`);
    assert.equal(player.getState().selectedIndex, 0, label);
    assert.equal(player.getState().status, 'playing', label);
    assert.equal(player.getState().error, null, label);
    assert.equal(audio.src, url(1, 'mp3'), label);
    assert.deepEqual(audio.srcHistory, [primary, url(1, 'mp3')], label);
    assert.equal(audio.playCalls, playsBefore, label);
  }
});

test('sync() reconciliation to playing marks the recording started: a later codec error is mid-playback and must not fall back', async () => {
  { // Natively started while loaded-but-paused (no 'playing' event delivered,
    // e.g. sync() racing it on pageshow): sync() itself reconciles
    // paused+!paused to 'playing', so the recording has started by then.
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
    });
    player.playTrack(0);
    await flush();
    player.pause();
    await flush();
    player.next(); // loads track 2 paused, never started via the player API
    await flush();
    assert.equal(player.getState().status, 'paused');
    assert.equal(audio.src, url(2, 'ogg'));
    assert.equal(player.getState().actualFormat, 'opus');

    audio.paused = false; // native playback, deliberately without events
    audio.currentTime = 12;
    player.sync();
    assert.equal(player.getState().status, 'playing', 'sync must reconcile native !paused to playing');

    audio.failMedia(3); // genuine failure after playback has begun
    await flush();
    assert.equal(player.getState().selectedIndex, 1);
    assert.equal(player.getState().status, 'error');
    assert.equal(audio.src, url(2, 'ogg'), 'mid-playback failure must not silently restart as MP3');
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg'), url(2, 'ogg')]);
    assert.equal(player.getState().actualFormat, 'opus');
  }
  { // Previously started, paused, natively resumed, sync() reconciles, then
    // the error is observed by sync() itself (before its queued event).
    const { audio, player } = setupQuality({
      quality: 'wysoka',
      support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
    });
    player.playTrack(0);
    await flush();
    audio.finishLoading(100);
    audio.advanceTime(20);
    assert.equal(player.getState().status, 'playing');
    player.pause();
    await flush();
    assert.equal(player.getState().status, 'paused');

    audio.paused = false;
    player.sync();
    assert.equal(player.getState().status, 'playing');

    audio.error = { code: 4, message: 'media error' }; // no event yet
    player.sync();
    await flush();
    assert.equal(player.getState().selectedIndex, 0);
    assert.equal(player.getState().status, 'error');
    assert.equal(audio.src, url(1, 'ogg'), 'sync must not fall back for a started recording');
    assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
    assert.equal(player.getState().actualFormat, 'opus');
  }
});

test('native resume without events before error observation: codec error is mid-playback, no MP3 fallback (sync and error event, codes 3/4)', async () => {
  for (const trigger of ['sync', 'event']) {
    for (const code of [3, 4]) {
      const label = `${trigger} code=${code}`;
      const { audio, player } = setupQuality({
        quality: 'wysoka',
        support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
        manual: true,
      });

      player.playTrack(0);
      player.pause(); // loaded paused, manual play still pending, started still false
      await flush();
      assert.equal(player.getState().status, 'paused', label);
      assert.equal(audio.src, url(1, 'ogg'), label);
      assert.equal(audio.playCalls, 1, label);

      // Native resume (position > 0, no events) with the codec error already
      // present: whichever path observes it first must not treat the
      // recording as not-yet-started just because sync() has not reconciled it.
      audio.paused = false;
      audio.currentTime = 12;
      audio.error = { code, message: 'media error' };
      if (trigger === 'sync') player.sync();
      else audio.emit('error');
      await flush();

      const state = player.getState();
      assert.equal(state.selectedIndex, 0, label);
      assert.equal(state.status, 'error', label);
      assert.equal(typeof state.error, 'string', label);
      assert.ok(state.error.length > 0, label);
      assert.equal(state.quality, 'wysoka', label);
      assert.equal(state.actualFormat, 'opus', label);
      assert.equal(audio.src, url(1, 'ogg'), label);
      assert.deepEqual(audio.srcHistory, [url(1, 'ogg')], `${label}: no MP3 fallback load`);
      assert.equal(audio.playCalls, 1, `${label}: no MP3 fallback play() attempt`);
    }
  }
});

test('native playback history at paused status (position > 0, audio.paused) before error observation: codec error is mid-playback, no MP3 fallback (sync and error event, codes 3/4)', async () => {
  for (const trigger of ['sync', 'event']) {
    for (const code of [3, 4]) {
      const label = `${trigger} code=${code}`;
      const { audio, player } = setupQuality({
        quality: 'wysoka',
        support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
        manual: true,
      });

      player.playTrack(0);
      player.pause(); // loaded paused at position 0, started still false
      await flush();
      assert.equal(player.getState().status, 'paused', label);
      assert.equal(audio.paused, true, label);
      assert.equal(audio.currentTime, 0, label);
      assert.equal(audio.src, url(1, 'ogg'), label);
      assert.equal(audio.playCalls, 1, label);

      // Playback already advanced natively to 12s and paused again without
      // events, so position > 0 is the only evidence it has started; the
      // error must not be treated as a startup failure on either path.
      audio.paused = true;
      audio.currentTime = 12;
      audio.error = { code, message: 'media error' };
      if (trigger === 'sync') player.sync();
      else audio.emit('error');
      await flush();

      const state = player.getState();
      assert.equal(state.selectedIndex, 0, label);
      assert.equal(state.status, 'error', label);
      assert.equal(typeof state.error, 'string', label);
      assert.ok(state.error.length > 0, label);
      assert.equal(state.quality, 'wysoka', label);
      assert.equal(state.actualFormat, 'opus', label);
      assert.equal(audio.src, url(1, 'ogg'), label);
      assert.deepEqual(audio.srcHistory, [url(1, 'ogg')], `${label}: no MP3 fallback load`);
      assert.equal(audio.playCalls, 1, `${label}: no MP3 fallback play() attempt`);
    }
  }
});

test('paused listener stays paused when MP3 fallback is necessary', async () => {
  const { audio, player } = setupQuality({
    quality: 'bezstratna',
    support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
    manual: true,
  });

  player.playTrack(0);
  const primaryRequest = audio.lastUnsettledPlay();
  assert.ok(primaryRequest);
  assert.equal(primaryRequest.src, url(1, 'flac'));
  player.pause(); // listener intent: paused during loading
  await flush();
  assert.equal(player.getState().status, 'paused');

  audio.failMedia(4); // codec failure before playback ever started
  await flush();
  assert.equal(player.getState().status, 'paused', 'fallback for a paused listener must not start playback');
  assert.equal(player.getState().error, null);
  assert.equal(player.getState().quality, 'bezstratna');
  assert.equal(player.getState().actualFormat, 'mp3');
  assert.equal(audio.src, url(1, 'mp3'));
  assert.deepEqual(audio.srcHistory, [url(1, 'flac'), url(1, 'mp3')]);
  assert.equal(audio.playCalls, 1, 'paused fallback must not call play()');
  assert.equal(audio.paused, true);

  // The late rejection of the cancelled primary attempt is stale.
  primaryRequest.reject(namedError('AbortError'));
  await flush();
  assert.equal(player.getState().status, 'paused');
  assert.equal(player.getState().error, null);

  // Resuming plays the already-loaded MP3 fallback.
  player.play();
  const resumeRequest = audio.lastUnsettledPlay();
  assert.ok(resumeRequest);
  assert.equal(resumeRequest.src, url(1, 'mp3'));
  resumeRequest.resolve();
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(1, 'mp3'));
});

test('sync() with a network media error (code 2) does not fall back', async () => {
  const { audio, player } = setupQuality({
    quality: 'bezstratna',
    support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
    manual: true,
  });

  player.playTrack(0);
  assert.equal(audio.lastUnsettledPlay().src, url(1, 'flac'));
  audio.error = { code: 2, message: 'network error' }; // no 'error' event yet
  player.sync();
  await flush();

  const state = player.getState();
  assert.equal(state.selectedIndex, 0);
  assert.equal(state.status, 'error');
  assert.equal(typeof state.error, 'string');
  assert.ok(state.error.length > 0);
  assert.equal(state.actualFormat, 'flac');
  assert.equal(audio.src, url(1, 'flac'), 'network-only failure must not trigger MP3 fallback');
  assert.deepEqual(audio.srcHistory, [url(1, 'flac')]);
  assert.equal(audio.playCalls, 1);
});

test('setQuality with the current or an invalid value emits nothing and reloads nothing (already-checked toggle segment is a no-op)', async () => {
  const { audio, player, changes } = setupQuality({
    quality: 'wysoka',
    support: { opus: 'probably', flac: 'probably', mp3: 'probably' },
  });

  player.playTrack(0);
  await flush();
  audio.finishLoading(120);
  audio.advanceTime(25);
  assert.equal(player.getState().status, 'playing');

  const changesBefore = changes.length;
  const playsBefore = audio.playCalls;
  const loadsBefore = audio.loadCalls;

  player.setQuality('wysoka');
  player.setQuality('nieprawidłowa-wartość'); // normalizes to wysoka, i.e. unchanged
  await flush();

  assert.equal(changes.length, changesBefore, 'unchanged preference must not emit/re-announce');
  assert.equal(player.getState().quality, 'wysoka');
  assert.equal(player.getState().loadedQuality, 'wysoka');
  assert.equal(player.getState().actualFormat, 'opus');
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.currentTime, 25);
  assert.equal(audio.playCalls, playsBefore);
  assert.equal(audio.loadCalls, loadsBefore);
  assert.deepEqual(audio.srcHistory, [url(1, 'ogg')]);
});
