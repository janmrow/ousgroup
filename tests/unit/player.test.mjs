import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPlayer } from '../../site/player.js';
import { FakeAudio } from './fake-audio.mjs';

function makeTracks(count = 3) {
  return Array.from({ length: count }, (_, index) => ({
    src: `/ousgroup/audio/${String(index + 1).padStart(2, '0')}.mp3`,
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

// Manually driven play() attempts may return a rejecting promise;
// the test deliberately does not consume it, so it must not become an unhandled rejection.
function ignore(result) {
  Promise.resolve(result).catch(() => {});
}

async function reachEndedLast(count = 3) {
  const context = setup(count);
  context.player.playTrack(count - 1);
  await settle();
  context.audio.finishLoading(80);
  context.audio.advanceTime(79);
  context.audio.finishTrack();
  await settle();
  assert.equal(context.player.getState().status, 'ended');
  return context;
}

test('initially nothing plays, src unset, zero play() calls', async () => {
  const { audio, player } = setup(10);
  const state = player.getState();
  assert.equal(state.selectedIndex, 0);
  assert.equal(state.status, 'idle');
  assert.equal(state.currentTime, 0);
  assert.equal(state.duration, null);
  assert.equal(state.canSeek, false);
  assert.equal(state.canNext, true);
  assert.equal(state.error, null);
  assert.equal(audio.src, '');
  assert.equal(audio.playCalls, 0);

  // onChange is optional.
  const loneAudio = new FakeAudio();
  const lonePlayer = createPlayer({ audio: loneAudio, tracks: makeTracks(2) });
  lonePlayer.playTrack(0);
  await settle();
  assert.equal(lonePlayer.getState().status, 'playing');
});

test('play plays the selected track; pause and resume keep the position; playTrack restarts from 0', async () => {
  const { audio, player } = setup();

  player.play();
  await settle();
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, '/ousgroup/audio/01.mp3');
  assert.equal(audio.paused, false);

  audio.finishLoading(120);
  audio.advanceTime(25);

  player.toggle();
  await settle();
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.paused, true);
  assert.equal(audio.currentTime, 25);

  player.toggle();
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.currentTime, 25);
  assert.equal(audio.src, '/ousgroup/audio/01.mp3');

  player.playTrack(0);
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.currentTime, 0);
});

test('activateTrack: another track plays from the beginning, the current one toggles play/pause', async () => {
  const { audio, player } = setup();

  player.playTrack(0);
  await settle();
  audio.finishLoading(100);
  audio.advanceTime(30);

  player.activateTrack(2);
  await settle();
  assert.equal(player.getState().selectedIndex, 2);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, '/ousgroup/audio/03.mp3');
  assert.equal(audio.currentTime, 0);

  audio.advanceTime(20);
  player.activateTrack(2);
  await settle();
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.paused, true);
  assert.equal(audio.currentTime, 20);

  player.activateTrack(2);
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.currentTime, 20);
});

test('previous: at exactly 3 s it restarts the current track, below 3 s it selects the previous one, on the first track it returns to 0', async () => {
  {
    const { audio, player } = setup();
    player.playTrack(1);
    await settle();
    audio.finishLoading(100);
    audio.advanceTime(3);
    player.previous();
    await settle();
    assert.equal(player.getState().selectedIndex, 1);
    assert.equal(player.getState().status, 'playing');
    assert.equal(audio.src, '/ousgroup/audio/02.mp3');
    assert.equal(audio.currentTime, 0);
  }
  {
    const { audio, player } = setup();
    player.playTrack(1);
    await settle();
    audio.finishLoading(100);
    audio.advanceTime(2.999);
    player.previous();
    await settle();
    assert.equal(player.getState().selectedIndex, 0);
    assert.equal(player.getState().status, 'playing');
    assert.equal(audio.src, '/ousgroup/audio/01.mp3');
    assert.equal(audio.currentTime, 0);
  }
  {
    const { audio, player } = setup();
    player.playTrack(0);
    await settle();
    audio.finishLoading(100);
    audio.advanceTime(1.5);
    player.previous();
    await settle();
    assert.equal(player.getState().selectedIndex, 0);
    assert.equal(player.getState().status, 'playing');
    assert.equal(audio.currentTime, 0);
  }
});

