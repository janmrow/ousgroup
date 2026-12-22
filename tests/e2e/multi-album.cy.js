// Multi-album contract (site/catalog.json + per-album manifests):
// - boot fetches catalog and ALL album manifests; >1 album shows the native
//   picker (#album-select[data-album-select] in [data-album-picker], label
//   "Wybierz album", options `${artist} – ${title}${year ? ' · '+year : ''}`),
//   a single album hides it.
// - switching is synchronous (manifests preloaded): it stops the old album,
//   clears its source, lands idle/0 with no autoplay and no audio fetch,
//   preserves volume, and updates header/cover/tracklist/credits/meta and
//   Media Session. Playback, seek, progression and boundaries then stay
//   inside the newly selected album.
// - catalog/manifest boot failures hide the layout and disable transport
//   with the exact Polish notice; [data-retry] recovers; cover failures
//   fall back in place.
//
// Metadata is intercepted with synthetic manifests (synthetic-a/b). Track
// audio URLs are fixed by the runtime contract (audio/NN.m4a relative to the
// manifest), so the intercepts fulfill them with the tiny committed real AAC
// fixture (tests/fixtures/audio-2s.m4a, ~2 s), served with proper
// single-range 206 slicing so seeking/ended behave like the real server.
// Artwork is fulfilled with the tiny committed WebP fixture (128x128).
// NOTE: after removeAttribute('src')+load() a browser may keep
// audio.currentSrc pointing at the last resource while src (property and
// attribute) is empty — switch assertions therefore check src/paused and
// the absence of new audio requests, not currentSrc emptiness.

const TRACK_DURATION = 2;

let audioBase64 = '';
let coverBase64 = '';
let cachedAudioBuffer = null;
let cachedCoverBuffer = null;

function nodeBuffer() {
  return globalThis.Buffer || Cypress.Buffer;
}

function audioBuffer() {
  if (!cachedAudioBuffer) cachedAudioBuffer = nodeBuffer().from(audioBase64, 'base64');
  return cachedAudioBuffer;
}

function coverBuffer() {
  if (!cachedCoverBuffer) cachedCoverBuffer = nodeBuffer().from(coverBase64, 'base64');
  return cachedCoverBuffer;
}

