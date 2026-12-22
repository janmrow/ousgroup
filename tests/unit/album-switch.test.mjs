// player.selectAlbum album switching: synchronous idle reset that stops the
// old album, clears its source without loading a new one, preserves volume,
// and guards every stale signal (late play() settlement, loadedmetadata,
// timeupdate, seeked, media error) from the previous album. Within-album
// progression must stay inside the newly selected album's track list.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPlayer } from '../../site/player.js';
import { FakeAudio } from './fake-audio.mjs';

function albumTracks(prefix, count) {
  return Array.from({ length: count }, (_, index) => ({
    src: `https://example.test/${prefix}/audio/${String(index + 1).padStart(2, '0')}.m4a`,
  }));
}

const A = albumTracks('album-a', 3);
const B = albumTracks('album-b', 2);
const C = albumTracks('album-c', 4);

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function namedError(name) {
  const error = new Error(name);
  error.name = name;
  return error;
}

function setup({ manual = false } = {}) {
  const audio = new FakeAudio();
  audio.autoResolve = !manual;
  const changes = [];
  const player = createPlayer({
    audio,
    tracks: A,
    onChange: (state) => changes.push({ ...state }),
  });
  return { audio, player, changes };
}

function assertIdle(player, { canNext }) {
  const state = player.getState();
  assert.equal(state.status, 'idle');
  assert.equal(state.selectedIndex, 0);
  assert.equal(state.currentTime, 0);
  assert.equal(state.duration, null);
  assert.equal(state.canSeek, false);
  assert.equal(state.canNext, canNext);
  assert.equal(state.error, null);
  return state;
}

test('selectAlbum validation: non-array/empty track lists throw and leave the current album untouched', async () => {
  const { audio, player } = setup();
  player.playTrack(0);
  await settle();
  assert.equal(player.getState().status, 'playing');

  for (const bad of [undefined, null, [], 'album-b', 42, {}]) {
    assert.throws(() => player.selectAlbum(bad), /non-empty track list/, String(bad));
  }
  assert.equal(player.getState().status, 'playing', 'failed validation must not disturb playback');
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(audio.src, A[0].src);
  assert.equal(audio.paused, false);
});

test('FakeAudio removeAttribute/load: clearing src empties src and currentSrc without recording a new source load', async () => {
  const { audio, player } = setup();
  player.playTrack(1);
  await settle();
  const historyBefore = [...audio.srcHistory];
  const loadsBefore = audio.loadCalls;

  audio.removeAttribute('src');
  assert.equal(audio.src, '');
  assert.equal(audio.currentSrc, '');
  assert.equal(audio.getAttribute('src'), null);
  assert.deepEqual(audio.srcHistory, historyBefore, 'clearing records no new source');
  audio.load();
  assert.equal(audio.loadCalls, loadsBefore + 1);
  assert.equal(audio.currentSrc, '');
  assert.deepEqual(audio.srcHistory, historyBefore);
});

test('selectAlbum while playing: stops audio, clears old source, resets idle/0 without a new load or autoplay, preserves volume', async () => {
  const { audio, player, changes } = setup();
  audio.volume = 0.37;

  player.playTrack(2);
  await settle();
  audio.finishLoading(180);
  audio.advanceTime(42);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.paused, false);

  const historyBefore = [...audio.srcHistory];
  const playsBefore = audio.playCalls;
  const pausesBefore = audio.pauseCalls;
  const loadsBefore = audio.loadCalls;

  player.selectAlbum(B);

  assertIdle(player, { canNext: true });
  assert.equal(audio.paused, true, 'old album stopped');
  assert.ok(audio.pauseCalls > pausesBefore, 'pause() requested on the element');
  assert.equal(audio.src, '', 'old source cleared');
  assert.equal(audio.currentSrc, '', 'currentSrc cleared');
  assert.deepEqual(audio.removedAttributes, ['src']);
  assert.equal(audio.loadCalls, loadsBefore + 1, 'one clearing load() for the emptied element');
  assert.deepEqual(audio.srcHistory, historyBefore, 'switching loads no new source');
  assert.equal(audio.playCalls, playsBefore, 'no autoplay on switch');
  assert.equal(audio.volume, 0.37, 'volume preserved across the switch');
  assert.equal(changes.at(-1).status, 'idle', 'onChange emitted the synchronous idle reset');
  assert.equal(changes.at(-1).selectedIndex, 0);

  await settle();
  assertIdle(player, { canNext: true });
  assert.equal(audio.playCalls, playsBefore, 'still no autoplay after settling');
});

test('selectAlbum while paused with a loaded source also clears the source and returns to idle', async () => {
  const { audio, player } = setup();
  player.playTrack(1);
  await settle();
  audio.finishLoading(90);
  player.pause();
  await settle();
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.src, A[1].src);

  player.selectAlbum(B);
  assertIdle(player, { canNext: true });
  assert.equal(audio.src, '');
  assert.equal(audio.currentSrc, '');
});

test('stale events after a switch are ignored: loadedmetadata/timeupdate/seeked/error/ended/playing from the old album change nothing', async () => {
  const { audio, player, changes } = setup();
  player.playTrack(0);
  await settle();
  audio.finishLoading(100);
  audio.advanceTime(10);
  player.selectAlbum(B);
  const changesAfterSwitch = changes.length;
  const playsBefore = audio.playCalls;

  audio.finishLoading(999);
  audio.advanceTime(55);
  audio.emit('seeked');
  audio.failMedia(4);
  audio.emit('playing');
  audio.stall();
  audio.finishTrack();
  await settle();

  assertIdle(player, { canNext: true });
  assert.equal(audio.src, '', 'stale signals must not reload a source');
  assert.equal(audio.playCalls, playsBefore);
  assert.equal(changes.length, changesAfterSwitch, 'stale signals produce no state emission');
});