test('next/previous while paused load another track without play(); next on the last track is a no-op', async () => {
  const { audio, player } = setup();

  player.playTrack(0);
  await settle();
  player.pause();
  await settle();
  assert.equal(player.getState().status, 'paused');
  const playsBefore = audio.playCalls;

  player.next();
  await settle();
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.src, '/ousgroup/audio/02.mp3');
  assert.equal(audio.paused, true);
  assert.equal(audio.playCalls, playsBefore);
  assert.equal(player.getState().canNext, true);

  player.previous();
  await settle();
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.src, '/ousgroup/audio/01.mp3');
  assert.equal(audio.paused, true);
  assert.equal(audio.playCalls, playsBefore);

  player.next();
  await settle();
  player.next();
  await settle();
  assert.equal(player.getState().selectedIndex, 2);
  assert.equal(player.getState().canNext, false);

  player.next();
  await settle();
  assert.equal(player.getState().selectedIndex, 2);
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.src, '/ousgroup/audio/03.mp3');
  assert.equal(audio.playCalls, playsBefore);
});

test('natural end advances exactly once to the next track', async () => {
  const { audio, player } = setup();

  player.playTrack(0);
  await settle();
  // Several earlier toggles would expose an 'ended' listener being added
  // on every change: one end must produce exactly one advance.
  player.toggle();
  await settle();
  player.toggle();
  await settle();
  player.playTrack(0);
  await settle();

  audio.finishLoading(90);
  audio.finishTrack();
  await settle();

  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, '/ousgroup/audio/02.mp3');
  assert.equal(
    audio.playRequests.filter((request) => request.src === '/ousgroup/audio/02.mp3').length,
    1,
  );

  await settle();
  assert.equal(player.getState().selectedIndex, 1);
});

test('end of album: ended without wrapping; play/toggle restart from track 01; activateTrack in ended plays the indicated track', async () => {
  {
    const { audio, player } = await reachEndedLast(3);
    const ended = player.getState();
    assert.equal(ended.selectedIndex, 2);
    assert.equal(ended.status, 'ended');
    assert.equal(ended.canNext, false);
    assert.equal(ended.error, null);
    assert.equal(audio.paused, true);

    player.play();
    await settle();
    assert.equal(player.getState().selectedIndex, 0);
    assert.equal(player.getState().status, 'playing');
    assert.equal(audio.src, '/ousgroup/audio/01.mp3');
    assert.equal(audio.currentTime, 0);
  }
  {
    const { audio, player } = await reachEndedLast(3);
    player.toggle();
    await settle();
    assert.equal(player.getState().selectedIndex, 0);
    assert.equal(player.getState().status, 'playing');
    assert.equal(audio.src, '/ousgroup/audio/01.mp3');
  }
  {
    const { audio, player } = await reachEndedLast(3);
    player.activateTrack(0);
    await settle();
    assert.equal(player.getState().selectedIndex, 0);
    assert.equal(player.getState().status, 'playing');
    assert.equal(audio.src, '/ousgroup/audio/01.mp3');
  }
  {
    // Contract example: activateTrack(9) in the ended state plays track 10,
    // rather than treating the click as toggling the whole album.
    const { audio, player } = await reachEndedLast(10);
    player.activateTrack(9);
    await settle();
    assert.equal(player.getState().selectedIndex, 9);
    assert.equal(player.getState().status, 'playing');
    assert.equal(audio.src, '/ousgroup/audio/10.mp3');
    assert.equal(audio.currentTime, 0);
  }
});

test('previous in ended at position >= 3 s returns to 0 and stays paused', async () => {
  const { audio, player } = await reachEndedLast(3);
  const playsBefore = audio.playCalls;

  player.previous();
  await settle();

  assert.equal(player.getState().selectedIndex, 2);
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.src, '/ousgroup/audio/03.mp3');
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.paused, true);
  assert.equal(audio.playCalls, playsBefore);
});

test('late AbortError for A after B started: B keeps playing, B pause works, no A error', async () => {
  const { audio, player, changes } = setup(3, { manual: true });

  ignore(player.playTrack(0));
  const requestA = audio.playRequests[0];
  ignore(player.playTrack(1));
  const requestB = audio.playRequests[1];
  assert.ok(requestA, 'expected a play() attempt for A');
  assert.ok(requestB, 'expected a play() attempt for B');

  requestB.resolve();
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().selectedIndex, 1);

  requestA.reject(namedError('AbortError'));
  await settle();

  const state = player.getState();
  assert.equal(state.selectedIndex, 1);
  assert.equal(state.status, 'playing');
  assert.equal(state.error, null);
  assert.equal(audio.src, '/ousgroup/audio/02.mp3');
  assert.equal(audio.paused, false);
  assert.equal(changes.some((entry) => entry.status === 'error'), false);

  ignore(player.toggle());
  await settle();
  assert.equal(player.getState().status, 'paused');
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().error, null);
  assert.equal(audio.paused, true);
});