// Cypress serializes Buffer response bodies as JSON
// ({"type":"Buffer","data":[...]}) corrupting binary fixtures; ArrayBuffer
// bodies are delivered byte-exact (verified: 62909-byte fixture, M4A ftyp).
function arrayBufferOf(buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function syntheticAlbum({ id, title, artist, releaseDate, alt, coverCredits, albumCredits, tracks }) {
  return {
    version: 1,
    id,
    title,
    artist,
    ...(releaseDate ? { releaseDate } : {}),
    ...(albumCredits ? { credits: albumCredits } : {}),
    artwork: { cover: { src: 'artwork/cover.webp', width: 128, height: 128, alt, credits: coverCredits } },
    tracks: tracks.map((track, index) => ({
      number: index + 1,
      title: track.title,
      src: `audio/${String(index + 1).padStart(2, '0')}.m4a`,
      duration: TRACK_DURATION,
      ...(track.bonus ? { bonus: true } : {}),
      ...(track.credits ? { credits: track.credits } : {}),
    })),
  };
}

const ALBUM_A = syntheticAlbum({
  id: 'synthetic-a',
  title: 'Album A',
  artist: 'Artist A',
  releaseDate: '2020-05-01',
  alt: 'Cover A alt text',
  coverCredits: 'Cover A credit person',
  albumCredits: [{ role: 'Producer', name: 'Anna A' }],
  tracks: [
    { title: 'A One', credits: [{ role: 'Mix & Master', name: 'Michal A' }] },
    { title: 'A Two', bonus: true },
  ],
});

const ALBUM_B = syntheticAlbum({
  id: 'synthetic-b',
  title: 'Album B',
  artist: 'Artist B',
  alt: 'Cover B alt text',
  coverCredits: 'Cover B credit person',
  tracks: [
    { title: 'B One', credits: [{ role: 'Mix & Master', name: 'Michal B' }] },
    { title: 'B Two', bonus: true },
  ],
});

const flags = {
  albums: ['synthetic-a', 'synthetic-b'],
  failCatalog: false,
  failAlbumB: false,
  failArtworkB: false,
  delayCatalog: false,
  delayArtworkB: false,
};

// Deterministic gates for delayed-response tests: while held, matching
// requests return a promise that only the test's release resolves. The
// release drains every held request and lets later requests through
// immediately, so tests never depend on a timer.
let releaseDelayedArtworkB = null;
let delayedArtworkBReleased = false;
const pendingDelayedArtworkB = [];
let releaseDelayedCatalog = null;
let delayedCatalogReleased = false;
const pendingDelayedCatalog = [];

function resetFlags() {
  flags.albums = ['synthetic-a', 'synthetic-b'];
  flags.failCatalog = false;
  flags.failAlbumB = false;
  flags.failArtworkB = false;
  flags.delayCatalog = false;
  flags.delayArtworkB = false;
  releaseDelayedArtworkB = null;
  delayedArtworkBReleased = false;
  pendingDelayedArtworkB.length = 0;
  releaseDelayedCatalog = null;
  delayedCatalogReleased = false;
  pendingDelayedCatalog.length = 0;
}

function replyAudio(req) {
  const buffer = audioBuffer();
  const total = buffer.length;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range) {
    let start;
    let end;
    if (range[1] === '') {
      start = Math.max(0, total - Number(range[2]));
      end = total - 1;
    } else {
      start = Number(range[1]);
      end = range[2] === '' ? total - 1 : Math.min(Number(range[2]), total - 1);
    }
    if (start > end || start >= total) {
      req.reply({ statusCode: 416, headers: { 'content-range': `bytes */${total}` } });
      return;
    }
    const slice = buffer.subarray(start, end + 1);
    req.reply({
      statusCode: 206,
      contentType: 'audio/mp4',
      headers: {
        'content-range': `bytes ${start}-${end}/${total}`,
        'accept-ranges': 'bytes',
        'content-length': String(slice.length),
        'cache-control': 'no-store',
      },
      body: arrayBufferOf(slice),
    });
    return;
  }
  req.reply({
    statusCode: 200,
    contentType: 'audio/mp4',
    headers: { 'accept-ranges': 'bytes', 'cache-control': 'no-store' },
    body: arrayBufferOf(buffer),
  });
}

function expectPlaying(urlPart) {
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('paused'), 'paused').to.eq(false);
    expect($audio.prop('currentSrc'), 'currentSrc').to.include(urlPart);
  });
}

function expectPaused(urlPart) {
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('paused'), 'paused').to.eq(true);
    if (urlPart) expect($audio.prop('currentSrc'), 'currentSrc').to.include(urlPart);
  });
}

function expectProgress() {
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('currentTime'), 'progress').to.be.gt(0.2);
  });
}

function seekNearEnd() {
  cy.get('#audio')
    .should(($audio) => {
      const duration = $audio.prop('duration');
      expect(Number.isFinite(duration) && duration > 1, 'finite duration').to.eq(true);
    })
    .then(($audio) => {
      const el = $audio.get(0);
      el.currentTime = el.duration - 0.25;
    });
}

// Assistive seek: value + input + change, no pointer/click (same pattern as
// the single-album suite).
function assistiveSeekTo(seconds) {
  cy.get('[data-seek]').then(($seek) => {
    const el = $seek.get(0);
    const win = el.ownerDocument.defaultView;
    el.value = String(seconds);
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  });
}

function selectAlbum(id) {
  cy.get('[data-album-select]').select(id);
}

function expectReady() {
  cy.get('[data-play-toggle]').should('not.be.disabled');
  cy.get('[data-album-view]').should('be.visible');
}

