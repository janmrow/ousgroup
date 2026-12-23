// Failure-recovery semantics for previous()/next() out of error/blocked.
// The 3s restart rule must not trap the listener on a failed track:
// from error/blocked at index > 0, previous() selects the prior track
// immediately paused with the failure cleared; on the first track it
// is a safe no-op that keeps the failure (and retry) intact. Healthy
// previous() behaviour (3s restart, autoplay intent) is unchanged.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPlayer } from '../../site/player.js';
import { FakeAudio } from './fake-audio.mjs';

function makeTracks(count = 3) {
  return Array.from({ length: count }, (_, index) => ({
    src: `audio/${String(index + 1).padStart(2, '0')}.m4a`,
  }));
}

function setup(count = 3, options = {}) {
  const audio = new FakeAudio();
  audio.autoResolve = !options.manual;
  const changes = [];
  const player = createPlayer({
    audio,
    tracks: makeTracks(count),
    onChange: (state) => changes.push({ ...state }),
  });
  return { audio, player, changes };
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function namedError(name) {
  const error = new Error(name);
  error.name = name;
  return error;
}

async function playingAt({ audio, player }, { index = 1, seconds = 10 } = {}) {
  player.playTrack(index);
  await settle();
  audio.finishLoading(100);
  audio.advanceTime(seconds);
  const state = player.getState();
  assert.equal(state.selectedIndex, index, 'setup: selected track');
  assert.equal(state.status, 'playing', 'setup: playing');
  assert.equal(audio.currentTime, seconds, 'setup: position');
  assert.equal(audio.paused, false, 'setup: element playing');
}

async function mediaErrorAt(context, options) {
  await playingAt(context, options);
  context.audio.failMedia(4, { keepPlaying: true });
  await settle();
  const state = context.player.getState();
  assert.equal(state.status, 'error', 'setup: media error surfaces');
  assert.equal(typeof state.error, 'string', 'setup: error message present');
  assert.ok(state.error.length > 0, 'setup: error message non-empty');
  assert.equal(context.audio.paused, true, 'setup: element paused on error');
}

async function blockedAt(context, options) {
  await playingAt(context, options);
  context.player.pause();
  await settle();
  assert.equal(context.player.getState().status, 'paused', 'setup: paused before blocked attempt');
  context.audio.autoResolve = false;
  context.player.play();
  const request = context.audio.lastUnsettledPlay();
  assert.ok(request, 'setup: pending play() attempt for blocked failure');
  request.reject(namedError('NotAllowedError'));
  await settle();
  const state = context.player.getState();
  assert.equal(state.status, 'blocked', 'setup: blocked surfaces');
  assert.equal(typeof state.error, 'string', 'setup: blocked message present');
  assert.ok(state.error.length > 0, 'setup: blocked message non-empty');
}

async function failAt(context, kind, options) {
  if (kind === 'error') await mediaErrorAt(context, options);
  else await blockedAt(context, options);
}

test('previous after media error at >=3s on a non-first track selects the prior track paused, clears the error, and does not autoplay or reload the failed source', async () => {
  const context = setup(3);
  const { audio, player } = context;
  await mediaErrorAt(context, { index: 1, seconds: 10 });
  assert.equal(audio.currentTime, 10, 'failed track is past the 3s restart threshold');

  const playsBefore = audio.playCalls;
  player.previous();
  await settle();

  const state = player.getState();
  assert.equal(state.selectedIndex, 0, 'previous escapes the failed track to the prior track');
  assert.equal(state.status, 'paused', 'prior track is loaded paused, not playing');
  assert.equal(state.error, null, 'failure cleared by switching away');
  assert.equal(state.duration, null, 'prior track freshly loaded');
  assert.equal(state.canSeek, false, 'prior track not seekable until metadata loads');
  assert.equal(audio.src, 'audio/01.m4a', 'element switched to the prior source');
  assert.equal(audio.paused, true, 'element remains paused');
  assert.equal(audio.currentTime, 0, 'prior track starts at 0');
  assert.equal(audio.playCalls, playsBefore, 'previous from error must not autoplay');
  assert.deepEqual(
    audio.srcHistory,
    ['audio/02.m4a', 'audio/01.m4a'],
    'failed source is not reloaded (no same-source retry disguised as previous)',
  );

  // A same-source sync/reload observation must not turn the paused prior
  // track into playback either.
  player.sync();
  await settle();
  assert.equal(player.getState().status, 'paused', 'sync() keeps the prior track paused');
  assert.equal(player.getState().error, null, 'sync() does not restore the old failure');
  assert.equal(audio.playCalls, playsBefore, 'sync() does not autoplay the prior track');
});

test('previous after blocked playback at a non-zero position (>=3s) selects the prior track paused, clears the blocked state, and stays explicitly playable', async () => {
  const context = setup(3);
  const { audio, player } = context;
  await blockedAt(context, { index: 2, seconds: 12 });
  assert.equal(audio.currentTime, 12, 'blocked track is past the 3s restart threshold');

  const playsBefore = audio.playCalls;
  player.previous();
  await settle();

  const state = player.getState();
  assert.equal(state.selectedIndex, 1, 'previous escapes the blocked track to the prior track');
  assert.equal(state.status, 'paused', 'prior track is loaded paused, not playing');
  assert.equal(state.error, null, 'blocked failure cleared by switching away');
  assert.equal(audio.src, 'audio/02.m4a', 'element switched to the prior source');
  assert.equal(audio.paused, true, 'element remains paused');
  assert.equal(audio.currentTime, 0, 'prior track starts at 0');
  assert.equal(audio.playCalls, playsBefore, 'previous from blocked must not autoplay');
  assert.deepEqual(audio.srcHistory, ['audio/03.m4a', 'audio/02.m4a'], 'blocked source is not reloaded');

  // The paused prior track is the normal loaded-paused state: an explicit
  // play gesture now plays it (the switch did not wedge the player).
  audio.autoResolve = true;
  player.play();
  await settle();
  assert.equal(player.getState().selectedIndex, 1, 'explicit play stays on the prior track');
  assert.equal(player.getState().status, 'playing', 'explicit play resumes on the prior track');
  assert.equal(player.getState().error, null, 'explicit play has no stale failure');
  assert.equal(audio.src, 'audio/02.m4a');
});

test('previous from a failed first track at >=3s is a safe no-op for both media error and blocked; retry still recovers the same track', async () => {
  {
    const context = setup(3);
    const { audio, player } = context;
    await mediaErrorAt(context, { index: 0, seconds: 10 });
    const failed = player.getState();
    const playsBefore = audio.playCalls;
    const historyBefore = [...audio.srcHistory];

    player.previous();
    await settle();

    const state = player.getState();
    assert.equal(state.selectedIndex, 0, 'error: still the first (only escapable) track');
    assert.equal(state.status, 'error', 'error: failure state kept');
    assert.equal(state.error, failed.error, 'error: failure message kept verbatim');
    assert.equal(audio.currentTime, 10, 'error: no-op does not rewind the failed track');
    assert.deepEqual(audio.seekWrites, [], 'error: no seek written by the no-op previous');
    assert.equal(audio.src, 'audio/01.m4a', 'error: source unchanged');
    assert.deepEqual(audio.srcHistory, historyBefore, 'error: no reload on no-op previous');
    assert.equal(audio.playCalls, playsBefore, 'error: no autoplay on no-op previous');
    assert.equal(audio.paused, true, 'error: element stays paused');

    player.retry();
    await settle();
    assert.equal(player.getState().selectedIndex, 0, 'error: retry stays on the first track');
    assert.equal(player.getState().status, 'playing', 'error: retry still recovers playback');
    assert.equal(player.getState().error, null, 'error: retry clears the failure');
    assert.equal(audio.src, 'audio/01.m4a', 'error: retry reloads the same canonical source');
  }
  {
    const context = setup(3);
    const { audio, player } = context;
    await blockedAt(context, { index: 0, seconds: 10 });
    const failed = player.getState();
    const playsBefore = audio.playCalls;
    const historyBefore = [...audio.srcHistory];

    player.previous();
    await settle();

    const state = player.getState();
    assert.equal(state.selectedIndex, 0, 'blocked: still the first track');
    assert.equal(state.status, 'blocked', 'blocked: blocked state kept');
    assert.equal(state.error, failed.error, 'blocked: blocked message kept verbatim');
    assert.equal(audio.currentTime, 10, 'blocked: no-op does not rewind the blocked track');
    assert.deepEqual(audio.seekWrites, [], 'blocked: no seek written by the no-op previous');
    assert.equal(audio.src, 'audio/01.m4a', 'blocked: source unchanged');
    assert.deepEqual(audio.srcHistory, historyBefore, 'blocked: no reload on no-op previous');
    assert.equal(audio.playCalls, playsBefore, 'blocked: no autoplay on no-op previous');

    audio.autoResolve = true;
    player.retry();
    await settle();
    assert.equal(player.getState().selectedIndex, 0, 'blocked: retry stays on the first track');
    assert.equal(player.getState().status, 'playing', 'blocked: retry still recovers playback');
    assert.equal(player.getState().error, null, 'blocked: retry clears the blocked failure');
    assert.equal(audio.src, 'audio/01.m4a', 'blocked: retry replays the same source');
    assert.equal(audio.currentTime, 10, 'blocked: retry via beginPlayback keeps the position');
  }
});

test('normal previous preserves the 3s rule for healthy states: >=3s restarts in place (playing stays playing, paused stays paused), <3s switches with autoplay intent', async () => {
  {
    const context = setup(3);
    const { audio, player } = context;
    await playingAt(context, { index: 1, seconds: 3 });
    const playsBefore = audio.playCalls;

    player.previous();
    await settle();

    assert.equal(player.getState().selectedIndex, 1, 'exactly 3s: restarts the current track');
    assert.equal(player.getState().status, 'playing', 'exactly 3s: playing intent preserved');
    assert.equal(player.getState().error, null);
    assert.equal(audio.src, 'audio/02.m4a', 'exactly 3s: same source, no switch');
    assert.equal(audio.currentTime, 0, 'exactly 3s: rewound to 0');
    assert.deepEqual(audio.seekWrites, [0], 'exactly 3s: single in-place seek to 0');
    assert.equal(audio.playCalls, playsBefore, 'exactly 3s: restart does not call play() again');
  }
  {
    const context = setup(3);
    const { audio, player } = context;
    await playingAt(context, { index: 1, seconds: 2.999 });
    const playsBefore = audio.playCalls;

    player.previous();
    await settle();

    assert.equal(player.getState().selectedIndex, 0, 'below 3s: switches to the prior track');
    assert.equal(player.getState().status, 'playing', 'below 3s: healthy playing intent autoplays the prior track');
    assert.equal(audio.src, 'audio/01.m4a');
    assert.equal(audio.currentTime, 0);
    assert.equal(audio.playCalls, playsBefore + 1, 'below 3s: prior track plays exactly once');
  }
  {
    const context = setup(3);
    const { audio, player } = context;
    await playingAt(context, { index: 1, seconds: 10 });
    player.pause();
    await settle();
    assert.equal(player.getState().status, 'paused', 'setup: paused above the threshold');
    const playsBefore = audio.playCalls;

    player.previous();
    await settle();

    assert.equal(player.getState().selectedIndex, 1, 'paused >=3s: restarts the current track');
    assert.equal(player.getState().status, 'paused', 'paused >=3s: paused intent preserved');
    assert.equal(audio.src, 'audio/02.m4a');
    assert.equal(audio.currentTime, 0);
    assert.equal(audio.paused, true);
    assert.equal(audio.playCalls, playsBefore, 'paused >=3s: restart does not play');
  }
});

test('previous from error/blocked below 3s also selects the prior track paused (failure overrides the restart rule at any position)', async () => {
  for (const kind of ['error', 'blocked']) {
    const label = `${kind} below 3s`;
    const context = setup(3);
    const { audio, player } = context;
    await failAt(context, kind, { index: 1, seconds: 2.5 });
    const playsBefore = audio.playCalls;

    player.previous();
    await settle();

    const state = player.getState();
    assert.equal(state.selectedIndex, 0, `${label}: switches to the prior track`);
    assert.equal(state.status, 'paused', `${label}: prior track paused, no autoplay`);
    assert.equal(state.error, null, `${label}: failure cleared`);
    assert.equal(audio.src, 'audio/01.m4a', label);
    assert.equal(audio.paused, true, label);
    assert.equal(audio.playCalls, playsBefore, `${label}: no autoplay`);
    assert.deepEqual(audio.srcHistory, ['audio/02.m4a', 'audio/01.m4a'], label);
  }
});

test('next/previous consistency from failures: next switches paused and clears; next on a failed last track is a no-op and previous then escapes paused', async () => {
  for (const kind of ['error', 'blocked']) {
    const label = `${kind} on a middle track`;
    const context = setup(3);
    const { audio, player } = context;
    await failAt(context, kind, { index: 1, seconds: 10 });
    const playsBefore = audio.playCalls;

    player.next();
    await settle();

    const state = player.getState();
    assert.equal(state.selectedIndex, 2, `${label}: next selects the following track`);
    assert.equal(state.status, 'paused', `${label}: following track paused, mirroring previous-from-failure`);
    assert.equal(state.error, null, `${label}: failure cleared by next`);
    assert.equal(audio.src, 'audio/03.m4a', label);
    assert.equal(audio.paused, true, label);
    assert.equal(audio.playCalls, playsBefore, `${label}: next from failure does not autoplay`);
    assert.deepEqual(audio.srcHistory, ['audio/02.m4a', 'audio/03.m4a'], label);
  }
  for (const kind of ['error', 'blocked']) {
    const label = `${kind} on the last track`;
    const context = setup(3);
    const { audio, player } = context;
    await failAt(context, kind, { index: 2, seconds: 10 });
    const failed = player.getState();
    const playsBefore = audio.playCalls;
    const historyBefore = [...audio.srcHistory];

    player.next();
    await settle();

    let state = player.getState();
    assert.equal(state.selectedIndex, 2, `${label}: next on the last track does not wrap`);
    assert.equal(state.status, failed.status, `${label}: next no-op keeps the failure state`);
    assert.equal(state.error, failed.error, `${label}: next no-op keeps the failure message`);
    assert.equal(audio.currentTime, 10, `${label}: next no-op does not rewind`);
    assert.deepEqual(audio.seekWrites, [], `${label}: next no-op writes no seek`);
    assert.equal(audio.src, 'audio/03.m4a', `${label}: next no-op keeps the source`);
    assert.deepEqual(audio.srcHistory, historyBefore, `${label}: next no-op does not reload`);
    assert.equal(audio.playCalls, playsBefore, `${label}: next no-op does not play`);

    player.previous();
    await settle();

    state = player.getState();
    assert.equal(state.selectedIndex, 1, `${label}: previous escapes the failed last track`);
    assert.equal(state.status, 'paused', `${label}: previous from failure loads paused`);
    assert.equal(state.error, null, `${label}: previous clears the failure`);
    assert.equal(audio.src, 'audio/02.m4a', label);
    assert.equal(audio.playCalls, playsBefore, `${label}: previous from failure does not autoplay`);
  }
});

test('stale pending play rejection and stale playing/error events after previous-from-error cannot restore the obsolete failure', async () => {
  const context = setup(3, { manual: true });
  const { audio, player, changes } = context;

  player.playTrack(1);
  const first = audio.lastUnsettledPlay();
  assert.ok(first, 'expected the initial play() attempt');
  first.resolve();
  await settle();
  assert.equal(player.getState().status, 'playing', 'setup: playing the second track');
  audio.finishLoading(100);
  audio.advanceTime(12);

  player.pause();
  await settle();
  player.play();
  const pending = audio.lastUnsettledPlay();
  assert.ok(pending, 'expected a second, still-pending play() attempt on the same source');
  assert.notEqual(pending, first, 'second attempt is a distinct request');
  assert.equal(pending.src, 'audio/02.m4a');

  // The media error lands while that second attempt is still pending, at
  // a position past the 3s threshold.
  audio.failMedia(4, { keepPlaying: true });
  await settle();
  assert.equal(player.getState().status, 'error', 'setup: media error on the second track');
  assert.equal(audio.currentTime, 12, 'setup: failed past the 3s threshold');

  const playsBefore = audio.playCalls;
  player.previous();
  await settle();
  assert.equal(player.getState().selectedIndex, 0, 'previous escapes to the prior track');
  assert.equal(player.getState().status, 'paused', 'prior track paused');
  assert.equal(player.getState().error, null, 'failure cleared on switch');
  assert.equal(audio.playCalls, playsBefore, 'previous does not autoplay');

  const changesAfterSwitch = changes.length;
  pending.reject(namedError('AbortError'));
  await settle();
  // Stale element events for the abandoned source/attempt: the element's
  // error was cleared by the source switch, and no play intent remains.
  audio.emit('playing');
  audio.emit('error');
  player.sync();
  await settle();

  const state = player.getState();
  assert.equal(state.selectedIndex, 0, 'stale rejection/events do not move the selection back');
  assert.equal(state.status, 'paused', 'stale rejection/events do not change the paused prior track');
  assert.equal(state.error, null, 'stale rejection/events do not restore the obsolete error');
  assert.equal(audio.src, 'audio/01.m4a', 'stale events do not reload the failed source');
  assert.equal(audio.paused, true, 'element stays paused');
  assert.equal(audio.playCalls, playsBefore, 'stale events trigger no new play()');
  assert.deepEqual(audio.srcHistory, ['audio/02.m4a', 'audio/01.m4a'], 'failed source never reloaded');
  assert.equal(
    changes.slice(changesAfterSwitch).some((entry) => entry.status === 'error' || entry.status === 'blocked' || entry.error !== null),
    false,
    'no onChange after the switch resurrects error/blocked',
  );
});

test('stale pending play rejection after previous-from-blocked cannot restore the obsolete blocked state', async () => {
  const context = setup(3, { manual: true });
  const { audio, player, changes } = context;

  player.playTrack(1);
  const first = audio.lastUnsettledPlay();
  assert.ok(first, 'expected the initial play() attempt');
  first.resolve();
  await settle();
  audio.finishLoading(100);
  audio.advanceTime(12);

  player.pause();
  await settle();
  player.play();
  const superseded = audio.lastUnsettledPlay();
  assert.ok(superseded, 'expected a pending play() attempt that will be superseded');

  player.pause();
  await settle();
  assert.equal(player.getState().status, 'paused', 'setup: pause cancels the superseded attempt intent');

  player.play();
  const current = audio.lastUnsettledPlay();
  assert.ok(current, 'expected the current blocked attempt');
  assert.notEqual(current, superseded, 'blocked attempt is a distinct request');
  current.reject(namedError('NotAllowedError'));
  await settle();
  assert.equal(player.getState().status, 'blocked', 'setup: current attempt blocked');
  assert.equal(player.getState().selectedIndex, 1, 'setup: blocked on the second track');
  assert.equal(audio.currentTime, 12, 'setup: blocked past the 3s threshold');

  const playsBefore = audio.playCalls;
  player.previous();
  await settle();
  assert.equal(player.getState().selectedIndex, 0, 'previous escapes the blocked track');
  assert.equal(player.getState().status, 'paused', 'prior track paused');
  assert.equal(player.getState().error, null, 'blocked failure cleared on switch');
  assert.equal(audio.playCalls, playsBefore, 'previous does not autoplay');

  const changesAfterSwitch = changes.length;
  superseded.reject(namedError('AbortError'));
  await settle();
  audio.emit('playing');
  audio.emit('error');
  player.sync();
  await settle();

  const state = player.getState();
  assert.equal(state.selectedIndex, 0, 'stale rejection does not move the selection back');
  assert.equal(state.status, 'paused', 'stale rejection/events keep the prior track paused');
  assert.equal(state.error, null, 'stale rejection/events do not restore the blocked failure');
  assert.equal(audio.src, 'audio/01.m4a', 'element stays on the prior source');
  assert.equal(audio.paused, true, 'element stays paused');
  assert.equal(audio.playCalls, playsBefore, 'stale events trigger no new play()');
  assert.deepEqual(audio.srcHistory, ['audio/02.m4a', 'audio/01.m4a'], 'blocked source never reloaded');
  assert.equal(
    changes.slice(changesAfterSwitch).some((entry) => entry.status === 'error' || entry.status === 'blocked' || entry.error !== null),
    false,
    'no onChange after the switch resurrects error/blocked',
  );
});
