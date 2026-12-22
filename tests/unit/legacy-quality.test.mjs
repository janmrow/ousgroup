// Legacy-quality isolation at the player/album level. The old
// `ousgroup.quality` preference, the `quality` createPlayer option and
// `setQuality` must have no influence:
// one canonical .m4a source per track, and snapshots carry no
// quality/loadedQuality/actualFormat fields. The localStorage side of the
// same contract is covered end-to-end in tests/e2e/player.cy.js, since
// site/app.js needs a DOM.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { album } from '../../site/album.js';
import { createPlayer } from '../../site/player.js';
import { FakeAudio } from './fake-audio.mjs';

const url = (n) => `audio/${String(n).padStart(2, '0')}.m4a`;
const QUALITY_FIELDS = ['quality', 'loadedQuality', 'actualFormat'];

function assertNoQualityFields(state, label) {
  for (const field of QUALITY_FIELDS) {
    assert.equal(field in state, false, `${label}: snapshot must not expose ${field}`);
  }
}

test('createPlayer ignores a legacy quality option: no setQuality, no quality snapshot fields, canonical .m4a plays', async () => {
  for (const quality of ['bezstratna', 'wysoka', 'nieprawidłowa-wartość', undefined]) {
    const label = `quality=${String(quality)}`;
    const audio = new FakeAudio();
    const changes = [];
    const player = createPlayer({
      audio,
      tracks: [{ src: url(1) }, { src: url(2) }],
      onChange: (state) => changes.push({ ...state }),
      ...(quality === undefined ? {} : { quality }),
    });

    assert.equal(typeof player.setQuality, 'undefined', `${label}: setQuality must not exist`);
    assertNoQualityFields(player.getState(), `${label} idle`);

    player.playTrack(0);
    // FakeAudio auto-resolves on microtasks; drain them deterministically
    // (no timers) until the play() handler has run.
    for (let i = 0; i < 5; i += 1) await Promise.resolve();

    const playing = player.getState();
    assert.equal(playing.status, 'playing', label);
    assertNoQualityFields(playing, `${label} playing`);
    assert.equal(audio.src, url(1), `${label}: legacy preference must not change the source`);
    assert.deepEqual(audio.srcHistory, [url(1)], label);
    for (const change of changes) assertNoQualityFields(change, `${label} onChange`);
  }
});

test('legacy quality option does not resurrect fallback on failure: error snapshots stay quality-free and the source stays .m4a', async () => {
  const audio = new FakeAudio();
  audio.autoResolve = false;
  const changes = [];
  const player = createPlayer({
    audio,
    tracks: [{ src: url(1) }, { src: url(2) }],
    onChange: (state) => changes.push({ ...state }),
    quality: 'bezstratna',
  });

  player.playTrack(0);
  audio.failMedia(4);
  await Promise.resolve();

  const state = player.getState();
  assert.equal(state.status, 'error');
  assertNoQualityFields(state, 'error');
  assert.equal(audio.src, url(1));
  assert.deepEqual(audio.srcHistory, [url(1)], 'no alternative-format load');
  for (const change of changes) assertNoQualityFields(change, 'onChange through error');
});

test('album tracks expose one canonical src each and no sources map', () => {
  assert.equal(album.tracks.length, 10);
  album.tracks.forEach((track, index) => {
    const stem = String(index + 1).padStart(2, '0');
    assert.equal(track.number, index + 1);
    assert.equal(track.src, `audio/${stem}.m4a`, `track ${stem}: canonical src`);
    assert.equal(track.sources, undefined, `track ${stem}: no sources map`);
    assert.doesNotMatch(track.src, /\.(mp3|ogg|flac|wav|opus)$/i, `track ${stem}: no legacy extension`);
  });
});