test('rejection of the current attempt B yields an error with a message, and retry plays B', async () => {
  const { audio, player } = setup(3, { manual: true });

  ignore(player.playTrack(1));
  const request = audio.lastUnsettledPlay();
  assert.ok(request, 'expected a pending play() attempt');
  assert.equal(request.src, '/ousgroup/audio/02.mp3');

  request.reject(namedError('NotSupportedError'));
  await settle();

  const failed = player.getState();
  assert.equal(failed.selectedIndex, 1);
  assert.equal(failed.status, 'error');
  assert.equal(typeof failed.error, 'string');
  assert.ok(failed.error.length > 0);

  audio.autoResolve = true;
  ignore(player.retry());
  await settle();

  const retried = player.getState();
  assert.equal(retried.selectedIndex, 1);
  assert.equal(retried.status, 'playing');
  assert.equal(retried.error, null);
  assert.equal(audio.src, '/ousgroup/audio/02.mp3');
});

test('AbortError of the current attempt while the intent to play is still active is not ignored', async () => {
  const { audio, player } = setup(3, { manual: true });

  ignore(player.playTrack(0));
  assert.ok(['loading', 'buffering'].includes(player.getState().status));

  const request = audio.lastUnsettledPlay();
  assert.ok(request, 'expected a pending play() attempt');
  request.reject(namedError('AbortError'));
  await settle();

  const state = player.getState();
  assert.equal(state.status, 'error');
  assert.equal(typeof state.error, 'string');
  assert.ok(state.error.length > 0);
});

test('play/pause/play on the same source: a late AbortError from the first attempt does not poison the second', async () => {
  const { audio, player } = setup(3, { manual: true });

  ignore(player.playTrack(0));
  const first = audio.playRequests[0];
  assert.ok(first, 'expected a first play() attempt');

  ignore(player.pause());
  await settle();
  assert.equal(player.getState().status, 'paused');
  assert.equal(player.getState().error, null);

  ignore(player.play());
  const second = audio.lastUnsettledPlay();
  assert.ok(second, 'expected a second play() attempt');
  assert.notEqual(second, first);
  assert.equal(second.src, first.src);

  first.reject(namedError('AbortError'));
  await settle();

  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(player.getState().error, null);
  assert.ok(['loading', 'buffering'].includes(player.getState().status));
  assert.equal(audio.src, '/ousgroup/audio/01.mp3');

  second.resolve();
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().error, null);
});

test('pause during loading cancels the attempt: a late AbortError leaves paused without an error', async () => {
  const { audio, player } = setup(3, { manual: true });

  ignore(player.playTrack(1));
  const request = audio.lastUnsettledPlay();
  assert.ok(request, 'expected a pending play() attempt');

  audio.stall();
  ignore(player.pause());
  request.reject(namedError('AbortError'));
  await settle();

  const state = player.getState();
  assert.equal(state.selectedIndex, 1);
  assert.equal(state.status, 'paused');
  assert.equal(state.error, null);
  assert.equal(audio.src, '/ousgroup/audio/02.mp3');
  assert.equal(audio.paused, true);
});

test('NotAllowedError yields blocked, and a subsequent gesture play resumes playback', async () => {
  const { audio, player } = setup(3, { manual: true });

  ignore(player.playTrack(0));
  const request = audio.lastUnsettledPlay();
  assert.ok(request, 'expected a pending play() attempt');
  request.reject(namedError('NotAllowedError'));
  await settle();

  const blocked = player.getState();
  assert.equal(blocked.status, 'blocked');
  assert.equal(typeof blocked.error, 'string');
  assert.ok(blocked.error.length > 0);

  audio.autoResolve = true;
  ignore(player.play());
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().error, null);
});