test('a late play() resolution from the old album is guarded; the new album still plays normally afterwards', async () => {
  const { audio, player } = setup({ manual: true });

  player.playTrack(0);
  const stale = audio.lastUnsettledPlay();
  assert.ok(stale, 'expected a pending play() for album A');
  assert.equal(stale.src, A[0].src);

  player.selectAlbum(B);
  assertIdle(player, { canNext: true });

  // The superseded attempt resolves late (its src no longer matches the
  // cleared element, and the player token has moved on).
  stale.resolve();
  await settle();
  assertIdle(player, { canNext: true });
  assert.equal(audio.paused, true);
  assert.equal(audio.src, '');

  // Starting the new album and then resolving a stale attempt must not
  // prematurely complete the new attempt either.
  player.playTrack(0);
  const fresh = audio.lastUnsettledPlay();
  assert.ok(fresh && fresh !== stale, 'expected a pending play() for album B');
  assert.equal(fresh.src, B[0].src);
  stale.resolve();
  await settle();
  assert.equal(player.getState().status, 'loading', 'fresh attempt still pending');

  fresh.resolve();
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(audio.src, B[0].src);
});

test('late play() rejections from the old album (AbortError and NotAllowedError) surface no error/blocked in the new album', async () => {
  for (const name of ['AbortError', 'NotAllowedError', 'NotSupportedError']) {
    const { audio, player, changes } = setup({ manual: true });
    player.playTrack(1);
    const stale = audio.lastUnsettledPlay();
    assert.ok(stale, `${name}: expected a pending play()`);
    player.selectAlbum(B);
    const changesAfterSwitch = changes.length;

    stale.reject(namedError(name));
    await settle();

    assertIdle(player, { canNext: true });
    assert.equal(
      changes.slice(changesAfterSwitch).some((entry) => entry.status === 'error' || entry.status === 'blocked'),
      false,
      `${name}: no error/blocked emission after switch`,
    );
  }
});

test('progression after a switch stays inside the new album: next/auto-advance/end/replay never cross into the old album', async () => {
  const { audio, player } = setup();
  player.playTrack(2);
  await settle();
  player.selectAlbum(B);

  // Idle next/previous move the selection without loading or playing.
  const playsBefore = audio.playCalls;
  player.next();
  await settle();
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().status, 'idle');
  assert.equal(audio.src, '');
  assert.equal(audio.playCalls, playsBefore);
  player.next();
  assert.equal(player.getState().selectedIndex, 1, 'next at the new album boundary is a no-op');
  assert.equal(player.getState().canNext, false);
  player.previous();
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(audio.playCalls, playsBefore);

  // Play, then natural end advances within B only.
  player.activateTrack(0);
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, B[0].src);
  audio.finishLoading(60);
  audio.finishTrack();
  await settle();
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(audio.src, B[1].src);

  // End of B: ended without wrapping into A or back to B track 1 implicitly.
  audio.finishLoading(70);
  audio.finishTrack();
  await settle();
  assert.equal(player.getState().status, 'ended');
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().canNext, false);

  // Replay restarts the new album from its track 1.
  player.play();
  await settle();
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, B[0].src);
});

test('activateTrack and seek policy after a switch operate on the new album only', async () => {
  const { audio, player } = setup();
  player.selectAlbum(B);
  player.activateTrack(1);
  await settle();
  assert.equal(audio.src, B[1].src);
  assert.equal(player.getState().status, 'playing');

  // No finite duration yet: seek is inert and cannot touch the old album.
  player.seek(30);
  assert.equal(audio.currentTime, 0);

  audio.finishLoading(50);
  player.seek(20);
  assert.equal(audio.currentTime, 20);
  assert.equal(player.getState().selectedIndex, 1);

  // Selecting another album invalidates the seekable state entirely.
  player.selectAlbum(A);
  assertIdle(player, { canNext: true });
  player.seek(10);
  assert.equal(audio.currentTime, 0, 'seek after switch cannot move the cleared element');
});

test('rapid switches A->B->C->B: only the final album is active and playable', async () => {
  const { audio, player } = setup();
  player.playTrack(0);
  await settle();
  assert.equal(player.getState().status, 'playing');

  player.selectAlbum(B);
  player.selectAlbum(C);
  player.selectAlbum(B);
  assertIdle(player, { canNext: true });
  assert.equal(audio.src, '');
  assert.equal(audio.paused, true);

  player.playTrack(1);
  await settle();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(audio.src, B[1].src, 'final stable album/track wins');
  assert.ok(
    audio.srcHistory.every((src) => src === A[0].src || src === B[1].src),
    'no track from the intermediate album C was ever loaded',
  );
});

test('switching from an error/blocked state clears the error and lands idle in the new album', async () => {
  const { audio, player } = setup({ manual: true });
  player.playTrack(0);
  const pending = audio.lastUnsettledPlay();
  assert.ok(pending);
  pending.reject(namedError('NotAllowedError'));
  await settle();
  assert.equal(player.getState().status, 'blocked');

  player.selectAlbum(B);
  assertIdle(player, { canNext: true });

  const second = setup();
  second.player.playTrack(0);
  await settle();
  second.audio.failMedia(2);
  await settle();
  assert.equal(second.player.getState().status, 'error');
  second.player.selectAlbum(C);
  assertIdle(second.player, { canNext: true });
  assert.equal(second.audio.src, '');
});
