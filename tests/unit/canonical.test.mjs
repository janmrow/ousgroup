// Canonical-source contract (site/player.js after the AAC migration):
// createPlayer({ audio, tracks, onChange }) — no quality parameter, no
// setQuality, no canPlayType/source selection, no format fallback. Each
// track exposes exactly one `src` (audio/NN.m4a). Any startup, codec,
// network or mid-playback failure must surface as a recoverable `error`
// on that same source; only an explicit retry()/play() may load it again.
// FakeAudio deliberately has no canPlayType(), so a probing regression
// fails loudly instead of being masked by a capability matrix.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPlayer } from '../../site/player.js';
import { FakeAudio } from './fake-audio.mjs';

const url = (n) => `audio/${String(n).padStart(2, '0')}.m4a`;

function makeTracks(count = 3) {
  return Array.from({ length: count }, (_, index) => ({ src: url(index + 1) }));
}

function setup({ manual = false } = {}) {
  const audio = new FakeAudio();
  audio.autoResolve = !manual;
  const changes = [];
  const player = createPlayer({
    audio,
    tracks: makeTracks(3),
    onChange: (state) => changes.push({ ...state }),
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

function assertErrorState(player, selectedIndex) {
  const state = player.getState();
  assert.equal(state.selectedIndex, selectedIndex);
  assert.equal(state.status, 'error');
  assert.equal(typeof state.error, 'string');
  assert.ok(state.error.length > 0, 'error must carry a message');
  return state;
}

test('canonical source only: play, next and auto-advance load exactly track.src, nothing else', async () => {
  const { audio, player } = setup();

  assert.equal(typeof audio.canPlayType, 'undefined', 'fake has no probing surface to hide behind');

  player.playTrack(0);
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().selectedIndex, 0);
  assert.equal(audio.src, url(1));
  assert.deepEqual(audio.srcHistory, [url(1)]);

  player.next();
  await flush();
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(audio.src, url(2));
  assert.deepEqual(audio.srcHistory, [url(1), url(2)]);

  // Natural end advances once, to the next canonical .m4a — never to an
  // alternative format of the same or another track.
  audio.finishLoading(90);
  audio.finishTrack();
  await flush();
  assert.equal(player.getState().selectedIndex, 2);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(3));
  assert.deepEqual(audio.srcHistory, [url(1), url(2), url(3)]);
  assert.ok(audio.srcHistory.every((src) => src.endsWith('.m4a')));
});

test('startup NotSupportedError rejection (media codes 4/3/absent/2/1): recoverable error on the same .m4a, no alternative load, explicit retry recovers', async () => {
  for (const code of [4, 3, null, 2, 1]) {
    const label = `media error code=${code}`;
    const { audio, player } = setup({ manual: true });

    player.playTrack(0);
    const request = audio.lastUnsettledPlay();
    assert.ok(request, `${label}: expected a pending play() attempt`);
    assert.equal(request.src, url(1), label);

    // Rejection branch only: set the media error without dispatching
    // 'error', so no event-handler path can mask a missing rejection gate.
    // In the old architecture codes 3/4 (and absent) triggered an MP3
    // fallback here; canonically every code is simply an error.
    audio.error = code === null ? null : { code, message: 'media error' };
    request.reject(namedError('NotSupportedError'));
    await flush();

    assertErrorState(player, 0);
    assert.equal(audio.src, url(1), label);
    assert.deepEqual(audio.srcHistory, [url(1)], `${label}: no alternative-format load`);
    assert.equal(audio.playCalls, 1, `${label}: no automatic second attempt`);

    audio.autoResolve = true;
    player.retry();
    await flush();

    const retried = player.getState();
    assert.equal(retried.selectedIndex, 0, label);
    assert.equal(retried.status, 'playing', label);
    assert.equal(retried.error, null, label);
    assert.equal(audio.src, url(1), `${label}: retry reloads the same canonical source`);
    assert.deepEqual(audio.srcHistory, [url(1), url(1)], `${label}: only the explicit retry reloads`);
  }
});

test('startup media error event (codes 4/3/2/1): recoverable error, no alternative load, late rejection ignored, retry recovers', async () => {
  for (const code of [4, 3, 2, 1]) {
    const label = `media error code=${code}`;
    const { audio, player } = setup({ manual: true });

    player.playTrack(0);
    const request = audio.lastUnsettledPlay();
    assert.ok(request, `${label}: expected a pending play() attempt`);
    assert.equal(request.src, url(1), label);

    audio.failMedia(code);
    await flush();

    assertErrorState(player, 0);
    assert.deepEqual(audio.srcHistory, [url(1)], `${label}: no alternative-format load`);
    assert.equal(audio.playCalls, 1, label);

    // The interrupted attempt rejects late; it must not reload, restart
    // or change the surfaced error.
    request.reject(namedError('NotSupportedError'));
    await flush();
    assertErrorState(player, 0);
    assert.deepEqual(audio.srcHistory, [url(1)], label);
    assert.equal(audio.playCalls, 1, label);

    audio.autoResolve = true;
    player.retry();
    await flush();
    assert.equal(player.getState().status, 'playing', label);
    assert.equal(player.getState().error, null, label);
    assert.equal(audio.src, url(1), label);
  }
});

test('combined startup failure signals: exactly one surfaced error and no retry loop; a failed explicit retry errors again without a third attempt', async () => {
  const { audio, player } = setup({ manual: true });

  player.playTrack(0);
  const first = audio.lastUnsettledPlay();
  assert.ok(first, 'expected a pending play() attempt');
  // Both signals a browser may report for one genuine failure.
  audio.failMedia(4);
  first.reject(namedError('NotSupportedError'));
  await flush();

  assertErrorState(player, 0);
  assert.deepEqual(audio.srcHistory, [url(1)], 'one failure, one load');
  assert.equal(audio.playCalls, 1);

  // Explicit retry is the only way back in — and if it fails too, the
  // player stops again instead of looping.
  player.retry();
  const second = audio.lastUnsettledPlay();
  assert.ok(second && second !== first, 'expected the retry play() attempt');
  assert.equal(second.src, url(1));
  audio.failMedia(2);
  second.reject(namedError('NotSupportedError'));
  await flush();

  assertErrorState(player, 0);
  assert.deepEqual(audio.srcHistory, [url(1), url(1)], 'retry reloads the same source, nothing else');
  assert.equal(audio.playCalls, 2, 'no automatic third attempt');
  assert.equal(audio.lastUnsettledPlay(), undefined, 'no pending attempt left running');

  audio.autoResolve = true;
  player.retry();
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().error, null);
  assert.equal(audio.src, url(1));
});