test('seek: without a finite duration it does not move the position, with one it clamps the range', async () => {
  const { audio, player } = setup();

  player.playTrack(0);
  await settle();

  player.seek(30);
  await settle();
  assert.equal(audio.currentTime, 0);
  assert.equal(player.getState().duration, null);
  assert.equal(player.getState().canSeek, false);

  audio.duration = Infinity;
  player.sync();
  assert.equal(player.getState().duration, null);
  assert.equal(player.getState().canSeek, false);
  player.seek(30);
  assert.equal(audio.currentTime, 0);

  audio.duration = 0;
  player.sync();
  assert.equal(player.getState().canSeek, false);
  player.seek(30);
  assert.equal(audio.currentTime, 0);

  audio.finishLoading(100);
  assert.equal(player.getState().duration, 100);
  assert.equal(player.getState().canSeek, true);

  player.seek(150);
  assert.equal(audio.currentTime, 100);

  player.seek(-5);
  assert.equal(audio.currentTime, 0);

  player.seek(42.5);
  assert.equal(audio.currentTime, 42.5);

  player.seek(NaN);
  assert.equal(audio.currentTime, 42.5);

  audio.advanceTime(audio.currentTime);
  assert.equal(player.getState().currentTime, 42.5);
});

test('media error: error status with a message; retry and freely choosing another track recover playback', async () => {
  const { audio, player } = setup();

  player.playTrack(1);
  await settle();
  audio.finishLoading(60);

  audio.failMedia(4);
  await settle();
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().status, 'error');
  assert.equal(typeof player.getState().error, 'string');
  assert.ok(player.getState().error.length > 0);

  ignore(player.retry());
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().error, null);
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(audio.src, '/ousgroup/audio/02.mp3');

  audio.failMedia(2);
  await settle();
  assert.equal(player.getState().status, 'error');

  player.playTrack(0);
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().error, null);
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(audio.src, '/ousgroup/audio/01.mp3');
});

test('sync after returning from the background reconciles position, duration and external pause', async () => {
  const { audio, player } = setup();

  player.playTrack(0);
  await settle();

  // Deliberately without events: sync() must read the truth from the element.
  audio.currentTime = 77;
  audio.duration = 200;
  player.sync();
  assert.equal(player.getState().currentTime, 77);
  assert.equal(player.getState().duration, 200);
  assert.equal(player.getState().canSeek, true);

  audio.paused = true;
  player.sync();
  assert.equal(player.getState().status, 'paused');

  audio.paused = false;
  player.sync();
  assert.equal(player.getState().status, 'playing');
});

test('timeupdate updates getState and reaches onChange', async () => {
  const { audio, player, changes } = setup();

  player.playTrack(0);
  await settle();
  assert.ok(changes.length > 0, 'onChange should have been called on the state change');
  assert.equal(changes.at(-1).status, 'playing');

  audio.finishLoading(120);
  audio.advanceTime(12.5);
  await settle();

  assert.equal(player.getState().currentTime, 12.5);
  assert.equal(player.getState().duration, 120);
  assert.ok(changes.some((entry) => entry.currentTime === 12.5 && entry.duration === 120));
});

test('destroy detaches handlers: ended after destroy does not advance to the next track', async () => {
  const { audio, player } = setup();

  player.playTrack(0);
  await settle();
  audio.finishLoading(50);
  const before = player.getState();

  player.destroy();
  audio.finishTrack();
  audio.advanceTime(10);
  await settle();

  assert.equal(player.getState().selectedIndex, before.selectedIndex);
  assert.equal(player.getState().currentTime, before.currentTime);
  assert.equal(audio.src, '/ousgroup/audio/01.mp3');
  assert.equal(
    audio.playRequests.filter((request) => request.src === '/ousgroup/audio/02.mp3').length,
    0,
  );
});