describe('multi-album catalog and switching', () => {
  before(() => {
    cy.readFile('tests/fixtures/audio-2s.m4a', 'base64').then((data) => {
      audioBase64 = data;
    });
    cy.readFile('tests/fixtures/tiny-cover.webp', 'base64').then((data) => {
      coverBase64 = data;
    });
  });

  beforeEach(() => {
    resetFlags();
    cy.intercept('GET', '**/catalog.json', (req) => {
      if (flags.failCatalog) {
        req.reply({ statusCode: 404, contentType: 'application/json', body: {} });
        return;
      }
      const respond = () =>
        req.reply({
          statusCode: 200,
          contentType: 'application/json',
          headers: { 'cache-control': 'no-store' },
          body: { version: 1, albums: flags.albums },
        });
      if (flags.delayCatalog && !delayedCatalogReleased) {
        // Held response (returned promise keeps Cypress waiting on the
        // reply until the test releases the gate): deterministic loading
        // state with no timer.
        return new Promise((resolveHeld) => {
          pendingDelayedCatalog.push(() => {
            respond();
            resolveHeld();
          });
          releaseDelayedCatalog = () => {
            delayedCatalogReleased = true;
            const releases = pendingDelayedCatalog.splice(0, pendingDelayedCatalog.length);
            releaseDelayedCatalog = null;
            for (const release of releases) release();
          };
        });
      }
      respond();
      return undefined;
    }).as('catalog');
    cy.intercept('GET', '**/albums/synthetic-a/album.json', (req) => {
      req.reply({ statusCode: 200, contentType: 'application/json', body: ALBUM_A });
    }).as('albumA');
    cy.intercept('GET', '**/albums/synthetic-b/album.json', (req) => {
      if (flags.failAlbumB) {
        req.reply({ statusCode: 404, contentType: 'application/json', body: {} });
        return;
      }
      req.reply({ statusCode: 200, contentType: 'application/json', body: ALBUM_B });
    }).as('albumB');
    cy.intercept('GET', '**/albums/synthetic-a/artwork/*.webp', (req) => {
      req.reply({ statusCode: 200, contentType: 'image/webp', body: arrayBufferOf(coverBuffer()) });
    }).as('artworkA');
    cy.intercept('GET', '**/albums/synthetic-b/artwork/*.webp', (req) => {
      if (flags.failArtworkB) {
        req.reply({ statusCode: 404, contentType: 'text/plain', body: 'Not Found' });
        return;
      }
      const respond = () =>
        req.reply({ statusCode: 200, contentType: 'image/webp', body: arrayBufferOf(coverBuffer()) });
      if (flags.delayArtworkB && !delayedArtworkBReleased) {
        // Held response (returned promise keeps Cypress waiting on the
        // reply until the test releases the gate): lets the test observe
        // the pending-artwork surface deterministically, with no timer.
        return new Promise((resolveHeld) => {
          pendingDelayedArtworkB.push(() => {
            respond();
            resolveHeld();
          });
          releaseDelayedArtworkB = () => {
            delayedArtworkBReleased = true;
            const releases = pendingDelayedArtworkB.splice(0, pendingDelayedArtworkB.length);
            releaseDelayedArtworkB = null;
            for (const release of releases) release();
          };
        });
      }
      respond();
      return undefined;
    }).as('artworkB');
    cy.intercept('GET', '**/albums/synthetic-*/audio/*.m4a', replyAudio).as('syntheticMedia');
  });

  it('boot: picker visible with Polish label and exact option texts/values, first album shown, zero audio requests before intent', () => {
    cy.visit('/ousgroup/');
    expectReady();

    cy.get('[data-album-picker]').should('be.visible');
    cy.get('[data-album-picker] label').should('have.text', 'Wybierz album');
    cy.get('[data-album-select]').should('have.value', 'synthetic-a');
    cy.get('[data-album-select] option').should(($options) => {
      expect($options.map((_, el) => el.textContent).get(), 'option texts in catalog order').to.deep.eq([
        'Artist A – Album A · 2020',
        'Artist B – Album B',
      ]);
      expect($options.map((_, el) => el.value).get(), 'option values are album ids').to.deep.eq([
        'synthetic-a',
        'synthetic-b',
      ]);
    });

    cy.get('[data-artist]').should('have.text', 'Artist A');
    cy.get('[data-album-title]').should('have.text', 'Album A');
    cy.get('[data-album-meta]').should(($meta) => {
      const text = $meta.text().replace(/\s+/g, ' ').trim();
      expect(text).to.include('2020');
      expect(text).to.include('2 utwory');
    });
    cy.get('[data-cover]').should(($img) => {
      expect($img.prop('currentSrc')).to.include('/albums/synthetic-a/artwork/cover.webp');
      expect($img.prop('alt')).to.eq('Cover A alt text');
    });
    cy.get('[data-cover]').should('be.visible');
    // Transport art starts hidden and only appears once album artwork loads.
    cy.get('[data-transport-art]').should('be.visible');
    cy.get('[data-track-index="0"]').should('contain.text', 'A One');
    cy.get('[data-track-index="1"]').should('contain.text', 'A Two');
    cy.get('.track-bonus').should('have.length', 1);
    cy.get('[data-credits]').should(($credits) => {
      const text = $credits.text();
      expect(text).to.include('Producer: Anna A');
      expect(text).to.include('Cover A credit person');
      expect(text).to.include('Michal A');
    });

    // Browsing the catalog/boot must not fetch audio.
    cy.get('@syntheticMedia.all').should('have.length', 0);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc')).to.eq('');
      expect($audio.prop('paused')).to.eq(true);
    });
    cy.get('[data-player]').should('have.attr', 'data-status', 'idle');
  });

  it('loading: delayed catalog shows the loading notice with the album view hidden, then recovers', () => {
    cy.then(() => {
      flags.delayCatalog = true;
    });
    cy.visit('/ousgroup/');
    // The catalog response is held by the promise gate until released
    // below, so the loading surface is stable for exactly as long as the
    // gate is held (no timer window to race).
    cy.get('[data-status-text]').then(($text) => {
      expect($text.text().trim(), 'boot loading text').to.eq('Ładowanie albumów…');
    });
    cy.get('[data-album-view]').should('be.hidden');
    cy.get('[data-transport-art]').should('be.hidden');
    cy.get('[data-play-toggle]').should('be.disabled');

    cy.wrap(null).should(() => {
      expect(releaseDelayedCatalog, 'delayed catalog gate installed').to.be.a('function');
    });
    cy.then(() => releaseDelayedCatalog());
    cy.get('[data-album-picker]').should('be.visible');
    cy.get('[data-artist]').should('have.text', 'Artist A');
    expectReady();
    cy.get('[data-transport-art]').should('be.visible');
  });

  it('single album in catalog: picker hidden with no options, playback works in that album', () => {
    cy.then(() => {
      flags.albums = ['synthetic-a'];
    });
    cy.visit('/ousgroup/');
    expectReady();
    cy.get('[data-album-picker]').should('be.hidden');
    cy.get('[data-album-select] option').should('have.length', 0);
    cy.get('[data-album-title]').should('have.text', 'Album A');

    cy.get('[data-play-toggle]').click();
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();
    cy.get('@syntheticMedia.all').should((interceptions) => {
      expect(interceptions.length).to.be.gte(1);
      for (const interception of interceptions) {
        expect(interception.request.url).to.include('/albums/synthetic-a/audio/01.m4a');
      }
    });
    cy.get('[data-play-toggle]').click();
    expectPaused('/albums/synthetic-a/audio/01.m4a');
  });

  it('switch while playing: stops previous album, clears source, idle/0, no autoplay and no new audio fetch, volume preserved, all album UI updates', () => {
    let volumeChecked = false;
    cy.visit('/ousgroup/');
    expectReady();

    cy.get('[data-volume-box]').then(($box) => {
      if ($box.prop('hidden')) return;
      volumeChecked = true;
      const el = $box.find('[data-volume]').get(0);
      el.value = '0.25';
      el.dispatchEvent(new el.ownerDocument.defaultView.Event('input', { bubbles: true }));
    });

    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();

    selectAlbum('synthetic-b');

    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'previous album stopped').to.eq(true);
      // currentSrc may still name the last resource after src removal (see
      // header note) — the cleared-state contract is src ''/attribute gone.
      expect($audio.prop('src'), 'src property cleared').to.eq('');
      expect($audio.attr('src'), 'src attribute removed').to.not.exist;
      if (volumeChecked) {
        expect($audio.prop('volume'), 'volume preserved across switch').to.be.closeTo(0.25, 0.01);
      }
    });
    cy.get('[data-player]').should('have.attr', 'data-status', 'idle');
    cy.get('[data-state-text]').should('have.text', 'Wybrany · 01/2');
    cy.get('[data-elapsed]').should('have.text', '0:00');
    cy.get('[data-seek]').should('be.disabled');
    cy.get('[data-play-toggle]').should('have.attr', 'aria-label', 'Odtwórz');

    // No autoplay and no audio fetch for album B while merely browsing it.
    cy.get('@syntheticMedia.all').should((interceptions) => {
      expect(interceptions.length, 'audio requests').to.be.gte(1);
      for (const interception of interceptions) {
        expect(interception.request.url, 'only album A was ever fetched').to.include('/albums/synthetic-a/audio/');
      }
    });

    // Header/meta/cover/tracklist/credits all describe album B now.
    cy.get('[data-artist]').should('have.text', 'Artist B');
    cy.get('[data-album-title]').should('have.text', 'Album B');
    cy.get('[data-album-meta]').should(($meta) => {
      const text = $meta.text().replace(/\s+/g, ' ').trim();
      expect(text, 'B has no releaseDate, so no year in meta').to.not.include('2020');
      expect(text).to.include('2 utwory');
    });
    cy.get('[data-cover]').should(($img) => {
      expect($img.prop('currentSrc')).to.include('/albums/synthetic-b/artwork/cover.webp');
      expect($img.prop('alt')).to.eq('Cover B alt text');
    });
    cy.get('[data-cover]').should('be.visible');
    cy.get('[data-cover-fallback]').should('be.hidden');
    cy.get('[data-track-index="0"]').should('contain.text', 'B One').and('have.attr', 'aria-current', 'true');
    cy.get('[data-track-index="1"]').should('contain.text', 'B Two');
    cy.get('.track-bonus').should('have.length', 1);
    cy.get('[data-credits]').should(($credits) => {
      const text = $credits.text();
      expect(text).to.include('Cover B credit person');
      expect(text).to.include('Michal B');
      expect(text, 'album A credits gone').to.not.include('Anna A');
    });
    cy.get('[data-album-select]').should('have.value', 'synthetic-b');

    // Media Session follows the switch (where supported): idle state.
    cy.window().should((win) => {
      if (!('mediaSession' in win.navigator) || typeof win.MediaMetadata === 'undefined') return;
      const session = win.navigator.mediaSession;
      expect(session.metadata, 'metadata exists').to.exist;
      expect(session.metadata.title, 'media title').to.eq('B One');
      expect(session.metadata.artist, 'media artist').to.eq('Artist B');
      expect(session.metadata.album, 'media album').to.eq('Album B');
      expect(session.playbackState, 'media state idle after switch').to.eq('none');
    });
  });

  it('after switching, track click loads the new album URL; pause/resume/seek work there and boundaries stay in-album', () => {
    cy.visit('/ousgroup/');
    expectReady();
    selectAlbum('synthetic-b');

    cy.get('[data-track-index="1"]').click();
    expectPlaying('/albums/synthetic-b/audio/02.m4a');
    expectProgress();
    cy.get('[data-play-toggle]').should('have.attr', 'aria-label', 'Wstrzymaj');

    cy.get('[data-play-toggle]').click();
    expectPaused('/albums/synthetic-b/audio/02.m4a');

    cy.get('[data-seek]').should('not.be.disabled');
    assistiveSeekTo(1);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'seek lands in album B track').to.be.closeTo(1, 0.6);
      expect($audio.prop('paused'), 'seek while paused stays paused').to.eq(true);
      expect($audio.prop('currentSrc')).to.include('/albums/synthetic-b/audio/02.m4a');
    });
    cy.get('[data-elapsed]').should('have.text', '0:01');

    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'resumed').to.eq(false);
      expect($audio.prop('currentTime'), 'resume keeps seek position').to.be.gte(0.65);
    });

    // Last track of B: next disabled and a no-op.
    cy.get('[data-next]').should('be.disabled');
    cy.get('[data-next]').click({ force: true });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc'), 'next at boundary does not leave the album').to.include('/albums/synthetic-b/audio/02.m4a');
    });
  });

  it('auto progression and ended/replay stay inside the switched-to album', () => {
    cy.visit('/ousgroup/');
    expectReady();
    selectAlbum('synthetic-b');

    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-b/audio/01.m4a');

    seekNearEnd();
    expectPlaying('/albums/synthetic-b/audio/02.m4a');
    cy.get('[data-track-index="1"]').should('have.attr', 'aria-current', 'true');

    seekNearEnd();
    cy.get('[data-play-toggle]').should('have.attr', 'aria-label', 'Odtwórz album ponownie');
    cy.get('[data-status-text]').should('have.text', 'Koniec albumu.');
    cy.get('[data-restart]').should('be.visible');
    expectPaused('/albums/synthetic-b/audio/02.m4a');

    cy.get('[data-restart]').click();
    expectPlaying('/albums/synthetic-b/audio/01.m4a');
    cy.get('[data-track-index="0"]').should('have.attr', 'aria-current', 'true');
    cy.get('[data-album-title]').should('have.text', 'Album B');
  });

  it('rapid switches end on the final album, idle, with no audio fetched for the intermediate browsing stops', () => {
    cy.visit('/ousgroup/');
    expectReady();

    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();

    selectAlbum('synthetic-b');
    selectAlbum('synthetic-a');
    selectAlbum('synthetic-b');

    cy.get('[data-album-title]').should('have.text', 'Album B');
    cy.get('[data-album-select]').should('have.value', 'synthetic-b');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'final switch lands idle/paused').to.eq(true);
      expect($audio.prop('src'), 'no source loaded by browsing switches').to.eq('');
      expect($audio.attr('src'), 'src attribute removed').to.not.exist;
    });
    cy.get('[data-player]').should('have.attr', 'data-status', 'idle');
    cy.get('@syntheticMedia.all').should((interceptions) => {
      for (const interception of interceptions) {
        expect(interception.request.url, 'only the track actually played (A1) was fetched').to.include('/albums/synthetic-a/audio/');
      }
    });

    // The final album is fully playable afterwards.
    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-b/audio/01.m4a');
    expectProgress();
  });

  it('a seek preview started in one album is abandoned by switching albums (albumGeneration guard)', () => {
    cy.visit('/ousgroup/');
    expectReady();
    selectAlbum('synthetic-b');
    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-b/audio/01.m4a');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'progress before preview').to.be.gt(0.2);
      expect(Number.isFinite($audio.prop('duration')), 'finite duration').to.eq(true);
    });

    // Synthetic pointer preview at 1s (no release yet).
    cy.get('[data-seek]').then(($seek) => {
      const el = $seek.get(0);
      const win = el.ownerDocument.defaultView;
      el.dispatchEvent(
        new win.PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          pointerId: 9,
          isPrimary: true,
          pointerType: 'mouse',
          button: 0,
          buttons: 1,
        }),
      );
      el.value = '1';
      el.dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    cy.get('[data-elapsed]').should('have.text', '0:01');

    selectAlbum('synthetic-a');
    cy.get('[data-player]').should('have.attr', 'data-status', 'idle');
    cy.get('[data-album-title]').should('have.text', 'Album A');

    // The stale gesture now completes against the new album: it must not
    // seek, load or play anything there.
    cy.get('[data-seek]').then(($seek) => {
      const el = $seek.get(0);
      const win = el.ownerDocument.defaultView;
      el.dispatchEvent(
        new win.PointerEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          pointerId: 9,
          isPrimary: true,
          pointerType: 'mouse',
          button: 0,
          buttons: 0,
        }),
      );
      el.dispatchEvent(new win.Event('change', { bubbles: true }));
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('src'), 'stale gesture loads nothing in album A').to.eq('');
      expect($audio.attr('src'), 'src attribute still removed').to.not.exist;
      expect($audio.prop('paused'), 'still idle/paused').to.eq(true);
      expect($audio.prop('currentTime'), 'stale 1s preview target not applied').to.eq(0);
    });
    cy.get('[data-elapsed]').should('have.text', '0:00');
  });

  it('catalog failure: layout hidden, transport disabled, exact notice; retry reloads the catalog and recovers with focus moved to play', () => {
    cy.then(() => {
      flags.failCatalog = true;
    });
    cy.visit('/ousgroup/');
    cy.get('[data-status-text]').should('have.text', 'Nie udało się wczytać albumów.');
    cy.get('[data-album-view]').should('be.hidden');
    cy.get('[data-transport-art]').should('be.hidden');
    cy.get('[data-album-picker]').should('be.hidden');
    cy.get('[data-player]').should('have.attr', 'data-status', 'error');
    cy.get('[data-retry]').should('be.visible');
    for (const selector of ['[data-play-toggle]', '[data-prev]', '[data-next]', '[data-seek]']) {
      cy.get(selector).should('be.disabled');
    }

    cy.get('[data-retry]').focus();
    cy.then(() => {
      flags.failCatalog = false;
    });
    cy.get('[data-retry]').click();

    cy.get('[data-album-picker]').should('be.visible');
    cy.get('[data-artist]').should('have.text', 'Artist A');
    cy.get('[data-notice]').should('be.hidden');
    cy.get('[data-play-toggle]').should('not.be.disabled');
    cy.get('[data-transport-art]').should('be.visible');
    // Focus was inside the notice; hiding it moves focus to play.
    cy.focused().should('have.id', 'play-toggle');
  });

  it('album manifest failure: generic notice without the internal album slug, layout hidden; retry recovers all albums', () => {
    cy.then(() => {
      flags.failAlbumB = true;
    });
    cy.visit('/ousgroup/');
    // Generic album-scope message (UX: no internal album slug exposed);
    // the live region appends the retry hint. Neither may name the album.
    cy.get('[data-status-text]').should('have.text', 'Nie udało się wczytać albumu.');
    cy.get('[data-status-text]').should(($el) => {
      expect($el.text(), 'notice must not expose the album slug').to.not.include('synthetic-b');
    });
    cy.get('[data-live]').should('have.text', 'Nie udało się wczytać albumu. Spróbuj ponownie.');
    cy.get('[data-live]').should(($el) => {
      expect($el.text(), 'live region must not expose the album slug').to.not.include('synthetic-b');
    });
    cy.get('[data-album-view]').should('be.hidden');
    cy.get('[data-transport-art]').should('be.hidden');
    cy.get('[data-player]').should('have.attr', 'data-status', 'error');
    cy.get('[data-retry]').should('be.visible');
    cy.get('[data-play-toggle]').should('be.disabled');
    cy.get('@syntheticMedia.all').should('have.length', 0);

    cy.then(() => {
      flags.failAlbumB = false;
    });
    cy.get('[data-retry]').click();
    cy.get('[data-album-picker]').should('be.visible');
    cy.get('[data-album-select] option').should('have.length', 2);
    expectReady();
    cy.get('[data-transport-art]').should('be.visible');
  });

  it('delayed artwork reveal: switching hides the previous cover (empty fallback, transport art hidden) until B artwork loads, then reveals it', () => {
    cy.then(() => {
      flags.delayArtworkB = true;
    });
    cy.visit('/ousgroup/');
    expectReady();
    cy.get('[data-cover]').should('be.visible');
    cy.get('[data-transport-art]').should('be.visible');

    // The B artwork response is held by the intercept's promise gate until
    // the test releases it below (no timer); the switch itself is
    // synchronous, so B's chrome is already in place while the artwork is
    // still pending, and these assertions are stable for exactly as long
    // as the gate is held.
    selectAlbum('synthetic-b');
    cy.get('[data-album-title]').should('have.text', 'Album B');
    cy.get('[data-artist]').should('have.text', 'Artist B');
    cy.get('[data-track-index="0"]').should('contain.text', 'B One');
    cy.get('[data-cover]').should('be.hidden');
    cy.get('[data-cover-fallback]').should('be.visible');
    cy.get('[data-cover-fallback]').should(($fallback) => {
      expect($fallback.text(), 'fallback surface is empty while loading (no stale cover, no alt yet)').to.eq('');
    });
    cy.get('[data-transport-art]').should('be.hidden');

    // Release the gate deterministically once the held request is
    // installed, then both images reveal with B's artwork.
    cy.wrap(null).should(() => {
      expect(releaseDelayedArtworkB, 'delayed artwork gate installed').to.be.a('function');
    });
    cy.then(() => releaseDelayedArtworkB());
    cy.get('[data-cover]').should('be.visible');
    cy.get('[data-cover]').should(($img) => {
      expect($img.prop('currentSrc'), 'cover currentSrc is album B artwork').to.include(
        '/albums/synthetic-b/artwork/cover.webp',
      );
    });
    cy.get('[data-cover-fallback]').should('be.hidden');
    cy.get('[data-transport-art]').should('be.visible');
    cy.get('[data-transport-art]').should(($img) => {
      expect($img.prop('currentSrc'), 'transport art is album B artwork').to.include(
        '/albums/synthetic-b/artwork/cover.webp',
      );
    });
  });

  it('artwork failure after switching falls back without flashing the old cover; switching back restores the image', () => {
    cy.then(() => {
      flags.failArtworkB = true;
    });
    cy.visit('/ousgroup/');
    expectReady();
    cy.get('[data-cover]').should('be.visible');

    selectAlbum('synthetic-b');
    cy.get('[data-cover-fallback]').should('be.visible').and('have.text', 'Cover B alt text');
    cy.get('[data-cover]').should('be.hidden');
    cy.get('[data-transport-art]').should('be.hidden');
    cy.get('[data-album-title]').should('have.text', 'Album B');

    selectAlbum('synthetic-a');
    cy.get('[data-cover]').should('be.visible');
    cy.get('[data-cover-fallback]').should('be.hidden');
    cy.get('[data-transport-art]').should('be.visible');
  });

  it('picker is keyboard-focusable and operable, and fits a 320px viewport without horizontal overflow', () => {
    cy.viewport(320, 568);
    cy.visit('/ousgroup/');
    cy.get('[data-album-picker]').should('be.visible');
    cy.get('[data-album-picker] label').should('be.visible').and('have.text', 'Wybierz album');

    cy.get('[data-album-select]').focus();
    cy.focused().should(($el) => {
      expect($el.is('[data-album-select]'), 'select receives keyboard focus').to.eq(true);
    });
    cy.get('[data-album-select]').then(($select) => {
      const rect = $select.get(0).getBoundingClientRect();
      expect(rect.left, 'select left inside viewport').to.be.gte(0);
      expect(rect.right, 'select right inside viewport').to.be.lte(321);
      expect(rect.width, 'select has usable width').to.be.gt(0);
    });
    cy.window().should((win) => {
      expect(win.document.documentElement.scrollWidth, 'no horizontal overflow at 320px').to.be.lte(win.innerWidth + 1);
    });

    // Keyboard-focusable select changed via the native select action.
    cy.get('[data-album-select]').select('synthetic-b');
    cy.get('[data-album-title]').should('have.text', 'Album B');
    cy.window().should((win) => {
      expect(win.document.documentElement.scrollWidth, 'no horizontal overflow after switch at 320px').to.be.lte(win.innerWidth + 1);
    });

    cy.get('[data-play-toggle]').click();
    expectPlaying('/albums/synthetic-b/audio/01.m4a');
    expectProgress();
  });
});