test('sync() observing a startup media error before its event: error on the same source, queued event and late rejection change nothing', async () => {
  for (const code of [4, 2]) {
    const label = `code=${code}`;
    const { audio, player } = setup({ manual: true });

    player.playTrack(0);
    const request = audio.lastUnsettledPlay();
    assert.ok(request, `${label}: expected a pending play() attempt`);
    assert.equal(player.getState().status, 'loading', label);

    // The error is already observable on the element (pageshow /
    // visibilitychange may run sync() first) but its event is queued.
    // Canonically there is nothing to fall back to: sync() must surface
    // the same recoverable error the event path would.
    audio.error = { code, message: 'media error' };
    player.sync();
    await flush();

    assertErrorState(player, 0);
    assert.deepEqual(audio.srcHistory, [url(1)], label);
    assert.equal(audio.playCalls, 1, label);

    audio.emit('error');
    request.reject(namedError('NotSupportedError'));
    await flush();

    assertErrorState(player, 0);
    assert.deepEqual(audio.srcHistory, [url(1)], `${label}: queued signals must not reload`);
    assert.equal(audio.playCalls, 1, label);
    assert.equal(audio.src, url(1), label);

    audio.autoResolve = true;
    player.retry();
    await flush();
    assert.equal(player.getState().status, 'playing', label);
    assert.equal(audio.src, url(1), label);
  }
});