test('seek intent/bounds: one bounded write per seek call, latest wins, no reload or extra play(), paused/buffering intent and near-end pause preserved', async () => {
  const { audio, player } = setup();

  player.playTrack(0);
  await settle();
  audio.finishLoading(120);
  audio.advanceTime(25);
  player.pause();
  await settle();
  assert.equal(player.getState().status, 'paused');

  // Count only JS seek assignments from here; simulated playback above must
  // not appear (advanceTime uses the backing field, not the setter).
  audio.seekWrites.length = 0;
  const playsBefore = audio.playCalls;
  const loadsBefore = audio.loadCalls;
  const historyBefore = [...audio.srcHistory];

  player.seek(60);
  assert.deepEqual(audio.seekWrites, [60]);
  assert.equal(audio.currentTime, 60);
  assert.equal(player.getState().status, 'paused', 'seek while paused stays paused');
  assert.equal(audio.paused, true);

  player.seek(150);
  player.seek(-5);
  player.seek(42.5);
  assert.deepEqual(audio.seekWrites, [60, 120, 0, 42.5], 'clamped writes, latest valid target last');
  assert.equal(audio.currentTime, 42.5);
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.playCalls, playsBefore, 'seek must not call play() again');
  assert.equal(audio.loadCalls, loadsBefore, 'seek must not reload the source');
  assert.deepEqual(audio.srcHistory, historyBefore);

  player.seek(NaN);
  player.seek(Infinity);
  assert.deepEqual(audio.seekWrites, [60, 120, 0, 42.5], 'non-finite seeks write nothing');
  assert.equal(audio.currentTime, 42.5);

  // Buffering: intent to play survives a seek; no restart/reload.
  player.play();
  await settle();
  assert.equal(player.getState().status, 'playing');
  audio.stall();
  assert.equal(player.getState().status, 'buffering');
  const playsBeforeBufferingSeek = audio.playCalls;
  player.seek(50);
  assert.equal(audio.seekWrites.at(-1), 50);
  assert.equal(player.getState().status, 'buffering', 'seek during buffering keeps buffering intent');
  assert.equal(audio.playCalls, playsBeforeBufferingSeek);
  assert.deepEqual(audio.srcHistory, historyBefore);
  audio.emit('playing');
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().currentTime, 50);

  // Near-end seek while paused: no ended/advance, no stale error; resuming
  // then reaching the end advances exactly once (existing ended coverage).
  player.pause();
  await settle();
  player.seek(119.5);
  assert.equal(audio.seekWrites.at(-1), 119.5);
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(player.getState().status, 'paused');
  assert.equal(player.getState().error, null);
  assert.deepEqual(audio.srcHistory, historyBefore);

  player.play();
  await settle();
  assert.equal(player.getState().status, 'playing');
  audio.finishTrack();
  await settle();
  assert.equal(player.getState().selectedIndex, 1, 'near-end resume advances exactly once');
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, '/ousgroup/audio/02.mp3');
});

test('seek near-boundary: targets <0.25s apart each write (End-like 119.8→120, 42.5→42.6), exact repeats are no-ops, Home writes 0, paused intent kept', async () => {
  const { audio, player } = setup();

  player.playTrack(0);
  await settle();
  audio.finishLoading(120);
  audio.advanceTime(119.8);
  player.pause();
  await settle();
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.currentTime, 119.8);

  audio.seekWrites.length = 0;
  const playsBefore = audio.playCalls;
  const historyBefore = [...audio.srcHistory];

  // End-like step from 119.8: only 0.2s away, within the old 0.25s
  // dead-band that dropped it. Must write/clamp to the duration, stay
  // paused on the same track with no error.
  player.seek(120);
  assert.deepEqual(audio.seekWrites, [120], '0.2s step to the duration must not be dropped');
  assert.equal(audio.currentTime, 120);
  assert.equal(player.getState().status, 'paused');
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(player.getState().error, null);

  // Exact same-position repeat: suppressed, no extra write.
  player.seek(120);
  assert.deepEqual(audio.seekWrites, [120], 'exact repeat of the current position writes nothing');
  assert.equal(audio.currentTime, 120);

  // Home-like step back to 0 writes, still paused on the same track.
  player.seek(0);
  assert.deepEqual(audio.seekWrites, [120, 0]);
  assert.equal(audio.currentTime, 0);
  assert.equal(player.getState().status, 'paused');
  assert.equal(player.getState().selectedIndex, 0);

  // Mid-track steps 0.1s apart each write; the exact repeat does not.
  player.seek(42.5);
  player.seek(42.6);
  assert.deepEqual(audio.seekWrites, [120, 0, 42.5, 42.6], '42.5→42.6 (0.1s apart) must not be dropped');
  assert.equal(audio.currentTime, 42.6);
  player.seek(42.6);
  assert.deepEqual(audio.seekWrites, [120, 0, 42.5, 42.6], 'exact 42.6 repeat writes nothing');
  assert.equal(audio.currentTime, 42.6);

  assert.equal(player.getState().status, 'paused', 'near-boundary seeks keep the paused intent');
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(player.getState().error, null);
  assert.equal(audio.playCalls, playsBefore, 'near-boundary seeks must not call play()');
  assert.deepEqual(audio.srcHistory, historyBefore, 'near-boundary seeks must not reload the source');
});