test('mid-playback media error never silently restarts or switches format (event, sync after native resume, sync after paused progress)', async () => {
  { // Straightforward: playing with progress, then the media error event.
    for (const code of [3, 4]) {
      const { audio, player } = setup();
      player.playTrack(0);
      await flush();
      audio.finishLoading(100);
      audio.advanceTime(30);
      assert.equal(player.getState().status, 'playing');

      audio.failMedia(code);
      await flush();

      assertErrorState(player, 0);
      assert.equal(audio.src, url(1));
      assert.deepEqual(audio.srcHistory, [url(1)], `code=${code}: no restart as another format`);
      assert.equal(audio.playCalls, 1, `code=${code}: no automatic replay`);
    }
  }
  { // Native resume without events, error observed by sync(): playback has
    // begun (position > 0, not paused), so even sync() must not treat this
    // as a fresh startup.
    const { audio, player } = setup({ manual: true });
    player.playTrack(0);
    player.pause(); // loaded paused, manual play still pending
    await flush();
    assert.equal(player.getState().status, 'paused');
    assert.equal(audio.playCalls, 1);

    audio.paused = false;
    audio.currentTime = 12;
    audio.error = { code: 4, message: 'media error' };
    player.sync();
    await flush();

    assertErrorState(player, 0);
    assert.equal(audio.src, url(1));
    assert.deepEqual(audio.srcHistory, [url(1)]);
    assert.equal(audio.playCalls, 1);
  }
  { // Playback advanced natively and paused again without events; sync()
    // observes the error. Position > 0 is the evidence it has started.
    const { audio, player } = setup({ manual: true });
    player.playTrack(0);
    player.pause();
    await flush();
    assert.equal(player.getState().status, 'paused');

    audio.paused = true;
    audio.currentTime = 12;
    audio.error = { code: 3, message: 'media error' };
    player.sync();
    await flush();

    assertErrorState(player, 0);
    assert.equal(audio.src, url(1));
    assert.deepEqual(audio.srcHistory, [url(1)]);
    assert.equal(audio.playCalls, 1);
  }
});

test('paused listener: startup failure does not start playback or load an alternative; explicit play from the error recovers the same .m4a', async () => {
  const { audio, player } = setup({ manual: true });

  player.playTrack(0);
  const request = audio.lastUnsettledPlay();
  assert.ok(request, 'expected a pending play() attempt');
  player.pause(); // listener intent: paused during loading
  await flush();
  assert.equal(player.getState().status, 'paused');
  assert.equal(audio.playCalls, 1);

  audio.failMedia(4);
  await flush();

  // A dead source must not silently stay "paused": the failure surfaces as
  // the recoverable error, with no playback and no second load.
  assertErrorState(player, 0);
  assert.deepEqual(audio.srcHistory, [url(1)]);
  assert.equal(audio.playCalls, 1, 'failure handling must not call play() for a paused listener');
  assert.equal(audio.paused, true);

  // The late rejection of the cancelled attempt is stale.
  request.reject(namedError('AbortError'));
  await flush();
  assertErrorState(player, 0);
  assert.equal(audio.paused, true);

  audio.autoResolve = true;
  player.play();
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().error, null);
  assert.equal(audio.src, url(1));
  assert.equal(player.getState().selectedIndex, 0);
});

test('rapid switching A->B->C: late rejections and stale error/ended events never corrupt the current track', async () => {
  const { audio, player, changes } = setup({ manual: true });

  player.playTrack(0);
  const requestA = audio.playRequests[0];
  player.playTrack(1);
  const requestB = audio.playRequests[1];
  player.playTrack(2);
  const requestC = audio.playRequests[2];
  assert.ok(requestA && requestB && requestC, 'expected three play() attempts');
  assert.deepEqual(audio.srcHistory, [url(1), url(2), url(3)]);

  requestC.resolve();
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().selectedIndex, 2);
  assert.equal(audio.src, url(3));

  // Everything from the superseded attempts arrives late: rejections, a
  // queued media error with no current audio.error, and an 'ended' event
  // while the element is not ended. None may touch track C.
  const changesBefore = changes.length;
  requestA.reject(namedError('AbortError'));
  requestB.reject(namedError('NotSupportedError'));
  assert.equal(audio.error, null);
  audio.emit('error');
  audio.emit('ended');
  await flush();

  const state = player.getState();
  assert.equal(state.selectedIndex, 2);
  assert.equal(state.status, 'playing');
  assert.equal(state.error, null);
  assert.equal(audio.src, url(3));
  assert.deepEqual(audio.srcHistory, [url(1), url(2), url(3)], 'stale signals must not reload');
  assert.equal(audio.playCalls, 3, 'stale signals must not start another attempt');
  assert.equal(audio.paused, false);
  assert.equal(changes.length, changesBefore, 'stale signals must cause no state change');

  // Healthy handling of the current track is unaffected afterwards.
  audio.finishLoading(80);
  audio.advanceTime(12);
  await flush();
  assert.equal(player.getState().status, 'playing');
  assert.equal(player.getState().currentTime, 12);

  // Another rapid switch lands exactly on the last requested track.
  audio.autoResolve = true;
  player.playTrack(0);
  player.playTrack(1);
  await flush();
  await flush();
  assert.equal(player.getState().selectedIndex, 1);
  assert.equal(player.getState().status, 'playing');
  assert.equal(audio.src, url(2));
});
