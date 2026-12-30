// Catalog + URL navigation contract (replaces the former native picker):
//
// DOM contract implemented by site/index.html + site/app.js:
// - [data-catalog-view] (hidden on boot) holds an h1 "OusGroup", a section
//   heading "Dyskografia" and [data-catalog-list] with one generated native
//   link per catalog entry, in catalog order:
//   <a data-catalog-link data-album-id="<id>" href="?album=<id>"> containing
//   <span class="catalog-cover"> with <img data-catalog-cover width height
//   alt="" src/srcset/sizes from the manifest cover>,
//   <span data-catalog-cover-fallback hidden> (cover alt text when the image
//   fails) and — only when the manifest has artwork.back —
//   <img data-catalog-back> with NO src until a hover preview is requested.
//   The caption exposes artist and title on separate lines (no literal
//   "Artist – Title"), .catalog-year (year or "—"), the track count and a
//   visible "Otwórz album" affordance. The .catalog-cover wrapper carries
//   data-artwork-side="front"|"back". Hover preview loads the back once,
//   only for matchMedia('(hover: hover) and (pointer: fine)') with a
//   non-touch pointerenter on the link; pointerleave restores front, a load
//   failure leaves front usable, and the layout box never changes (the back
//   is object-fit: contain). Touch/keyboard activation never loads the back.
//   The link's accessible name comes from its contents and covers artwork +
//   caption in one focusable link.
// - Album artwork: [data-cover-stage] (data-artwork-side front|back) holds
//   the front [data-cover], the back [data-cover-back] (no src until first
//   toggle) and [data-cover-fallback], plus [data-artwork-toggle], a real
//   button (44px+ target, hidden when the manifest has no back). Visible
//   text is "Obróć" in both steady states; the Polish aria-label switches
//   "Obróć na tylną okładkę" <-> "Obróć na przednią okładkę". While a back
//   load intended to show the back is pending the toggle shows "Wczytuję",
//   aria-label "Wczytuję tylną okładkę" and aria-busy="true", and the live
//   region announces "Wczytywanie tylnej okładki…"; the front stays visible
//   and the toggle stays clickable. Clicking again cancels ("Anulowano
//   wczytywanie tylnej okładki.", never a success announcement) and a late
//   completion/failure of a cancelled or navigated-away request never flips
//   the side or announces. On failure the front stays usable, aria-busy is
//   removed, the visible text becomes "Ponów" with aria-label "Nie udało
//   się wczytać tylnej okładki. Ponów" and the live region announces "Nie
//   udało się wczytać tylnej okładki. Spróbuj ponownie."; clicking retries
//   with a new request and success shows the back and announces "Wyświetlono
//   tylną okładkę.". Toggling never touches playback, track, position,
//   volume or Media Session, loads the back only on first activation
//   (retry counts as a new activation), and resets to front (back src
//   cleared) on album switch / catalog return. Shown/hidden sides are
//   asserted through computed opacity/visibility, natural dimensions,
//   object-fit and currentSrc, not data-artwork-side alone.
// - [data-album-view] is the existing player page; it contains
//   <a data-back-link href="./">Wszystkie albumy</a>, hidden when the
//   catalog holds a single album (direct-album shortcut, no catalog).
// - Exactly one shared [data-notice] / [data-status-text] / [data-retry] /
//   [data-restart] / [data-live] exists; it may be relocated between a page
//   slot and a transport slot so loading and Polish load errors stay
//   usable on the catalog route while playback errors/ended actions stay
//   visible with the transport at any scroll position.
// - [data-player] (transport) and .skip-link are hidden on the catalog and
//   during boot/load errors; both appear only in the album view. The skip
//   link keeps href="#play-toggle" in the album view.
// - Catalog document.title is "OusGroup"; album titles keep the existing
//   `${artist} – ${title} · OusGroup` format. Unknown/malformed ?album=
//   values fall back to the catalog with a short Polish explanation in
//   [data-status-text] that never echoes the requested id.
// - Ordinary link activation uses the History API (pushState, no reload);
//   popstate (Back/Forward) re-renders without pushing again and restores
//   focus to the originating catalog link. Modified clicks (ctrl/meta/
//   shift/middle) are left to the browser (no interception).
//
// Metadata is intercepted with synthetic manifests (synthetic-a/b/long).
// Track audio URLs are fixed by the runtime contract (audio/NN.m4a relative
// to the manifest), so intercepts fulfill them with the tiny committed real
// AAC fixture (tests/fixtures/audio-2s.m4a, ~2 s) with single-range 206
// slicing. Front artwork uses the tiny committed WebP (128x128); the
// synthetic-back album's back.webp uses tests/fixtures/tiny-back.webp
// (256x128, distinct gradient), matching its declared manifest sizes so
// naturalWidth/Height assertions can tell front from back.
// NOTE: after removeAttribute('src')+load() a browser may keep
// audio.currentSrc pointing at the last resource while src (property and
// attribute) is empty — cleared-state assertions therefore check src/paused
// and the absence of new audio requests, not currentSrc emptiness.

const TRACK_DURATION = 2;

let audioBase64 = '';
let coverBase64 = '';
let backBase64 = '';
let cachedAudioBuffer = null;
let cachedCoverBuffer = null;
let cachedBackBuffer = null;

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

function backBuffer() {
  if (!cachedBackBuffer) cachedBackBuffer = nodeBuffer().from(backBase64, 'base64');
  return cachedBackBuffer;
}

// Cypress serializes Buffer response bodies as JSON
// ({"type":"Buffer","data":[...]}) corrupting binary fixtures; ArrayBuffer
// bodies are delivered byte-exact (verified: 62909-byte fixture, M4A ftyp).
function arrayBufferOf(buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function syntheticAlbum({ id, title, artist, releaseDate, alt, coverCredits, albumCredits, back, tracks }) {
  return {
    version: 1,
    id,
    title,
    artist,
    ...(releaseDate ? { releaseDate } : {}),
    ...(albumCredits ? { credits: albumCredits } : {}),
    artwork: {
      cover: { src: 'artwork/cover.webp', width: 128, height: 128, alt, credits: coverCredits },
      // Back is 2:1 while the front is square, so tests can tell the two
      // apart by URL, natural size and object-fit without new fixtures.
      ...(back ? { back: { src: 'artwork/back.webp', width: 256, height: 128, alt: back.alt ?? 'Synthetic back alt text' } } : {}),
    },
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

const ALBUM_LONG = syntheticAlbum({
  id: 'synthetic-long',
  title: 'Album o Bardzo Długim Tytule Który Musi Się Złamać Bez Przepełnienia',
  artist: 'Artystka z Bardzo Długim Nazwiskiem Trudnym Do Złożenia W Wąskim Widoku',
  alt: 'Bardzo długi tekst alternatywny okładki służący wyłącznie jako zapasowa powierzchnia przy błędzie ładowania grafiki',
  tracks: [
    {
      title:
        'Bardzo Długi Tytuł Utworu Który Zawija Się Bez Nakładania',
    },
  ],
});

// Back-capable album for catalog-hover and album-toggle tests.
const ALBUM_BACK = syntheticAlbum({
  id: 'synthetic-back',
  title: 'Album Back',
  artist: 'Artist Back',
  releaseDate: '2021-06-15',
  alt: 'Back album front alt text',
  back: { alt: 'Synthetic back artwork alt text' },
  tracks: [
    { title: 'Back One', credits: [{ role: 'Mix & Master', name: 'Michal Back' }] },
    { title: 'Back Two', bonus: true },
  ],
});

// 33-track list mirroring the late-track/end geometry of a long release
// (track 30 failure, track 33 end/replay) on the tiny synthetic fixture.
const ALBUM_LONG_LIST = syntheticAlbum({
  id: 'synthetic-long-list',
  title: 'Long List Album',
  artist: 'Long Artist',
  alt: 'Long list cover alt text',
  tracks: Array.from({ length: 33 }, (_, index) => ({ title: `Long ${index + 1}` })),
});

const flags = {
  albums: ['synthetic-a', 'synthetic-b'],
  failCatalog: false,
  failAlbumB: false,
  failArtworkB: false,
  failBack: false,
  failBackOnce: false,
  failFront: false,
  failLongTrack30: false,
  delayCatalog: false,
  delayArtworkB: false,
  delayBack: false,
};

// Deterministic gates for delayed-response tests: while held, matching
// requests return a promise that only the test's release resolves. The
// release drains every held request and lets later requests through
// immediately, so tests never depend on a timer.
let releaseDelayedArtworkB = null;
let delayedArtworkBReleased = false;
const pendingDelayedArtworkB = [];
let releaseDelayedBack = null;
let delayedBackReleased = false;
const pendingDelayedBack = [];
let releaseDelayedCatalog = null;
let delayedCatalogReleased = false;
const pendingDelayedCatalog = [];

function resetFlags() {
  flags.albums = ['synthetic-a', 'synthetic-b'];
  flags.failCatalog = false;
  flags.failAlbumB = false;
  flags.failArtworkB = false;
  flags.failBack = false;
  flags.failBackOnce = false;
  flags.failFront = false;
  flags.failLongTrack30 = false;
  flags.delayCatalog = false;
  flags.delayArtworkB = false;
  flags.delayBack = false;
  releaseDelayedArtworkB = null;
  delayedArtworkBReleased = false;
  pendingDelayedArtworkB.length = 0;
  releaseDelayedBack = null;
  delayedBackReleased = false;
  pendingDelayedBack.length = 0;
  releaseDelayedCatalog = null;
  delayedCatalogReleased = false;
  pendingDelayedCatalog.length = 0;
}

function installMediaSessionDouble(
  win,
  { unsupported = [], throwMetadata = false, throwPlaybackState = false } = {},
) {
  const handlers = new Map();
  const state = { metadata: null, playbackState: 'none' };
  const session = {
    get metadata() {
      return state.metadata;
    },
    set metadata(value) {
      if (throwMetadata) throw new win.Error('metadata unsupported');
      state.metadata = value;
    },
    get playbackState() {
      return state.playbackState;
    },
    set playbackState(value) {
      if (throwPlaybackState) throw new win.Error('playback state unsupported');
      state.playbackState = value;
    },
    setActionHandler(action, handler) {
      if (unsupported.includes(action)) {
        throw new win.Error(`unsupported action ${action}`);
      }
      if (handler === null) handlers.delete(action);
      else if (typeof handler === 'function') handlers.set(action, handler);
      else throw new win.TypeError('handler must be a function or null');
    },
  };
  class TestMediaMetadata {
    constructor(data = {}) {
      Object.assign(this, {
        title: data.title,
        artist: data.artist,
        album: data.album,
        artwork: data.artwork,
      });
    }
  }
  Object.defineProperty(win.navigator, 'mediaSession', {
    configurable: true,
    get: () => session,
  });
  Object.defineProperty(win, 'MediaMetadata', {
    configurable: true,
    value: TestMediaMetadata,
  });
  win.__mediaSessionTest = {
    handlers,
    state,
    actions: () => [...handlers.keys()],
    invoke(action, details = { action }) {
      const handler = handlers.get(action);
      if (typeof handler !== 'function') return false;
      handler(details);
      return true;
    },
  };
}

function replyAudio(req) {
  if (flags.failLongTrack30 && req.url.includes('/albums/synthetic-long-list/audio/30.m4a')) {
    req.reply({ statusCode: 404, headers: { 'cache-control': 'no-store' }, body: 'Not Found' });
    return;
  }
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

function expectCatalog() {
  cy.get('[data-catalog-view]').should('be.visible');
  cy.get('[data-album-view]').should('be.hidden');
  // No visible/focusable transport (and no reserved player chrome) here.
  cy.get('[data-player]').should('be.hidden');
  cy.get('.skip-link').should('be.hidden');
  cy.get('#audio').should('have.length', 1);
  cy.get('[data-album-picker], [data-album-select]').should('not.exist');
}

// Synthetic albums have no scoped theme (future/unknown ids fall back to
// the default :root palette): no data-album-theme and default theme-color,
// on the catalog and in album view, with no leak when switching views.
function expectDefaultTheme() {
  cy.get('html').should(($html) => {
    const el = $html.get(0);
    expect(el.hasAttribute('data-album-theme'), 'no scoped album theme').to.eq(false);
    expect(el.dataset.albumTheme, 'dataset.albumTheme unset').to.eq(undefined);
  });
  cy.get('meta[name="theme-color"]').should('have.attr', 'content', '#072125');
}

function expectAlbumReady() {
  cy.get('[data-album-view]').should('be.visible');
  cy.get('[data-catalog-view]').should('be.hidden');
  cy.get('[data-player]').should('be.visible');
  cy.get('[data-play-toggle]').should('not.be.disabled');
  cy.get('[data-back-link]').should('be.visible').and('have.attr', 'href', './');
}

function expectIdle() {
  cy.get('[data-player]').should('have.attr', 'data-status', 'idle');
  cy.get('[data-elapsed]').should('have.text', '0:00');
  cy.get('[data-seek]').should('be.disabled');
  cy.get('[data-play-toggle]').should('have.attr', 'aria-label', 'Odtwórz');
  cy.get('[data-track-index="0"]').should('have.attr', 'aria-current', 'true');
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('paused'), 'idle/paused').to.eq(true);
    // currentSrc may still name the last resource after src removal (see
    // header note) — the cleared-state contract is src ''/attribute gone.
    expect($audio.prop('src'), 'src property cleared').to.eq('');
    expect($audio.attr('src'), 'src attribute removed').to.not.exist;
  });
}

function expectNoAudioRequests() {
  cy.get('@syntheticMedia.all').should('have.length', 0);
}

// Actual viewport geometry, not Cypress `be.visible` (which is satisfied
// offscreen) and never scrolls anything into view: notice text, the shown
// notice action (when given), transport and play toggle must all lie fully
// inside the viewport at the current scroll position, and the current
// track row must be in the viewport and hit-testable (not covered by the
// fixed transport/notice). Retries via cy.window().should until the state
// settles, so callers must first wait for the error/ended text itself.
function expectNoticeAndTransportInViewport(label, rowIndex, actionSelector) {
  cy.window().should((win) => {
    const doc = win.document;
    const inViewport = (name, el) => {
      expect(el, `${label}: ${name} exists`).to.exist;
      const rect = el.getBoundingClientRect();
      expect(rect.width, `${label}: ${name} width`).to.be.gt(0);
      expect(rect.height, `${label}: ${name} height`).to.be.gt(0);
      expect(rect.top, `${label}: ${name} top inside viewport`).to.be.gte(-1);
      expect(rect.bottom, `${label}: ${name} bottom inside viewport`).to.be.lte(win.innerHeight + 1);
      expect(rect.left, `${label}: ${name} left inside viewport`).to.be.gte(-1);
      expect(rect.right, `${label}: ${name} right inside viewport`).to.be.lte(win.innerWidth + 1);
      return rect;
    };
    inViewport('notice', doc.querySelector('[data-notice]'));
    inViewport('notice text', doc.querySelector('[data-status-text]'));
    if (actionSelector) inViewport('notice action', doc.querySelector(actionSelector));
    inViewport('transport', doc.querySelector('[data-player]'));
    inViewport('play toggle', doc.querySelector('[data-play-toggle]'));
    const row = doc.querySelector(`[data-track-index="${rowIndex}"]`);
    const rowRect = inViewport('current track row', row);
    const centreX = Math.min(Math.max(rowRect.left + rowRect.width / 2, 1), win.innerWidth - 1);
    const centreY = Math.min(Math.max(rowRect.top + rowRect.height / 2, 1), win.innerHeight - 1);
    const hit = doc.elementFromPoint(centreX, centreY);
    expect(row === hit || row.contains(hit), `${label}: current track row is not obscured`).to.eq(true);
  });
}

const catalogLink = (id) => `[data-catalog-link][data-album-id="${id}"]`;

// Ordinary activation: native link click, app-level pushState (no reload).
function openAlbum(id) {
  cy.get(catalogLink(id)).click();
  expectAlbumReady();
}

function backHome() {
  cy.get('[data-back-link]').click();
  expectCatalog();
}

// Count only back.webp requests on the synthetic-back artwork alias (front
// cover requests share the alias). Reading via cy.get('@alias.all') retries
// until the callback passes, so "no back request" assertions settle first.
function expectBackRequests(count) {
  cy.get('@syntheticBackBack.all').should((interceptions) => {
    expect(interceptions.length, 'synthetic-back back.webp requests').to.eq(count);
  });
}

// Real PointerEvent (not jQuery .trigger, which cannot carry pointerType):
// the hover contract keys on pointerenter/leave plus pointerType.
function dispatchLinkPointer(type, pointerType) {
  cy.get(catalogLink('synthetic-back')).then(($link) => {
    const el = $link.get(0);
    const win = el.ownerDocument.defaultView;
    el.dispatchEvent(
      new win.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 11, pointerType, isPrimary: true }),
    );
  });
}

function expectCoverSide(selector, side) {
  cy.get(selector).should(($el) => {
    expect($el.attr('data-artwork-side'), `${selector} artwork side`).to.eq(side);
  });
}

// Actual rendering, not just data-artwork-side: the image has really
// loaded at its manifest size, fits with contain, points at the expected
// file, and is computed-visible (opacity 1) or computed-hidden (opacity
// 0, plus visibility hidden where the stylesheet hides that side).
// cy.get().should retries through the 180ms cross-fade.
function expectImageState(selector, { width, height, opacity, visibility, urlPart }) {
  cy.get(selector).should(($img) => {
    const el = $img.get(0);
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    expect(el.complete, `${selector} complete`).to.eq(true);
    expect(el.naturalWidth, `${selector} natural width`).to.eq(width);
    expect(el.naturalHeight, `${selector} natural height`).to.eq(height);
    expect(style.objectFit, `${selector} object-fit`).to.eq('contain');
    expect(style.opacity, `${selector} computed opacity`).to.eq(opacity);
    if (visibility) expect(style.visibility, `${selector} computed visibility`).to.eq(visibility);
    if (urlPart) expect(el.currentSrc, `${selector} currentSrc`).to.include(urlPart);
  });
}

const FRONT_TOGGLE = {
  label: 'Obróć na tylną okładkę',
  text: 'Obróć',
  busy: false,
};
const BACK_TOGGLE = {
  label: 'Obróć na przednią okładkę',
  text: 'Obróć',
  busy: false,
};

// Steady and transient toggle states: accessible name, visible text,
// aria-busy presence and (when given) the exact live-region announcement.
// The toggle is never disabled: pending and retry states stay clickable.
function expectArtworkToggle({ label, text, busy, live }) {
  cy.get('[data-artwork-toggle]').should(($toggle) => {
    const el = $toggle.get(0);
    expect(el.getAttribute('aria-label'), 'toggle aria-label').to.eq(label);
    expect(el.textContent.replace(/\s+/g, ' ').trim(), 'toggle visible text').to.eq(text);
    if (busy) {
      expect(el.getAttribute('aria-busy'), 'toggle aria-busy while pending').to.eq('true');
    } else {
      expect(el.hasAttribute('aria-busy'), 'toggle aria-busy removed').to.eq(false);
    }
    expect(el.disabled, 'toggle stays clickable').to.eq(false);
  });
  if (live !== undefined) cy.get('[data-live]').should('have.text', live);
}

// Full background Space press (keydown+keyup) on <body>, outside controls.
function pressBackgroundSpace() {
  cy.get('body').then(($body) => {
    const body = $body.get(0);
    const win = body.ownerDocument.defaultView;
    for (const type of ['keydown', 'keyup']) {
      body.dispatchEvent(
        new win.KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true }),
      );
    }
  });
}

function setVolumeAndMute($box) {
  const el = $box.find('[data-volume]').get(0);
  el.value = '0.25';
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('input', { bubbles: true }));
}

describe('album catalog and URL navigation', () => {
  before(() => {
    cy.readFile('tests/fixtures/audio-2s.m4a', 'base64').then((data) => {
      audioBase64 = data;
    });
    cy.readFile('tests/fixtures/tiny-cover.webp', 'base64').then((data) => {
      coverBase64 = data;
    });
    cy.readFile('tests/fixtures/tiny-back.webp', 'base64').then((data) => {
      backBase64 = data;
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
    cy.intercept('GET', '**/albums/synthetic-long/album.json', (req) => {
      req.reply({ statusCode: 200, contentType: 'application/json', body: ALBUM_LONG });
    }).as('albumLong');
    cy.intercept('GET', '**/albums/synthetic-long-list/album.json', (req) => {
      req.reply({ statusCode: 200, contentType: 'application/json', body: ALBUM_LONG_LIST });
    }).as('albumLongList');
    cy.intercept('GET', '**/albums/synthetic-back/album.json', (req) => {
      req.reply({ statusCode: 200, contentType: 'application/json', body: ALBUM_BACK });
    }).as('albumBack');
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
    cy.intercept('GET', '**/albums/synthetic-long/artwork/*.webp', (req) => {
      req.reply({ statusCode: 200, contentType: 'image/webp', body: arrayBufferOf(coverBuffer()) });
    }).as('artworkLong');
    cy.intercept('GET', '**/albums/synthetic-long-list/artwork/*.webp', (req) => {
      req.reply({ statusCode: 200, contentType: 'image/webp', body: arrayBufferOf(coverBuffer()) });
    }).as('artworkLongList');
    cy.intercept('GET', '**/albums/synthetic-back/artwork/*.webp', (req) => {
      if (flags.failFront) {
        req.reply({ statusCode: 404, contentType: 'text/plain', headers: { 'cache-control': 'no-store' }, body: 'Not Found' });
        return;
      }
      req.reply({
        statusCode: 200,
        contentType: 'image/webp',
        headers: { 'cache-control': 'no-store' },
        body: arrayBufferOf(coverBuffer()),
      });
    }).as('artworkBackAlbum');
    // Declared after the wildcard so this more specific back-artwork route
    // takes precedence for back.webp.
    cy.intercept('GET', '**/albums/synthetic-back/artwork/back.webp', (req) => {
      // Failure flags are read when respond() runs, so a held (delayed)
      // request can be turned into a failure after the user cancels or
      // navigates away, before the gate releases it. failBackOnce is
      // consumed by the first response, letting a retry succeed.
      const respond = () => {
        if (flags.failBack || flags.failBackOnce) {
          flags.failBackOnce = false;
          req.reply({ statusCode: 404, contentType: 'text/plain', headers: { 'cache-control': 'no-store' }, body: 'Not Found' });
          return;
        }
        req.reply({
          statusCode: 200,
          contentType: 'image/webp',
          headers: { 'cache-control': 'no-store' },
          body: arrayBufferOf(backBuffer()),
        });
      };
      if (flags.delayBack && !delayedBackReleased) {
        return new Promise((resolveHeld) => {
          pendingDelayedBack.push(() => {
            respond();
            resolveHeld();
          });
          releaseDelayedBack = () => {
            delayedBackReleased = true;
            const releases = pendingDelayedBack.splice(0, pendingDelayedBack.length);
            releaseDelayedBack = null;
            for (const release of releases) release();
          };
        });
      }
      respond();
      return undefined;
    }).as('syntheticBackBack');
    cy.intercept('GET', '**/albums/synthetic-*/audio/*.m4a', replyAudio).as('syntheticMedia');
  });

  it('boot with two albums: catalog in source order with linked covers/captions, no transport, zero audio requests before intent', () => {
    cy.visit('/ousgroup/');
    expectCatalog();
    cy.get('[data-notice]').should('be.hidden');
    cy.title().should('eq', 'OusGroup');
    expectDefaultTheme();

    cy.get('[data-catalog-link]').should('have.length', 2);
    cy.get('[data-catalog-link]').should(($links) => {
      expect($links.map((_, el) => el.getAttribute('data-album-id')).get(), 'ids in catalog order').to.deep.eq([
        'synthetic-a',
        'synthetic-b',
      ]);
      expect($links.map((_, el) => el.getAttribute('href')).get(), 'real relative album hrefs').to.deep.eq([
        '?album=synthetic-a',
        '?album=synthetic-b',
      ]);
      expect($links.get(0).textContent.replace(/\s+/g, ' '), 'A caption').to.include('Artist A');
      expect($links.get(0).textContent.replace(/\s+/g, ' '), 'A caption').to.include('Album A');
      expect($links.get(0).textContent.replace(/\s+/g, ' '), 'A caption carries the year').to.include('2020');
      expect($links.get(1).textContent.replace(/\s+/g, ' '), 'B caption').to.include('Artist B');
      expect($links.get(1).textContent.replace(/\s+/g, ' '), 'B caption').to.include('Album B');
      expect($links.get(1).textContent.replace(/\s+/g, ' '), 'B has no releaseDate, so no year').to.not.match(/·\s*\d{4}/);
      // Artist and title are separate caption lines now (no literal
      // "Artist – Title" inline), with track count and a visible open
      // affordance; the accessible name still covers artist + title + href
      // destination in one link. The missing-date branch shows the neutral
      // Polish-friendly dash.
      for (const [link, artist, title] of [
        [$links.get(0), 'Artist A', 'Album A'],
        [$links.get(1), 'Artist B', 'Album B'],
      ]) {
        const text = link.textContent.replace(/\s+/g, ' ');
        expect(text, `${artist} accessible caption`).to.include(artist);
        expect(text, `${title} accessible caption`).to.include(title);
        expect(text, `${title} caption not the old inline form`).to.not.include(`${artist} – ${title}`);
        expect(text, `${title} track count`).to.include('2 utwory');
        expect(text, `${title} open affordance`).to.include('Otwórz album');
      }
      expect($links.get(0).querySelector('.catalog-year').textContent, 'A year caption').to.eq('2020');
      expect($links.get(1).querySelector('.catalog-year').textContent, 'B neutral year dash').to.eq('—');
      // Landing hierarchy: restrained OusGroup h1 + a Dyskografia heading.
      const doc = $links.get(0).ownerDocument;
      const headings = [...doc.querySelectorAll('[data-catalog-view] h1, [data-catalog-view] h2, [data-catalog-view] h3')]
        .map((el) => el.textContent.replace(/\s+/g, ' ').trim());
      expect(headings, 'catalog headings').to.include('OusGroup');
      expect(headings, 'catalog headings').to.include('Dyskografia');
    });

    // One native link per release covering artwork + caption, with the
    // manifest dimensions reserved and the front cover actually loaded.
    for (const id of ['synthetic-a', 'synthetic-b']) {
      cy.get(`${catalogLink(id)} [data-catalog-cover]`).should(($img) => {
        expect($img.prop('tagName'), `${id}: cover is an img`).to.eq('IMG');
        // Reserved dimensions are the manifest content attributes; the
        // width/height IDL properties reflect the rendered CSS size once
        // the responsive catalog image is visible (layout tests own rects).
        expect($img.get(0).getAttribute('width'), `${id}: manifest width reserved`).to.eq('128');
        expect($img.get(0).getAttribute('height'), `${id}: manifest height reserved`).to.eq('128');
        expect($img.prop('naturalWidth'), `${id}: cover loaded`).to.be.gt(0);
        expect($img.prop('currentSrc'), `${id}: front cover src`).to.include(`/albums/${id}/artwork/cover.webp`);
      });
      cy.get(`${catalogLink(id)} [data-catalog-cover-fallback]`).should('be.hidden');
    }

    // Browsing the catalog must not fetch any album audio, and the single
    // audio element must carry no source.
    expectNoAudioRequests();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc')).to.eq('');
      expect($audio.prop('paused')).to.eq(true);
      expect($audio.attr('preload')).to.eq('none');
    });
  });

  it('browse without listening: hover/focus/open/Back/Forward fetch no audio, navigation is pushState without reload, focus returns to the originating cover', () => {
    cy.visit('/ousgroup/');
    expectCatalog();

    // Hover and keyboard-focus every cover: still no audio, no view change.
    for (const id of ['synthetic-a', 'synthetic-b']) {
      cy.get(catalogLink(id)).trigger('mouseover').trigger('mouseenter').focus();
      cy.focused().should('have.attr', 'data-album-id', id);
    }
    expectNoAudioRequests();
    cy.get('[data-catalog-view]').should('be.visible');

    // Marker proves ordinary navigation below does not reload the document.
    cy.window().then((win) => {
      win.__catalogNavMarker = 'same-document';
    });

    openAlbum('synthetic-a');
    cy.location().should((loc) => {
      expect(loc.pathname).to.eq('/ousgroup/');
      expect(loc.search).to.eq('?album=synthetic-a');
    });
    cy.get('[data-artist]').should('have.text', 'Artist A');
    cy.get('[data-album-title]').should('have.text', 'Album A');
    expectIdle();
    expectNoAudioRequests();
    cy.window().should((win) => {
      expect(win.__catalogNavMarker, 'pushState navigation, no reload').to.eq('same-document');
    });

    cy.go('back');
    expectCatalog();
    cy.location().should((loc) => {
      expect(loc.search).to.eq('');
    });
    cy.focused().should('have.attr', 'data-album-id', 'synthetic-a');
    expectNoAudioRequests();

    cy.go('forward');
    expectAlbumReady();
    cy.location().should((loc) => {
      expect(loc.search).to.eq('?album=synthetic-a');
    });
    cy.get('[data-album-title]').should('have.text', 'Album A');
    expectIdle();
    expectNoAudioRequests();
    cy.window().should((win) => {
      expect(win.__catalogNavMarker, 'popstate without reload').to.eq('same-document');
    });
  });

  it('keyboard: Enter on a catalog link opens the album, Enter on the back link returns home with focus on the originating cover', () => {
    cy.visit('/ousgroup/');
    expectCatalog();

    cy.get(catalogLink('synthetic-b')).focus().type('{enter}');
    expectAlbumReady();
    cy.location().should((loc) => {
      expect(loc.search).to.eq('?album=synthetic-b');
    });
    cy.get('[data-artist]').should('have.text', 'Artist B');
    cy.get('[data-album-meta]').should(($meta) => {
      const text = $meta.text().replace(/\s+/g, ' ').trim();
      expect(text, 'B has no releaseDate, so no year in meta').to.not.include('2020');
      expect(text).to.include('2 utwory');
    });
    expectIdle();
    expectNoAudioRequests();

    cy.get('[data-back-link]').should('have.text', 'Wszystkie albumy').focus().type('{enter}');
    expectCatalog();
    cy.location().should((loc) => {
      expect(loc.search).to.eq('');
    });
    cy.focused().should('have.attr', 'data-album-id', 'synthetic-b');
    expectNoAudioRequests();
  });

  it('modified clicks are not intercepted: ctrl/meta/shift/middle leave URL, view and audio untouched in this tab', () => {
    cy.visit('/ousgroup/');
    expectCatalog();

    cy.get(catalogLink('synthetic-a')).then(($link) => {
      const el = $link.get(0);
      const win = el.ownerDocument.defaultView;
      const cases = [
        ['ctrl', { ctrlKey: true }],
        ['meta', { metaKey: true }],
        ['shift', { shiftKey: true }],
        ['middle', { button: 1 }],
      ];
      // A synthetic click dispatched on a real <a href> would otherwise be
      // followed in this tab by Electron (untrusted activation does not
      // model new-tab handling). A window bubble listener runs after the
      // app's catalog-list handler: it records whether the app already
      // called preventDefault(), then preventDefaults the synthetic event
      // itself so no same-tab navigation can happen. The recorded value
      // (false) is what proves the app left the click un-intercepted.
      const recordedDefaultPrevented = [];
      const recordAndBlockSynthetic = (event) => {
        if (event.target !== el) return;
        recordedDefaultPrevented.push(event.defaultPrevented);
        event.preventDefault();
      };
      win.addEventListener('click', recordAndBlockSynthetic);
      try {
        for (const [, init] of cases) {
          el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
        }
      } finally {
        win.removeEventListener('click', recordAndBlockSynthetic);
      }
      expect(recordedDefaultPrevented, 'every modified click reached window').to.have.length(cases.length);
      cases.forEach(([label], index) => {
        expect(recordedDefaultPrevented[index], `app did not intercept ${label} click`).to.eq(false);
      });
    });

    cy.location().should((loc) => {
      expect(loc.search).to.eq('');
    });
    expectCatalog();
    expectNoAudioRequests();
  });

  it('direct album entry: requested album only, no unrelated artwork requested, idle, reload keeps the album, back link returns to the catalog', () => {
    cy.visit('/ousgroup/?album=synthetic-b');
    expectAlbumReady();
    cy.get('[data-artist]').should('have.text', 'Artist B');
    cy.get('[data-album-title]').should('have.text', 'Album B');
    cy.get('[data-cover]').should(($img) => {
      expect($img.prop('currentSrc')).to.include('/albums/synthetic-b/artwork/cover.webp');
      expect($img.prop('alt')).to.eq('Cover B alt text');
    });
    cy.get('[data-cover]').should('be.visible');
    cy.get('[data-transport-art]').should('be.visible');
    expectIdle();
    expectNoAudioRequests();
    // Direct entry must not download the other album's cover. (Manifest
    // JSON for catalog resolution may load; artwork must not.)
    cy.get('@artworkA.all').should('have.length', 0);

    cy.reload();
    expectAlbumReady();
    cy.get('[data-album-title]').should('have.text', 'Album B');
    expectIdle();
    expectNoAudioRequests();

    backHome();
    cy.location().should((loc) => {
      expect(loc.search).to.eq('');
    });
    cy.get(catalogLink('synthetic-b')).should('be.visible');
  });

  it('unknown or malformed album ids fall back to the catalog with a Polish explanation that never echoes the id, and fetch no audio', () => {
    for (const raw of ['no-such-album', '..%2F..%2Fsecret', 'SYNTHETIC-A', 'synthetic-a%20x', '%3Cscript%3E']) {
      cy.visit(`/ousgroup/?album=${raw}`);
      expectCatalog();
      cy.get('[data-notice]').should('be.visible');
      cy.get('[data-status-text]').should(($text) => {
        const message = $text.text().replace(/\s+/g, ' ').trim();
        expect(message.length, `explanation present for ${raw}`).to.be.gt(0);
        expect(message, 'explanation is about the album').to.match(/album/i);
        const decoded = decodeURIComponent(raw);
        expect(message, 'requested id is never echoed').to.not.include(decoded);
        expect(message, 'no markup injection').to.not.include('<script>');
      });
      cy.title().should('eq', 'OusGroup');
      expectNoAudioRequests();
    }

    // Empty parameter is simply the catalog.
    cy.visit('/ousgroup/?album=');
    expectCatalog();
    cy.get('[data-catalog-link]').should('have.length', 2);
    expectNoAudioRequests();

    // Recovery is a working catalog: links still open albums afterwards.
    openAlbum('synthetic-a');
    cy.get('[data-album-title]').should('have.text', 'Album A');
    expectIdle();
  });

  it('single album in catalog: no catalog and no back link, direct album view, playback works in that album', () => {
    cy.then(() => {
      flags.albums = ['synthetic-a'];
    });
    cy.visit('/ousgroup/');
    expectAlbumReadyNoBack();
    cy.get('[data-catalog-view]').should('be.hidden');
    cy.get('[data-catalog-link]').should('have.length', 0);
    cy.get('[data-album-title]').should('have.text', 'Album A');
    expectIdle();
    expectNoAudioRequests();

    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();
    cy.get('[data-play-toggle]').click();
    expectPaused('/albums/synthetic-a/audio/01.m4a');
  });

  it('album chrome after opening B: header/cover/tracklist/credits/Media Session describe B, idle at track 01, no B audio fetched by browsing', () => {
    cy.visit('/ousgroup/');
    expectCatalog();
    openAlbum('synthetic-b');

    cy.get('[data-artist]').should('have.text', 'Artist B');
    cy.get('[data-album-title]').should('have.text', 'Album B');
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
      expect(text, 'album A credits absent').to.not.include('Anna A');
    });
    expectIdle();
    expectNoAudioRequests();
    cy.title().should('eq', 'Artist B – Album B · OusGroup');

    // Media Session follows the opened album (where supported): idle state.
    cy.window().should((win) => {
      if (!('mediaSession' in win.navigator) || typeof win.MediaMetadata === 'undefined') return;
      const session = win.navigator.mediaSession;
      expect(session.metadata, 'metadata exists').to.exist;
      expect(session.metadata.title, 'media title').to.eq('B One');
      expect(session.metadata.artist, 'media artist').to.eq('Artist B');
      expect(session.metadata.album, 'media album').to.eq('Album B');
      expect(session.playbackState, 'media state idle after opening').to.eq('none');
    });
  });

  it('inside album B after navigation: track click, pause/resume/seek work there and boundaries stay in-album', () => {
    cy.visit('/ousgroup/');
    expectCatalog();
    openAlbum('synthetic-b');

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

    // Last track of B: next disabled and a no-op (never leaves the album).
    cy.get('[data-next]').should('be.disabled');
    cy.get('[data-next]').click({ force: true });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc'), 'next at boundary does not leave the album').to.include('/albums/synthetic-b/audio/02.m4a');
    });
    cy.get('@syntheticMedia.all').should((interceptions) => {
      for (const interception of interceptions) {
        expect(interception.request.url, 'only album B audio ever fetched').to.include('/albums/synthetic-b/audio/');
      }
    });
  });

  it('auto progression and ended/replay stay inside the opened album', () => {
    cy.visit('/ousgroup/');
    expectCatalog();
    openAlbum('synthetic-b');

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

  it('Media Session action handlers: play/pause and next/previous follow player semantics, metadata/state update, and next on the final track does not wrap', () => {
    cy.visit('/ousgroup/', {
      onBeforeLoad(win) {
        installMediaSessionDouble(win);
      },
    });
    expectCatalog();
    openAlbum('synthetic-a');

    cy.window().should((win) => {
      const test = win.__mediaSessionTest;
      expect(test.actions(), 'registered Media Session actions').to.have.members([
        'play',
        'pause',
        'previoustrack',
        'nexttrack',
      ]);
      expect(test.state.metadata?.title, 'initial selected track metadata').to.eq('A One');
      expect(test.state.metadata?.artist, 'album artist metadata').to.eq('Artist A');
      expect(test.state.metadata?.album, 'album title metadata').to.eq('Album A');
      expect(test.state.playbackState, 'idle playback state').to.eq('none');
    });
    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('play'), 'play handler registered').to.eq(true);
    });
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();
    cy.window().should((win) => {
      expect(win.__mediaSessionTest.state.playbackState, 'playing state').to.eq('playing');
    });

    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('pause'), 'pause handler invoked').to.eq(true);
    });
    expectPaused('/albums/synthetic-a/audio/01.m4a');
    cy.window().should((win) => {
      expect(win.__mediaSessionTest.state.playbackState, 'paused state').to.eq('paused');
    });

    // Paused next/previous keep the paused intent and update metadata.
    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('nexttrack'), 'nexttrack handler invoked').to.eq(true);
    });
    expectPaused('/albums/synthetic-a/audio/02.m4a');
    cy.window().should((win) => {
      expect(win.__mediaSessionTest.state.metadata?.title, 'next selected track metadata').to.eq('A Two (Bonus Track)');
      expect(win.__mediaSessionTest.state.playbackState, 'paused next stays paused').to.eq('paused');
    });
    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('previoustrack'), 'previoustrack handler invoked').to.eq(true);
    });
    expectPaused('/albums/synthetic-a/audio/01.m4a');
    cy.window().should((win) => {
      expect(win.__mediaSessionTest.state.metadata?.title, 'previous metadata restored').to.eq('A One');
      expect(win.__mediaSessionTest.state.playbackState, 'paused previous stays paused').to.eq('paused');
    });

    // Explicit play resumes, then nexttrack while playing keeps the playing intent.
    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('play'), 'resume handler invoked').to.eq(true);
    });
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('nexttrack'), 'playing nexttrack invoked').to.eq(true);
    });
    expectPlaying('/albums/synthetic-a/audio/02.m4a');
    cy.window().should((win) => {
      expect(win.__mediaSessionTest.state.metadata?.title, 'playing next metadata').to.eq('A Two (Bonus Track)');
      expect(win.__mediaSessionTest.state.playbackState, 'playing next keeps playing').to.eq('playing');
    });

    let requestsAtEnd = 0;
    cy.get('@syntheticMedia.all').should((interceptions) => {
      requestsAtEnd = interceptions.length;
    });
    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('nexttrack'), 'nexttrack on final track handled').to.eq(true);
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'final track keeps playing').to.eq(false);
      expect($audio.prop('currentSrc'), 'final next does not wrap').to.include(
        '/albums/synthetic-a/audio/02.m4a',
      );
    });
    cy.get('[data-track-index="1"]').should('have.attr', 'aria-current', 'true');
    cy.window().should((win) => {
      expect(win.__mediaSessionTest.state.metadata?.title, 'final track metadata unchanged').to.eq('A Two (Bonus Track)');
    });
    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('pause'), 'pause handler still available').to.eq(true);
    });
    expectPaused('/albums/synthetic-a/audio/02.m4a');
    cy.get('@syntheticMedia.all').should((interceptions) => {
      expect(interceptions.length, 'no new audio request from final nexttrack').to.eq(requestsAtEnd);
    });
  });

  it('Media Session previously registered handlers are inert on the catalog, and after opening B handlers target the active album', () => {
    cy.visit('/ousgroup/', {
      onBeforeLoad(win) {
        installMediaSessionDouble(win);
      },
    });
    expectCatalog();
    openAlbum('synthetic-a');
    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('play'), 'album A play handler').to.eq(true);
    });
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();
    let requestsBeforeCatalog = 0;
    cy.get('@syntheticMedia.all').should((interceptions) => {
      requestsBeforeCatalog = interceptions.length;
      expect(requestsBeforeCatalog, 'album A requested audio').to.be.gte(1);
    });

    backHome();
    expectCatalog();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'catalog leaves audio paused').to.eq(true);
      expect($audio.prop('src'), 'catalog clears audio source').to.eq('');
      expect($audio.attr('src'), 'source attribute removed').to.not.exist;
    });
    cy.window().should((win) => {
      const test = win.__mediaSessionTest;
      expect(test.handlers.size, 'previously registered handlers remain captured').to.eq(4);
      expect(test.state.metadata, 'catalog clears Media Session metadata').to.eq(null);
      expect(test.state.playbackState, 'catalog clears playback state').to.eq('none');
    });

    cy.window().then((win) => {
      const test = win.__mediaSessionTest;
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack']) {
        expect(test.invoke(action), `stale ${action} handler is registered`).to.eq(true);
      }
    });
    cy.get('@syntheticMedia.all').should((interceptions) => {
      expect(interceptions.length, 'stale catalog handlers make no audio requests').to.eq(
        requestsBeforeCatalog,
      );
    });
    cy.get('[data-catalog-view]').should('be.visible');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'stale handlers cannot restart audio').to.eq(true);
      expect($audio.prop('src'), 'stale handlers cannot restore a source').to.eq('');
    });

    // Opening B retargets the already registered handlers to B, never A.
    openAlbum('synthetic-b');
    cy.window().then((win) => {
      const test = win.__mediaSessionTest;
      expect(test.handlers.size, 'handlers stay registered without duplicates').to.eq(4);
      expect(test.state.metadata?.title, 'B metadata on open').to.eq('B One');
      expect(test.invoke('play'), 'handler plays active album').to.eq(true);
    });
    expectPlaying('/albums/synthetic-b/audio/01.m4a');
    cy.window().then((win) => {
      expect(win.__mediaSessionTest.invoke('nexttrack'), 'handler next on active album').to.eq(true);
    });
    expectPlaying('/albums/synthetic-b/audio/02.m4a');
    cy.window().should((win) => {
      const test = win.__mediaSessionTest;
      expect(test.state.metadata?.title, 'B next track metadata').to.eq('B Two (Bonus Track)');
      expect(test.state.metadata?.artist, 'B artist metadata').to.eq('Artist B');
      expect(test.state.metadata?.album, 'B album metadata').to.eq('Album B');
      expect(test.state.playbackState, 'B playback state').to.eq('playing');
    });
    cy.get('@syntheticMedia.all').should((interceptions) => {
      const afterSwitch = interceptions.slice(requestsBeforeCatalog);
      expect(afterSwitch.length, 'B handlers requested audio').to.be.gte(1);
      for (const interception of afterSwitch) {
        expect(interception.request.url, 'post-switch audio stays in album B').to.include(
          '/albums/synthetic-b/audio/',
        );
      }
    });
  });

  it('Media Session unsupported actions and throwing metadata/state setters stay safe while playback handlers still work', () => {
    cy.visit('/ousgroup/', {
      onBeforeLoad(win) {
        installMediaSessionDouble(win, {
          unsupported: ['pause'],
          throwMetadata: true,
          throwPlaybackState: true,
        });
      },
    });
    expectCatalog();
    openAlbum('synthetic-a');
    cy.window().should((win) => {
      const test = win.__mediaSessionTest;
      expect(test.actions(), 'remaining actions register after an unsupported action throws').to.deep.eq([
        'play',
        'previoustrack',
        'nexttrack',
      ]);
    });
    cy.window().then((win) => {
      const test = win.__mediaSessionTest;
      expect(test.invoke('seekto'), 'unsupported/unregistered action is a safe no-op').to.eq(false);
      expect(test.invoke('play'), 'supported play handler works').to.eq(true);
    });
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    cy.window().then((win) => {
      const test = win.__mediaSessionTest;
      expect(test.invoke('pause'), 'unsupported pause action remains unregistered').to.eq(false);
      expect(test.invoke('nexttrack'), 'supported next handler still works').to.eq(true);
    });
    expectPlaying('/albums/synthetic-a/audio/02.m4a');
  });

  it('playback recovery at 390x844: late-track 404 error, blocked guidance and ended/restart stay fully in the viewport with the transport; retry/replay work on the same file without scrolling to the notice', () => {
    cy.viewport(390, 844);
    cy.then(() => {
      flags.albums = ['synthetic-long-list', 'synthetic-a'];
      flags.failLongTrack30 = true;
    });
    cy.visit('/ousgroup/?album=synthetic-long-list');
    expectAlbumReady();
    cy.get('[data-track-index]').should('have.length', 33);

    // The user scrolls deep into the long list and picks track 30, whose
    // M4A answers 404 (flag above, replyAudio). From here on nothing may
    // scroll the notice into view: geometry is asserted first, clicks last.
    cy.get('[data-track-index="29"]').scrollIntoView();
    cy.get('[data-track-index="29"]').click();
    cy.get('[data-status-text]').should(($text) => {
      const message = $text.text().replace(/\s+/g, ' ').trim();
      expect(message.length, 'playback error message present').to.be.gt(0);
      expect(message, 'playback error is the actual recoverable file error').to.match(/Nie udało się odtworzyć pliku/);
    });
    cy.get('[data-retry]').should('be.visible');
    cy.get('[data-retry]').should(($retry) => {
      expect($retry.length, 'exactly one retry button').to.eq(1);
      expect($retry.text().replace(/\s+/g, ' ').trim(), 'retry button label').to.eq('Spróbuj ponownie');
    });
    for (const selector of ['[data-notice]', '[data-status-text]', '[data-retry]', '[data-restart]']) {
      cy.get(selector).should('have.length', 1);
    }
    cy.get('[data-live]').should(($live) => {
      expect($live.length, 'exactly one live region').to.eq(1);
      expect($live.text(), 'live region announces the playback error').to.include('Błąd');
    });

    let scrollAtError = 0;
    cy.window().should((win) => {
      scrollAtError = win.scrollY;
      expect(scrollAtError, 'scrolled deep into the long list before the failure').to.be.gt(400);
    });
    // Red on current markup: the notice sits at the document top, ~a
    // viewport above this scroll position, while the fixed transport is
    // on screen. Cypress visibility/click would scroll to it and hide this.
    expectNoticeAndTransportInViewport('track 30 error', 29, '[data-retry]');
    cy.window().should((win) => {
      expect(win.scrollY, 'error appearance does not force-scroll away from the track').to.be.closeTo(scrollAtError, 4);
    });
    cy.focused().should('have.attr', 'data-track-index', '29');

    // Successful retry on the same canonical file, clicked only after the
    // in-viewport proof above (no scroll-into-view needed or performed).
    cy.then(() => {
      flags.failLongTrack30 = false;
    });
    cy.get('[data-retry]').click();
    expectPlaying('/albums/synthetic-long-list/audio/30.m4a');
    // Pause at once (the synthetic fixture is only ~2 s), then assert.
    cy.get('[data-play-toggle]').click();
    expectPaused('/albums/synthetic-long-list/audio/30.m4a');
    cy.get('[data-track-index="29"]').should('have.attr', 'aria-current', 'true');
    cy.window().should((win) => {
      expect(win.scrollY, 'retry click needs no scrolling').to.be.closeTo(scrollAtError, 4);
    });
    cy.get('[data-retry]').should('be.hidden');

    // Blocked-state guidance goes through the same notice: force a
    // NotAllowedError play() rejection (the held-play pattern above), and
    // require the guidance with the transport in the viewport, focus kept.
    cy.window().then((win) => {
      const proto = win.HTMLMediaElement.prototype;
      if (proto.__blockedPlayOrig) return;
      proto.__blockedPlayOrig = proto.play;
      proto.play = function blockedPlay() {
        const failure = new win.Error('blocked by test');
        failure.name = 'NotAllowedError';
        return win.Promise.reject(failure);
      };
    });
    cy.get('[data-play-toggle]').click();
    cy.get('[data-player]').should('have.attr', 'data-status', 'blocked');
    cy.get('[data-status-text]').should('contain.text', 'zablokowała odtwarzanie');
    expectNoticeAndTransportInViewport('blocked guidance', 29, null);
    cy.focused().should(($el) => {
      expect($el.attr('data-play-toggle'), 'focus stays on the play toggle in blocked state').to.eq('');
    });
    cy.window().then((win) => {
      const proto = win.HTMLMediaElement.prototype;
      if (proto.__blockedPlayOrig) {
        proto.play = proto.__blockedPlayOrig;
        delete proto.__blockedPlayOrig;
      }
    });
    cy.get('[data-play-toggle]').click();
    expectPlaying('/albums/synthetic-long-list/audio/30.m4a');

    // End of album: the ended notice and restart action must likewise be
    // in the viewport with the transport at this scroll position, and
    // replay must stay inside this album.
    cy.get('[data-track-index="32"]').click();
    expectPlaying('/albums/synthetic-long-list/audio/33.m4a');
    seekNearEnd();
    cy.get('[data-play-toggle]').should('have.attr', 'aria-label', 'Odtwórz album ponownie');
    cy.get('[data-status-text]').should('have.text', 'Koniec albumu.');
    cy.get('[data-restart]').should('be.visible').and('have.length', 1);
    let scrollAtEnded = 0;
    cy.window().should((win) => {
      scrollAtEnded = win.scrollY;
      expect(scrollAtEnded, 'still scrolled deep in the list at album end').to.be.gt(400);
    });
    expectNoticeAndTransportInViewport('album ended', 32, '[data-restart]');
    cy.get('[data-restart]').click();
    expectPlaying('/albums/synthetic-long-list/audio/01.m4a');
    cy.get('[data-track-index="0"]').should('have.attr', 'aria-current', 'true');
    cy.get('[data-album-title]').should('have.text', 'Long List Album');
    cy.window().should((win) => {
      expect(win.scrollY, 'restart click needs no scrolling').to.be.closeTo(scrollAtEnded, 4);
    });
  });

  it('leave during playback: returning home stops and clears audio, Space/pageshow cannot restart it, stale album chrome/Media Session/announcements are gone, volume/mute survive, and both albums reopen fresh', () => {
    let volumeChecked = false;
    let audioRequestsAtLeave = -1;
    cy.visit('/ousgroup/');
    expectCatalog();
    openAlbum('synthetic-a');
    // Synthetic A has no scoped theme: default palette, nothing leaked in.
    expectDefaultTheme();

    cy.get('[data-volume-box]').then(($box) => {
      if ($box.prop('hidden')) return;
      volumeChecked = true;
      setVolumeAndMute($box);
      $box.find('[data-mute]').get(0).click();
    });
    cy.get('#audio').should(($audio) => {
      if (volumeChecked) {
        expect($audio.prop('volume'), 'volume set before leaving').to.be.closeTo(0.25, 0.01);
        expect($audio.prop('muted'), 'muted before leaving').to.eq(true);
      }
    });

    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();
    cy.get('@syntheticMedia.all').should((interceptions) => {
      audioRequestsAtLeave = interceptions.length;
      expect(audioRequestsAtLeave, 'the played track was fetched').to.be.gte(1);
    });

    backHome();
    cy.location().should((loc) => {
      expect(loc.search).to.eq('');
    });
    cy.get('#audio').should('have.length', 1);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'playback stopped on return home').to.eq(true);
      expect($audio.prop('src'), 'src property cleared').to.eq('');
      expect($audio.attr('src'), 'src attribute removed').to.not.exist;
      if (volumeChecked) {
        expect($audio.prop('volume'), 'volume retained in the document').to.be.closeTo(0.25, 0.01);
        expect($audio.prop('muted'), 'mute retained in the document').to.eq(true);
      }
    });
    cy.title().should('eq', 'OusGroup');
    // Returning to the catalog resets any album theme to the default.
    expectDefaultTheme();
    cy.get('meta[name="description"]').should(($meta) => {
      expect($meta.attr('content'), 'catalog description carries no stale album').to.not.include('Album A');
    });
    cy.get('[data-live]').should(($live) => {
      const text = $live.text();
      expect(text, 'no stale track announcement').to.not.include('A One');
      expect(text, 'no stale album announcement').to.not.include('Album A');
    });
    cy.window().should((win) => {
      if (!('mediaSession' in win.navigator) || typeof win.MediaMetadata === 'undefined') return;
      const session = win.navigator.mediaSession;
      expect(session.metadata, 'stale Media Session metadata cleared').to.eq(null);
      expect(session.playbackState, 'Media Session idle on the catalog').to.eq('none');
    });
    cy.focused().should('have.attr', 'data-album-id', 'synthetic-a');

    // Global Space outside any control, and a pageshow resync, must not
    // restart the hidden player or fetch audio again.
    pressBackgroundSpace();
    cy.window().then((win) => {
      win.dispatchEvent(new win.Event('pageshow'));
    });
    cy.get('[data-catalog-view]').should('be.visible');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still silent after Space/pageshow').to.eq(true);
      expect($audio.prop('src'), 'still no source after Space/pageshow').to.eq('');
      expect($audio.attr('src'), 'src attribute still removed').to.not.exist;
    });
    cy.get('@syntheticMedia.all').should((interceptions) => {
      expect(interceptions.length, 'no new audio requests from Space/pageshow').to.eq(audioRequestsAtLeave);
    });

    // Opening B now shows only B, fresh idle, with volume/mute preserved,
    // and B plays normally afterwards.
    openAlbum('synthetic-b');
    cy.get('[data-album-title]').should('have.text', 'Album B');
    // Synthetic B (future/unknown theme) after A -> catalog -> B: still the
    // default palette, no scoped theme from any previous view leaks in.
    expectDefaultTheme();
    cy.get('[data-cover]').should(($img) => {
      expect($img.prop('currentSrc'), 'no stale A cover').to.include('/albums/synthetic-b/artwork/cover.webp');
    });
    expectIdle();
    cy.get('#audio').should(($audio) => {
      if (volumeChecked) {
        expect($audio.prop('volume'), 'volume preserved into B').to.be.closeTo(0.25, 0.01);
        expect($audio.prop('muted'), 'mute preserved into B').to.eq(true);
      }
    });
    cy.get('[data-mute]').should(($mute) => {
      if (volumeChecked) expect($mute.attr('aria-pressed'), 'mute UI preserved into B').to.eq('true');
    });
    cy.get('[data-play-toggle]').click();
    expectPlaying('/albums/synthetic-b/audio/01.m4a');
    cy.get('[data-play-toggle]').click();
    expectPaused('/albums/synthetic-b/audio/01.m4a');

    // Returning to A again is a fresh idle selection that plays normally.
    backHome();
    openAlbum('synthetic-a');
    cy.get('[data-album-title]').should('have.text', 'Album A');
    expectIdle();
    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();
  });

  it('late play() completion after leaving: a superseded play promise resolving late cannot restart hidden playback', () => {
    cy.visit('/ousgroup/');
    expectCatalog();
    openAlbum('synthetic-a');

    // Hold delivery of the next play() settlement to the app: the real
    // element starts, but the promise the player awaits only settles when
    // the test releases it (after navigation home).
    cy.window().then((win) => {
      const proto = win.HTMLMediaElement.prototype;
      if (proto.__heldPlayOrig) return;
      const orig = proto.play;
      proto.__heldPlayOrig = orig;
      proto.__heldPlayDeliveries = [];
      proto.play = function heldPlay() {
        const real = orig.call(this);
        let deliver;
        const gate = new Promise((resolve) => {
          deliver = resolve;
        });
        proto.__heldPlayDeliveries.push(deliver);
        return gate.then(() => real);
      };
    });
    cy.get('[data-play-toggle]').click();
    cy.window().should((win) => {
      const proto = win.HTMLMediaElement.prototype;
      expect(proto.__heldPlayDeliveries?.length, 'a play() attempt is being held').to.be.gte(1);
    });

    backHome();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'leaving pauses despite the pending play()').to.eq(true);
      expect($audio.prop('src'), 'source cleared despite the pending play()').to.eq('');
    });

    // Release the late completion (and restore the native play): the
    // superseded attempt must change nothing on the catalog.
    cy.window().then((win) => {
      const proto = win.HTMLMediaElement.prototype;
      if (proto.__heldPlayOrig) {
        proto.play = proto.__heldPlayOrig;
        delete proto.__heldPlayOrig;
      }
      for (const deliver of proto.__heldPlayDeliveries ?? []) deliver();
    });
    cy.get('[data-catalog-view]').should('be.visible');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'late play() completion does not restart playback').to.eq(true);
      expect($audio.prop('src'), 'late play() completion loads no source').to.eq('');
      expect($audio.attr('src'), 'src attribute still removed').to.not.exist;
    });
    cy.get('[data-notice]').should('be.hidden');

    // Reopening the same album works normally afterwards.
    openAlbum('synthetic-a');
    cy.get('[data-play-toggle]').click();
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();
  });

  it('rapid navigation home/albums lands idle on the final album with no audio fetched for intermediate browsing stops', () => {
    cy.visit('/ousgroup/');
    expectCatalog();
    openAlbum('synthetic-a');

    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();

    backHome();
    openAlbum('synthetic-b');
    backHome();
    openAlbum('synthetic-a');
    backHome();
    openAlbum('synthetic-b');

    cy.get('[data-album-title]').should('have.text', 'Album B');
    expectIdle();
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

  it('a seek preview in progress is abandoned when leaving to the catalog, and its stale completion applies nothing on re-entry', () => {
    cy.visit('/ousgroup/');
    expectCatalog();
    openAlbum('synthetic-b');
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

    backHome();

    // The stale gesture now completes against the hidden transport: it
    // must not seek, load or play anything.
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
      expect($audio.prop('src'), 'stale gesture loads nothing').to.eq('');
      expect($audio.attr('src'), 'src attribute still removed').to.not.exist;
      expect($audio.prop('paused'), 'still paused on the catalog').to.eq(true);
      expect($audio.prop('currentTime'), 'stale 1s preview target not applied').to.eq(0);
    });

    // Re-entry is fresh idle; the preview is gone.
    openAlbum('synthetic-b');
    expectIdle();
    cy.get('[data-elapsed]').should('have.text', '0:00');
  });

  it('same-view skip-link anchor and focus moves do not interrupt playback', () => {
    cy.visit('/ousgroup/');
    expectCatalog();
    openAlbum('synthetic-a');

    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-a/audio/01.m4a');
    expectProgress();

    let playingSrc = '';
    let timeBefore = 0;
    cy.get('#audio').should(($audio) => {
      playingSrc = $audio.prop('currentSrc');
      timeBefore = $audio.prop('currentTime');
    });

    // The skip link targets #play-toggle in the same view: focus moves,
    // hash changes, playback/source/position are untouched.
    cy.get('.skip-link').then(($link) => {
      $link.get(0).click();
    });
    cy.focused().should('have.id', 'play-toggle');
    cy.location().should((loc) => {
      expect(loc.hash).to.eq('#play-toggle');
      expect(loc.search).to.eq('?album=synthetic-a');
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'anchor navigation keeps playing').to.eq(false);
      expect($audio.prop('currentSrc'), 'anchor navigation keeps the source').to.eq(playingSrc);
      expect($audio.prop('currentTime'), 'anchor navigation does not jump position').to.be.gte(timeBefore - 0.35);
    });

    // Plain focus movement (to next, then blur) also changes nothing.
    cy.get('[data-next]').focus();
    cy.window().then((win) => {
      if (win.document.activeElement) win.document.activeElement.blur();
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'focus move keeps playing').to.eq(false);
      expect($audio.prop('currentSrc'), 'focus move keeps the source').to.eq(playingSrc);
    });
  });

  it('loading: delayed catalog shows the shared loading notice with both views and the transport hidden, then recovers to the catalog', () => {
    cy.then(() => {
      flags.delayCatalog = true;
    });
    cy.visit('/ousgroup/');
    // The catalog response is held by the promise gate until released
    // below, so the loading surface is stable for exactly as long as the
    // gate is held (no timer window to race).
    cy.get('[data-notice]').should('be.visible');
    cy.get('[data-status-text]').then(($text) => {
      expect($text.text().trim(), 'boot loading text').to.eq('Ładowanie albumów…');
    });
    cy.get('[data-catalog-view]').should('be.hidden');
    cy.get('[data-album-view]').should('be.hidden');
    cy.get('[data-player]').should('be.hidden');
    cy.get('[data-retry]').should('be.hidden');
    expectNoAudioRequests();

    cy.wrap(null).should(() => {
      expect(releaseDelayedCatalog, 'delayed catalog gate installed').to.be.a('function');
    });
    cy.then(() => releaseDelayedCatalog());
    expectCatalog();
    cy.get('[data-catalog-link]').should('have.length', 2);
  });

  it('catalog failure: shared notice visible without the transport, no misleading player; focused retry recovers to the catalog and moves focus to the first cover link', () => {
    cy.then(() => {
      flags.failCatalog = true;
    });
    cy.visit('/ousgroup/');
    cy.get('[data-status-text]').should('have.text', 'Nie udało się wczytać albumów.');
    cy.get('[data-notice]').should('be.visible');
    cy.get('[data-catalog-view]').should('be.hidden');
    cy.get('[data-album-view]').should('be.hidden');
    cy.get('[data-player]').should('be.hidden');
    cy.get('[data-retry]').should('be.visible');
    expectNoAudioRequests();

    cy.get('[data-retry]').focus();
    cy.then(() => {
      flags.failCatalog = false;
    });
    cy.get('[data-retry]').click();

    expectCatalog();
    cy.get('[data-catalog-link]').should('have.length', 2);
    cy.get('[data-notice]').should('be.hidden');
    // Focus was inside the notice; hiding it moves focus to the first
    // catalog link (the useful landing point on the catalog route).
    cy.focused().should('have.attr', 'data-album-id', 'synthetic-a');
  });

  it('album manifest failure: generic notice without the internal album slug, no player; retry recovers the full catalog', () => {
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
    cy.get('[data-catalog-view]').should('be.hidden');
    cy.get('[data-album-view]').should('be.hidden');
    cy.get('[data-player]').should('be.hidden');
    cy.get('[data-retry]').should('be.visible');
    expectNoAudioRequests();

    cy.then(() => {
      flags.failAlbumB = false;
    });
    cy.get('[data-retry]').click();
    expectCatalog();
    cy.get('[data-catalog-link]').should('have.length', 2);
  });

  it('album manifest failure on a direct album URL: retry recovers that same album (route preserved), not the catalog or first album', () => {
    cy.then(() => {
      flags.failAlbumB = true;
    });
    cy.visit('/ousgroup/?album=synthetic-b');
    cy.get('[data-status-text]').should('have.text', 'Nie udało się wczytać albumu.');
    cy.get('[data-player]').should('be.hidden');
    cy.get('[data-retry]').should('be.visible');

    cy.then(() => {
      flags.failAlbumB = false;
    });
    cy.get('[data-retry]').click();
    expectAlbumReady();
    cy.location().should((loc) => {
      expect(loc.search).to.eq('?album=synthetic-b');
    });
    cy.get('[data-album-title]').should('have.text', 'Album B');
    expectIdle();
  });

  it('delayed artwork in the catalog: the pending cover hides in place with an empty fallback (no stale cover), the link stays usable, then the image reveals', () => {
    cy.then(() => {
      flags.delayArtworkB = true;
    });
    cy.visit('/ousgroup/');
    expectCatalog();
    cy.get(catalogLink('synthetic-a')).should('be.visible');

    // The B artwork response is held by the intercept's promise gate until
    // the test releases it below (no timer); the caption/link chrome is
    // already in place while the artwork is still pending, and these
    // assertions are stable for exactly as long as the gate is held.
    cy.get(catalogLink('synthetic-b')).should(($link) => {
      expect($link.text().replace(/\s+/g, ' '), 'B caption readable while artwork pending').to.include('Album B');
      expect($link.attr('href')).to.eq('?album=synthetic-b');
    });
    cy.get(`${catalogLink('synthetic-b')} [data-catalog-cover]`).should('be.hidden');
    cy.get(`${catalogLink('synthetic-b')} [data-catalog-cover-fallback]`).should('be.visible').and('have.text', '');

    cy.wrap(null).should(() => {
      expect(releaseDelayedArtworkB, 'delayed artwork gate installed').to.be.a('function');
    });
    cy.then(() => releaseDelayedArtworkB());
    cy.get(`${catalogLink('synthetic-b')} [data-catalog-cover]`).should('be.visible');
    cy.get(`${catalogLink('synthetic-b')} [data-catalog-cover]`).should(($img) => {
      expect($img.prop('currentSrc'), 'cover currentSrc is album B artwork').to.include(
        '/albums/synthetic-b/artwork/cover.webp',
      );
    });
    cy.get(`${catalogLink('synthetic-b')} [data-catalog-cover-fallback]`).should('be.hidden');
  });

  it('delayed artwork on direct album entry: previous/none cover never flashes, chrome is in place, then the cover and transport art reveal together', () => {
    cy.then(() => {
      flags.delayArtworkB = true;
    });
    cy.visit('/ousgroup/?album=synthetic-b');
    expectAlbumReady();
    cy.get('[data-album-title]').should('have.text', 'Album B');
    cy.get('[data-artist]').should('have.text', 'Artist B');
    cy.get('[data-track-index="0"]').should('contain.text', 'B One');
    cy.get('[data-cover]').should('be.hidden');
    cy.get('[data-cover-fallback]').should('be.visible');
    cy.get('[data-cover-fallback]').should(($fallback) => {
      expect($fallback.text(), 'fallback surface is empty while loading (no stale cover, no alt yet)').to.eq('');
    });
    cy.get('[data-transport-art]').should('be.hidden');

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

  it('artwork failure: the catalog link stays readable and usable with the alt fallback, the album view falls back in place, and returning home keeps the link usable', () => {
    cy.then(() => {
      flags.failArtworkB = true;
    });
    cy.visit('/ousgroup/');
    expectCatalog();
    cy.get(catalogLink('synthetic-b')).should(($link) => {
      expect($link.text().replace(/\s+/g, ' '), 'caption still readable').to.include('Artist B');
      expect($link.text().replace(/\s+/g, ' '), 'caption still readable').to.include('Album B');
      expect($link.attr('href')).to.eq('?album=synthetic-b');
    });
    cy.get(`${catalogLink('synthetic-b')} [data-catalog-cover-fallback]`)
      .should('be.visible')
      .and('have.text', 'Cover B alt text');
    cy.get(`${catalogLink('synthetic-b')} [data-catalog-cover]`).should(($img) => {
      expect($img.prop('naturalWidth'), 'cover failed to load').to.eq(0);
    });

    openAlbum('synthetic-b');
    cy.get('[data-cover-fallback]').should('be.visible').and('have.text', 'Cover B alt text');
    cy.get('[data-cover]').should('be.hidden');
    cy.get('[data-transport-art]').should('be.hidden');
    cy.get('[data-album-title]').should('have.text', 'Album B');

    backHome();
    cy.get(catalogLink('synthetic-b')).should('be.visible').and('contain.text', 'Album B');
    cy.get(`${catalogLink('synthetic-b')} [data-catalog-cover-fallback]`)
      .should('be.visible')
      .and('have.text', 'Cover B alt text');
  });

  it('catalog hover preview: back img exists with no src on entry, mouse pointerenter loads it once and flips the cover to back, pointerleave restores front, layout box and proportions unchanged', () => {
    cy.then(() => {
      flags.albums = ['synthetic-back', 'synthetic-b'];
    });
    cy.visit('/ousgroup/');
    expectCatalog();
    // Precondition for the real-hover path (no stub): this Electron profile
    // must actually report a hover-capable fine pointer.
    cy.window().should((win) => {
      expect(
        win.matchMedia('(hover: hover) and (pointer: fine)').matches,
        'precondition: hover-capable fine pointer in the test browser',
      ).to.eq(true);
    });

    const coverBox = `${catalogLink('synthetic-back')} .catalog-cover`;
    const backImg = `${catalogLink('synthetic-back')} [data-catalog-back]`;
    // Entry state: back element present, nothing downloaded, front shown.
    cy.get(backImg).should(($img) => {
      expect($img.prop('tagName'), 'catalog back is an img').to.eq('IMG');
      expect($img.attr('src'), 'no back src before hover').to.not.exist;
      expect($img.prop('naturalWidth'), 'no back loaded before hover').to.eq(0);
    });
    expectCoverSide(coverBox, 'front');
    expectBackRequests(0);
    // Albums without a back manifest entry get no back element at all.
    cy.get(`${catalogLink('synthetic-b')} [data-catalog-back]`).should('not.exist');
    // Entry rendering: front is really shown at 128x128, back computed-hidden.
    expectImageState(`${catalogLink('synthetic-back')} [data-catalog-cover]`, {
      width: 128, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/cover.webp',
    });
    expectImageState(backImg, { width: 0, height: 0, opacity: '0', visibility: 'hidden' });

    let boxBefore;
    cy.get(coverBox).then(($box) => {
      boxBefore = $box.get(0).getBoundingClientRect();
    });

    dispatchLinkPointer('pointerenter', 'mouse');
    cy.get(backImg).should(($img) => {
      const el = $img.get(0);
      expect(el.getAttribute('src') ?? '', 'back src set on hover').to.include('/albums/synthetic-back/artwork/back.webp');
      expect(el.complete, 'back load complete').to.eq(true);
      expect(el.naturalWidth, 'back loaded').to.be.gt(0);
    });
    cy.get(backImg).should(($img) => {
      const el = $img.get(0);
      expect(el.ownerDocument.defaultView.getComputedStyle(el).objectFit, 'back object-fit contain').to.eq('contain');
    });
    expectCoverSide(coverBox, 'back');
    expectBackRequests(1);
    // Back is really rendered at its manifest 256x128 (not the front's
    // 128x128 buffer), contain-fitted, fully opaque/visible; front fades out.
    expectImageState(backImg, {
      width: 256, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/back.webp',
    });
    expectImageState(`${catalogLink('synthetic-back')} [data-catalog-cover]`, {
      width: 128, height: 128, opacity: '0',
    });
    cy.get(coverBox).should(($box) => {
      const rect = $box.get(0).getBoundingClientRect();
      expect(rect.width, 'cover box width unchanged on back').to.be.closeTo(boxBefore.width, 1);
      expect(rect.height, 'cover box height unchanged on back').to.be.closeTo(boxBefore.height, 1);
    });

    // A second pointerenter while already previewing must not re-download.
    dispatchLinkPointer('pointerenter', 'mouse');
    expectCoverSide(coverBox, 'back');
    expectBackRequests(1);

    dispatchLinkPointer('pointerleave', 'mouse');
    expectCoverSide(coverBox, 'front');
    expectImageState(`${catalogLink('synthetic-back')} [data-catalog-cover]`, {
      width: 128, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/cover.webp',
    });
    expectImageState(backImg, { width: 256, height: 128, opacity: '0', visibility: 'hidden' });
    expectNoAudioRequests();
  });

  it('catalog back preview never loads for touch pointers, keyboard focus, or when the hover media query does not match; touch/Enter activation opens the album directly', () => {
    cy.then(() => {
      flags.albums = ['synthetic-back', 'synthetic-b'];
    });
    cy.visit('/ousgroup/');
    expectCatalog();
    const coverBox = `${catalogLink('synthetic-back')} .catalog-cover`;

    // Touch pointerenter: no load, no side flip.
    dispatchLinkPointer('pointerenter', 'touch');
    expectCoverSide(coverBox, 'front');
    cy.get(`${catalogLink('synthetic-back')} [data-catalog-back]`).should(($img) => {
      expect($img.attr('src'), 'touch hover sets no back src').to.not.exist;
    });
    expectBackRequests(0);

    // Keyboard focus alone: no load either; Enter opens the album and the
    // album entry still does not fetch the back.
    cy.get(catalogLink('synthetic-back')).focus();
    cy.focused().should('have.attr', 'data-album-id', 'synthetic-back');
    expectCoverSide(coverBox, 'front');
    expectBackRequests(0);
    cy.focused().type('{enter}');
    expectAlbumReady();
    cy.get('[data-album-title]').should('have.text', 'Album Back');
    expectBackRequests(0);
    expectNoAudioRequests();

    backHome();
    expectCatalog();
    expectCoverSide(coverBox, 'front');

    // One-tap touch-style activation (DOM click only, no pointer hover)
    // opens the album directly — no two-tap gate.
    cy.get(catalogLink('synthetic-back')).then(($link) => {
      $link.get(0).click();
    });
    expectAlbumReady();
    cy.get('[data-album-title]').should('have.text', 'Album Back');
    expectBackRequests(0);
    backHome();

    // Hover media query not matching (stubbed before load): even a mouse
    // pointerenter must not load the back.
    cy.visit('/ousgroup/', {
      onBeforeLoad(win) {
        const original = win.matchMedia.bind(win);
        win.matchMedia = (query) =>
          query === '(hover: hover) and (pointer: fine)'
            ? { matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }
            : original(query);
      },
    });
    expectCatalog();
    cy.window().should((win) => {
      expect(win.matchMedia('(hover: hover) and (pointer: fine)').matches, 'stubbed media does not match').to.eq(false);
    });
    dispatchLinkPointer('pointerenter', 'mouse');
    expectCoverSide(coverBox, 'front');
    cy.get(`${catalogLink('synthetic-back')} [data-catalog-back]`).should(($img) => {
      expect($img.attr('src'), 'non-hover media sets no back src').to.not.exist;
    });
    expectBackRequests(0);
  });

  it('catalog hover failure: a failed back load leaves the front cover shown and the link fully usable', () => {
    cy.then(() => {
      flags.albums = ['synthetic-back', 'synthetic-b'];
      flags.failBack = true;
    });
    cy.visit('/ousgroup/');
    expectCatalog();
    const coverBox = `${catalogLink('synthetic-back')} .catalog-cover`;

    dispatchLinkPointer('pointerenter', 'mouse');
    // Wait until the failed load has actually been attempted and settled:
    // src was set (an untouched img is also complete/empty), load finished,
    // no image data. Then require front + usable link.
    cy.get(`${catalogLink('synthetic-back')} [data-catalog-back]`).should(($img) => {
      const el = $img.get(0);
      expect(el.getAttribute('src') ?? '', 'back load attempted').to.include('/albums/synthetic-back/artwork/back.webp');
      expect(el.complete, 'failed back load settled').to.eq(true);
      expect(el.naturalWidth, 'back failed to load').to.eq(0);
    });
    expectBackRequests(1);
    expectCoverSide(coverBox, 'front');
    cy.get(`${catalogLink('synthetic-back')} [data-catalog-cover]`).should('be.visible');
    cy.get(catalogLink('synthetic-back')).should('have.attr', 'href', '?album=synthetic-back');

    openAlbum('synthetic-back');
    cy.get('[data-album-title]').should('have.text', 'Album Back');
    expectNoAudioRequests();
  });

  it('album artwork toggle: front on entry with no back download, click/keyboard toggle front<->back with Polish labels and one load, playback/volume/Media Session untouched while playing', () => {
    cy.then(() => {
      flags.albums = ['synthetic-back', 'synthetic-b'];
    });
    cy.visit('/ousgroup/?album=synthetic-back', {
      onBeforeLoad(win) {
        installMediaSessionDouble(win);
      },
    });
    expectAlbumReady();

    const stage = '[data-cover-stage]';
    cy.get('[data-artwork-toggle]').should(($toggle) => {
      const el = $toggle.get(0);
      expect(el.tagName, 'toggle is a real button').to.eq('BUTTON');
      expect(el.getAttribute('aria-label'), 'initial toggle label').to.eq('Obróć na tylną okładkę');
      const visibleText = el.textContent.replace(/\s+/g, ' ').trim();
      expect(visibleText, 'visible toggle text').to.eq('Obróć');
      expect(el.getAttribute('aria-label'), 'accessible name includes visible label').to.include(visibleText);
      const rect = el.getBoundingClientRect();
      expect(rect.width, 'toggle touch width').to.be.gte(44);
      expect(rect.height, 'toggle touch height').to.be.gte(44);
    });
    expectCoverSide(stage, 'front');
    cy.get('[data-cover-back]').should(($img) => {
      expect($img.attr('src'), 'no back src on album entry').to.not.exist;
      expect($img.prop('naturalWidth'), 'no back loaded on entry').to.eq(0);
    });
    cy.get('[data-cover]').should('be.visible');
    expectBackRequests(0);
    expectArtworkToggle(FRONT_TOGGLE);
    expectImageState('[data-cover]', {
      width: 128, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/cover.webp',
    });
    expectImageState('[data-cover-back]', { width: 0, height: 0, opacity: '0', visibility: 'hidden' });

    // Start playback and set a known volume, then toggle synchronously and
    // prove nothing playback-related moved.
    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-back/audio/01.m4a');
    expectProgress();
    cy.get('[data-volume-box]').then(($box) => {
      if (!$box.prop('hidden')) setVolumeAndMute($box);
    });

    let stageBefore;
    cy.get(stage).then(($stage) => {
      stageBefore = $stage.get(0).getBoundingClientRect();
    });
    cy.get('#audio').then(($audio) => {
      const el = $audio.get(0);
      const win = el.ownerDocument.defaultView;
      const before = {
        currentTime: el.currentTime,
        volume: el.volume,
        src: el.currentSrc,
      };
      const toggle = win.document.querySelector('[data-artwork-toggle]');
      toggle.click();
      expect(el.paused, 'toggle does not pause').to.eq(false);
      expect(el.currentSrc, 'toggle keeps the playing src').to.eq(before.src);
      expect(el.currentTime, 'toggle does not rewind').to.be.gte(before.currentTime - 0.05);
      expect(el.volume, 'toggle keeps volume').to.eq(before.volume);
      const test = win.__mediaSessionTest;
      expect(test.state.metadata?.title, 'Media Session track unchanged by toggle').to.eq('Back One');
      expect(test.state.playbackState, 'Media Session state unchanged by toggle').to.eq('playing');
      expect(win.document.querySelector('[data-track-index="0"]').getAttribute('aria-current'), 'selected track unchanged').to.eq('true');
      // Freeze the 2s fixture here, synchronously, so the remaining toggle
      // assertions cannot race the track ending/auto-advancing.
      el.pause();
    });

    // Back shown: label flips, back loaded once, contain fit, stage stable.
    expectCoverSide(stage, 'back');
    cy.get('[data-artwork-toggle]').should('have.attr', 'aria-label', 'Obróć na przednią okładkę');
    cy.get('[data-cover-back]').should(($img) => {
      const el = $img.get(0);
      expect(el.currentSrc, 'back currentSrc').to.include('/albums/synthetic-back/artwork/back.webp');
      expect(el.complete, 'back complete').to.eq(true);
      expect(el.naturalWidth, 'back loaded').to.be.gt(0);
      expect(el.ownerDocument.defaultView.getComputedStyle(el).objectFit, 'back object-fit contain').to.eq('contain');
    });
    cy.get(stage).should(($stage) => {
      const rect = $stage.get(0).getBoundingClientRect();
      expect(rect.width, 'stage width unchanged on back').to.be.closeTo(stageBefore.width, 1);
      expect(rect.height, 'stage height unchanged on back').to.be.closeTo(stageBefore.height, 1);
    });
    expectBackRequests(1);
    expectArtworkToggle({ ...BACK_TOGGLE, live: 'Wyświetlono tylną okładkę.' });
    // Back really rendered at its manifest 256x128, front computed-hidden.
    expectImageState('[data-cover-back]', {
      width: 256, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/back.webp',
    });
    expectImageState('[data-cover]', { width: 128, height: 128, opacity: '0' });
    cy.get('[data-track-index]').should('have.length', 2);
    // Playback was paused synchronously inside the toggle callback above.
    expectPaused('/albums/synthetic-back/audio/01.m4a');

    // Click back to front: no second download, front really shown again.
    cy.get('[data-artwork-toggle]').click();
    expectCoverSide(stage, 'front');
    cy.get('[data-artwork-toggle]').should('have.attr', 'aria-label', 'Obróć na tylną okładkę');
    expectArtworkToggle(FRONT_TOGGLE);
    expectImageState('[data-cover]', {
      width: 128, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/cover.webp',
    });
    expectImageState('[data-cover-back]', { width: 256, height: 128, opacity: '0', visibility: 'hidden' });
    expectBackRequests(1);

    // Keyboard Enter -> back, Space -> front (native button activation),
    // still no new download.
    cy.get('[data-artwork-toggle]').focus();
    cy.focused().type('{enter}');
    expectCoverSide(stage, 'back');
    cy.get('[data-artwork-toggle]').should('have.attr', 'aria-label', 'Obróć na przednią okładkę');
    expectImageState('[data-cover-back]', {
      width: 256, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/back.webp',
    });
    cy.focused().type(' ');
    expectCoverSide(stage, 'front');
    cy.get('[data-artwork-toggle]').should('have.attr', 'aria-label', 'Obróć na tylną okładkę');
    expectBackRequests(1);
  });

  it('album artwork toggle failure offers a Ponów retry that reloads and shows the back; an album without back artwork hides the toggle', () => {
    cy.then(() => {
      flags.albums = ['synthetic-back', 'synthetic-b'];
      // Fail only the first back response: the retry below must succeed
      // through a genuinely new request.
      flags.failBackOnce = true;
    });
    cy.visit('/ousgroup/?album=synthetic-back');
    expectAlbumReady();
    expectArtworkToggle(FRONT_TOGGLE);
    cy.get('[data-artwork-toggle]').click();
    cy.get('[data-cover-back]').should(($img) => {
      const el = $img.get(0);
      expect(el.getAttribute('src') ?? '', 'toggle back load attempted').to.include('/albums/synthetic-back/artwork/back.webp');
      expect(el.complete, 'failed toggle load settled').to.eq(true);
      expect(el.naturalWidth, 'back failed to load').to.eq(0);
    });
    expectCoverSide('[data-cover-stage]', 'front');
    // Failure state: front really shown, retry offered in the toggle
    // itself (visible "Ponów" inside the accessible name), busy cleared,
    // Polish live announcement for the failure.
    expectArtworkToggle({
      label: 'Nie udało się wczytać tylnej okładki. Ponów',
      text: 'Ponów',
      busy: false,
      live: 'Nie udało się wczytać tylnej okładki. Spróbuj ponownie.',
    });
    expectImageState('[data-cover]', {
      width: 128, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/cover.webp',
    });
    cy.get('[data-cover-fallback]').should('be.hidden');
    expectBackRequests(1);
    // Container and playback stay usable after the failure.
    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-back/audio/01.m4a');
    cy.get('[data-play-toggle]').click();
    expectPaused('/albums/synthetic-back/audio/01.m4a');

    // Retry from the failure state: a second request, then the back is
    // really shown at 256x128 with the front label and success live text.
    cy.get('[data-artwork-toggle]').click();
    expectCoverSide('[data-cover-stage]', 'back');
    expectBackRequests(2);
    expectArtworkToggle({ ...BACK_TOGGLE, live: 'Wyświetlono tylną okładkę.' });
    expectImageState('[data-cover-back]', {
      width: 256, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/back.webp',
    });
    expectImageState('[data-cover]', { width: 128, height: 128, opacity: '0' });

    // No back in the manifest: toggle hidden/absent, stage stays front.
    cy.visit('/ousgroup/?album=synthetic-b');
    expectAlbumReady();
    cy.get('body').should(($body) => {
      const toggle = $body.get(0).querySelector('[data-artwork-toggle]');
      const hiddenOrAbsent = !toggle || toggle.hidden || toggle.getClientRects().length === 0;
      expect(hiddenOrAbsent, 'toggle hidden when manifest has no back').to.eq(true);
    });
    expectCoverSide('[data-cover-stage]', 'front');
    cy.get('[data-cover]').should('be.visible');
    expectImageState('[data-cover]', {
      width: 128, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-b/artwork/cover.webp',
    });
    cy.get('[data-track-index="0"]').click();
    expectPlaying('/albums/synthetic-b/audio/01.m4a');
  });

  it('front-cover failure fallback is hidden from assistive technology while a successful back cover is shown', () => {
    cy.then(() => {
      flags.albums = ['synthetic-back', 'synthetic-b'];
      flags.failFront = true;
    });
    cy.visit('/ousgroup/?album=synthetic-back');
    expectAlbumReady();
    cy.get('[data-cover]').should('be.hidden');
    cy.get('[data-cover-fallback]')
      .should('be.visible')
      .and('have.text', 'Back album front alt text')
      .and('not.have.attr', 'aria-hidden');
    cy.get('[data-artwork-toggle]').click();
    expectCoverSide('[data-cover-stage]', 'back');
    cy.get('[data-cover-back]').should('be.visible').and('not.have.attr', 'aria-hidden');
    expectImageState('[data-cover-back]', {
      width: 256, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/back.webp',
    });
    cy.get('[data-cover]').should('have.attr', 'aria-hidden', 'true');
    cy.get('[data-cover-fallback]').should('have.attr', 'aria-hidden', 'true');
    cy.get('[data-artwork-toggle]').click();
    expectCoverSide('[data-cover-stage]', 'front');
    cy.get('[data-cover-fallback]')
      .should('be.visible')
      .and('not.have.attr', 'aria-hidden');
  });

  it('pending album back load shows busy feedback; cancelling or navigating away leaves front state, and late success/failure never flips or announces', () => {
    cy.then(() => {
      flags.albums = ['synthetic-back', 'synthetic-b'];
      flags.delayBack = true;
    });
    cy.visit('/ousgroup/?album=synthetic-back');
    expectAlbumReady();
    const stage = '[data-cover-stage]';
    const toggle = '[data-artwork-toggle]';

    // Double toggle cancels the pending back load; its late completion
    // loads the image but must not flip or announce.
    cy.get(toggle).click();
    expectBackRequests(1);
    // Pending feedback: busy toggle with "Wczytuję" visible text and
    // loading aria-label, loading announcement, front really shown and
    // the back computed-hidden while its request is held.
    expectArtworkToggle({
      label: 'Wczytuję tylną okładkę',
      text: 'Wczytuję',
      busy: true,
      live: 'Wczytywanie tylnej okładki…',
    });
    expectImageState('[data-cover]', {
      width: 128, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/cover.webp',
    });
    cy.get('[data-cover-back]').should(($img) => {
      const style = $img.get(0).ownerDocument.defaultView.getComputedStyle($img.get(0));
      expect(style.opacity, 'pending back computed opacity').to.eq('0');
      expect(style.visibility, 'pending back computed visibility').to.eq('hidden');
    });
    cy.get(toggle).click();
    // Cancelled: busy cleared, front label/text back, cancel announced.
    expectArtworkToggle({ ...FRONT_TOGGLE, live: 'Anulowano wczytywanie tylnej okładki.' });
    cy.then(() => {
      releaseDelayedBack();
    });
    cy.wait('@syntheticBackBack');
    cy.get('[data-cover-back]').should(($img) => {
      expect($img.prop('complete'), 'late back load settled').to.eq(true);
      expect($img.prop('naturalWidth'), 'late back loaded at manifest width').to.eq(256);
    });
    expectCoverSide(stage, 'front');
    expectArtworkToggle({ ...FRONT_TOGGLE, live: 'Anulowano wczytywanie tylnej okładki.' });
    cy.get('[data-live]').should('not.contain.text', 'Wyświetlono tylną okładkę');

    // Navigation away before a delayed back settles: clearing src and the
    // album token keeps stale responses inert and the next album clean.
    backHome();
    expectCatalog();
    cy.then(() => {
      delayedBackReleased = false;
    });
    cy.get(catalogLink('synthetic-back')).focus().type('{enter}');
    expectAlbumReady();
    cy.get(toggle).click();
    expectBackRequests(2);
    expectArtworkToggle({
      label: 'Wczytuję tylną okładkę',
      text: 'Wczytuję',
      busy: true,
      live: 'Wczytywanie tylnej okładki…',
    });
    backHome();
    expectCatalog();
    cy.then(() => {
      releaseDelayedBack();
    });
    cy.wait('@syntheticBackBack');
    cy.get('[data-live]').should('not.contain.text', 'Wyświetlono tylną okładkę');
    cy.get(catalogLink('synthetic-b')).focus().type('{enter}');
    expectAlbumReady();
    cy.get('[data-album-title]').should('have.text', 'Album B');
    expectCoverSide(stage, 'front');
    cy.get('[data-cover-back]').should('not.have.attr', 'src');
    cy.get('[data-live]').should('not.contain.text', 'Wyświetlono tylną okładkę');
    backHome();
    expectCatalog();
    cy.get(catalogLink('synthetic-back')).focus().type('{enter}');
    expectAlbumReady();
    expectCoverSide(stage, 'front');
    cy.get('[data-cover-back]').should('not.have.attr', 'src');
    cy.get(toggle).should('have.attr', 'aria-label', 'Obróć na tylną okładkę');
    expectBackRequests(2);

    // Cancelled failure: the held request is turned into a 404 only when
    // the gate releases it, after the user already cancelled. It must
    // not announce the failure, offer retry, or change the artwork.
    cy.then(() => {
      delayedBackReleased = false;
      flags.failBack = false;
    });
    cy.get(toggle).click();
    expectBackRequests(3);
    expectArtworkToggle({
      label: 'Wczytuję tylną okładkę',
      text: 'Wczytuję',
      busy: true,
      live: 'Wczytywanie tylnej okładki…',
    });
    cy.get(toggle).click();
    expectArtworkToggle({ ...FRONT_TOGGLE, live: 'Anulowano wczytywanie tylnej okładki.' });
    cy.then(() => {
      flags.failBack = true;
      releaseDelayedBack();
    });
    cy.wait('@syntheticBackBack');
    cy.get('[data-cover-back]').should(($img) => {
      expect($img.prop('complete'), 'cancelled failed load settled').to.eq(true);
      expect($img.prop('naturalWidth'), 'cancelled back failed to load').to.eq(0);
    });
    expectCoverSide(stage, 'front');
    expectArtworkToggle({ ...FRONT_TOGGLE, live: 'Anulowano wczytywanie tylnej okładki.' });
    cy.get('[data-live]').should('not.contain.text', 'Nie udało się wczytać tylnej okładki');
    expectImageState('[data-cover]', {
      width: 128, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/cover.webp',
    });
    expectBackRequests(3);

    // Obsolete failure after navigation: same held-then-404 shape, but
    // the user navigates to the catalog while the request is pending.
    cy.then(() => {
      delayedBackReleased = false;
      flags.failBack = false;
    });
    cy.get(toggle).click();
    expectBackRequests(4);
    expectArtworkToggle({
      label: 'Wczytuję tylną okładkę',
      text: 'Wczytuję',
      busy: true,
      live: 'Wczytywanie tylnej okładki…',
    });
    backHome();
    expectCatalog();
    cy.then(() => {
      flags.failBack = true;
      releaseDelayedBack();
    });
    cy.wait('@syntheticBackBack');
    cy.get('[data-live]').should('not.contain.text', 'Nie udało się wczytać tylnej okładki');
    cy.get('[data-live]').should('not.contain.text', 'Wyświetlono tylną okładkę');
    cy.get(catalogLink('synthetic-b')).focus().type('{enter}');
    expectAlbumReady();
    cy.get('[data-album-title]').should('have.text', 'Album B');
    expectCoverSide(stage, 'front');
    cy.get('[data-cover-back]').should('not.have.attr', 'src');
    cy.get('[data-live]').should('not.contain.text', 'Nie udało się wczytać tylnej okładki');
    backHome();
    expectCatalog();
    cy.get(catalogLink('synthetic-back')).focus().type('{enter}');
    expectAlbumReady();
    expectCoverSide(stage, 'front');
    cy.get('[data-cover-back]').should('not.have.attr', 'src');
    expectArtworkToggle(FRONT_TOGGLE);
    expectBackRequests(4);
  });

  it('artwork side resets on catalog return and album switch: reopening shows front with the stale back src/loader cleared and no back download on entry', () => {
    cy.then(() => {
      flags.albums = ['synthetic-back', 'synthetic-b'];
    });
    cy.visit('/ousgroup/');
    expectCatalog();

    const openAlbumWithoutHover = (id) => {
      cy.get(catalogLink(id)).focus().type('{enter}');
      expectAlbumReady();
    };
    openAlbumWithoutHover('synthetic-back');
    cy.get('[data-artwork-toggle]').click();
    expectCoverSide('[data-cover-stage]', 'back');
    expectBackRequests(1);

    backHome();
    expectCatalog();

    // Reopen the same album: front, initial label, back src cleared, and
    // entry itself downloads no back (count stays at the earlier one).
    openAlbumWithoutHover('synthetic-back');
    expectCoverSide('[data-cover-stage]', 'front');
    cy.get('[data-artwork-toggle]').should('have.attr', 'aria-label', 'Obróć na tylną okładkę');
    cy.get('[data-cover-back]').should(($img) => {
      expect($img.attr('src'), 'stale back src cleared on reopen').to.not.exist;
    });
    expectBackRequests(1);

    // Switch albums and come back: still front, still no entry download.
    backHome();
    openAlbumWithoutHover('synthetic-b');
    cy.get('[data-album-title]').should('have.text', 'Album B');
    backHome();
    openAlbumWithoutHover('synthetic-back');
    expectCoverSide('[data-cover-stage]', 'front');
    cy.get('[data-cover-back]').should(($img) => {
      expect($img.attr('src'), 'back src cleared after album switch round-trip').to.not.exist;
    });
    expectBackRequests(1);
  });

  // Reduced-motion CSS behaviour is covered for real (Playwright
  // reducedMotion emulation) in tests/mobile/bootstrap.test.mjs; a stubbed
  // matchMedia here cannot emulate the CSS media query.
  it('artwork stage stays stable at 320px and in short landscape and the toggle keeps a 44px target', () => {
    const expectStageStableAcrossToggle = (label) => {
      let before;
      cy.get('[data-cover-stage]').then(($stage) => {
        before = $stage.get(0).getBoundingClientRect();
        const toggleRect = $stage
          .get(0)
          .ownerDocument.querySelector('[data-artwork-toggle]')
          .getBoundingClientRect();
        expect(toggleRect.width, `${label}: toggle width`).to.be.gte(44);
        expect(toggleRect.height, `${label}: toggle height`).to.be.gte(44);
      });
      cy.get('[data-artwork-toggle]').click();
      expectCoverSide('[data-cover-stage]', 'back');
      expectImageState('[data-cover-back]', {
        width: 256, height: 128, opacity: '1', visibility: 'visible', urlPart: '/albums/synthetic-back/artwork/back.webp',
      });
      cy.window().should((win) => {
        const rect = win.document.querySelector('[data-cover-stage]').getBoundingClientRect();
        expect(rect.width, `${label}: stage width stable`).to.be.closeTo(before.width, 1);
        expect(rect.height, `${label}: stage height stable`).to.be.closeTo(before.height, 1);
        expect(win.document.documentElement.scrollWidth, `${label}: no horizontal overflow`).to.be.lte(win.innerWidth + 1);
      });
    };

    cy.then(() => {
      flags.albums = ['synthetic-back', 'synthetic-b'];
    });
    cy.viewport(320, 568);
    cy.visit('/ousgroup/?album=synthetic-back');
    expectAlbumReady();
    expectStageStableAcrossToggle('320x568');

    cy.viewport(568, 320);
    cy.visit('/ousgroup/?album=synthetic-back');
    expectAlbumReady();
    // Re-entered front (fresh visit): stage is front again before toggling.
    expectCoverSide('[data-cover-stage]', 'front');
    expectStageStableAcrossToggle('568x320 landscape');
  });

  it('catalog layout on desktop: covers side by side, uncropped, no horizontal overflow', () => {
    cy.viewport(1024, 768);
    cy.visit('/ousgroup/');
    expectCatalog();

    let rectA;
    let rectB;
    cy.get(catalogLink('synthetic-a')).then(($link) => {
      rectA = $link.get(0).getBoundingClientRect();
    });
    cy.get(catalogLink('synthetic-b')).then(($link) => {
      rectB = $link.get(0).getBoundingClientRect();
    });
    cy.wrap(null).should(() => {
      expect(rectB.left, 'B sits beside A on desktop').to.be.gte(rectA.right - 1);
      expect(Math.abs(rectB.top - rectA.top), 'covers share the desktop row').to.be.lte(2);
      expect(rectA.width, 'A cover link has real width').to.be.gt(200);
    });
    for (const id of ['synthetic-a', 'synthetic-b']) {
      cy.get(`${catalogLink(id)} [data-catalog-cover]`).should(($img) => {
        const el = $img.get(0);
        const rect = el.getBoundingClientRect();
        expect(rect.width, `${id}: rendered cover width`).to.be.gt(0);
        expect(rect.height, `${id}: cover is uncropped (square 128x128 manifest)`).to.be.closeTo(rect.width, 2);
        expect(el.naturalWidth, `${id}: natural size`).to.eq(128);
      });
    }
    cy.window().should((win) => {
      expect(win.document.documentElement.scrollWidth, 'no horizontal overflow on desktop').to.be.lte(win.innerWidth + 1);
    });
  });

  it('catalog layout at 320px: covers stack, links are comfortable touch targets inside the viewport, keyboard focus lands, no horizontal overflow', () => {
    cy.viewport(320, 568);
    cy.visit('/ousgroup/');
    expectCatalog();

    let rectA;
    let rectB;
    cy.get(catalogLink('synthetic-a')).then(($link) => {
      rectA = $link.get(0).getBoundingClientRect();
    });
    cy.get(catalogLink('synthetic-b')).then(($link) => {
      rectB = $link.get(0).getBoundingClientRect();
    });
    cy.wrap(null).should(() => {
      expect(rectB.top, 'B stacks below A on narrow screens').to.be.gte(rectA.bottom - 1);
    });
    for (const id of ['synthetic-a', 'synthetic-b']) {
      cy.get(catalogLink(id)).then(($link) => {
        const rect = $link.get(0).getBoundingClientRect();
        expect(rect.left, `${id}: inside viewport`).to.be.gte(0);
        expect(rect.right, `${id}: inside viewport`).to.be.lte(321);
        expect(rect.height, `${id}: comfortable touch target`).to.be.gte(44);
      });
    }
    cy.get(catalogLink('synthetic-b')).focus();
    cy.focused().should('have.attr', 'data-album-id', 'synthetic-b');
    cy.window().should((win) => {
      expect(win.document.documentElement.scrollWidth, 'no horizontal overflow at 320px').to.be.lte(win.innerWidth + 1);
    });

    openAlbum('synthetic-b');
    cy.window().should((win) => {
      expect(win.document.documentElement.scrollWidth, 'no horizontal overflow in album at 320px').to.be.lte(win.innerWidth + 1);
    });
    cy.get('[data-play-toggle]').click();
    expectPlaying('/albums/synthetic-b/audio/01.m4a');
    expectProgress();
  });

  it('long catalog text wraps without overflow at 320px and the album still opens and plays', () => {
    cy.then(() => {
      flags.albums = ['synthetic-a', 'synthetic-long'];
    });
    cy.viewport(320, 568);
    cy.visit('/ousgroup/');
    expectCatalog();
    cy.get(catalogLink('synthetic-long')).should(($link) => {
      const text = $link.text().replace(/\s+/g, ' ');
      expect(text, 'long artist in caption').to.include('Artystka z Bardzo Długim Nazwiskiem');
      expect(text, 'long title in caption').to.include('Album o Bardzo Długim Tytule');
    });
    cy.get(catalogLink('synthetic-long')).then(($link) => {
      const rect = $link.get(0).getBoundingClientRect();
      expect(rect.left, 'long link inside viewport').to.be.gte(0);
      expect(rect.right, 'long link inside viewport').to.be.lte(321);
    });
    cy.window().should((win) => {
      expect(win.document.documentElement.scrollWidth, 'no horizontal overflow with long text').to.be.lte(win.innerWidth + 1);
    });

    openAlbum('synthetic-long');
    cy.get('[data-album-title]').should(($title) => {
      expect($title.text(), 'long album title in place').to.include('Album o Bardzo Długim Tytule');
      const rect = $title.get(0).getBoundingClientRect();
      expect(rect.right, 'long title inside viewport').to.be.lte(321);
    });
    cy.window().should((win) => {
      expect(win.document.documentElement.scrollWidth, 'no horizontal overflow in long album').to.be.lte(win.innerWidth + 1);
    });
    cy.get('[data-play-toggle]').click();
    expectPlaying('/albums/synthetic-long/audio/01.m4a');
    expectProgress();
  });

  it('narrow transport is naturally sized at <=340px (budget 180px at 320x568), with long titles and ordinary widths not overlapping or overflowing', () => {
    const expectNaturalTransport = (label, { narrow }) => {
      cy.window().should((win) => {
        const doc = win.document;
        const transport = doc.querySelector('[data-player]').getBoundingClientRect();
        const track = doc.querySelector('.transport-track').getBoundingClientRect();
        const meta = doc.querySelector('.transport-meta').getBoundingClientRect();
        const controls = doc.querySelector('.transport-controls').getBoundingClientRect();
        const title = doc.querySelector('[data-now-title]');
        const titleRect = title.getBoundingClientRect();
        const seek = doc.querySelector('[data-seek]').getBoundingClientRect();
        expect(transport.height, `${label}: transport has usable content`).to.be.gte(90);
        if (narrow) {
          expect(transport.height, `${label}: compact transport height`).to.be.lte(180);
        } else {
          expect(transport.height, `${label}: ordinary row layout height`).to.be.lte(260);
        }
        expect(transport.bottom, `${label}: transport fixed to bottom`).to.be.closeTo(
          win.innerHeight,
          1,
        );
        const transportWidth = doc.documentElement.clientWidth;
        expect(transport.left, `${label}: transport spans viewport (left)`).to.be.lte(1);
        expect(transport.width, `${label}: transport spans viewport`).to.be.closeTo(
          transportWidth,
          1,
        );
        expect(doc.documentElement.scrollWidth, `${label}: no horizontal overflow`).to.be.lte(
          win.innerWidth + 1,
        );
        expect(title.textContent, `${label}: long track label rendered`).to.include('Bardzo Długi');
        expect(title.scrollWidth, `${label}: title wraps inside its box`).to.be.lte(
          title.clientWidth + 1,
        );
        expect(titleRect.right, `${label}: title stays inside viewport`).to.be.lte(
          win.innerWidth + 1,
        );
        const overlapX =
          Math.min(track.right, controls.right) - Math.max(track.left, controls.left);
        const overlapY =
          Math.min(track.bottom, controls.bottom) - Math.max(track.top, controls.top);
        expect(
          overlapX <= 0 || overlapY <= 0,
          `${label}: track metadata and controls do not overlap`,
        ).to.eq(true);
        if (narrow) {
          // Column layout: the metadata box itself is content-sized (the old
          // 8em vertical flex basis created ~128px of empty track space).
          expect(track.height, `${label}: track box is content-sized`).to.be.closeTo(
            meta.height,
            2,
          );
          expect(Math.abs(meta.top - track.top), `${label}: no empty space above meta`).to.be.lte(
            2,
          );
          expect(
            Math.abs(track.bottom - meta.bottom),
            `${label}: no empty space below meta`,
          ).to.be.lte(2);
          expect(controls.top - track.bottom, `${label}: compact gap above controls`)
            .to.be.gte(-1)
            .and.lte(12);
        } else {
          expect(controls.left - track.right, `${label}: controls beside track`).to.be.gte(-1);
        }
        for (const selector of [
          '[data-prev]',
          '[data-play-toggle]',
          '[data-next]',
          '[data-seek]',
        ]) {
          const rect = doc.querySelector(selector).getBoundingClientRect();
          expect(rect.width, `${label}: ${selector} touch width`).to.be.gte(40);
          expect(rect.height, `${label}: ${selector} touch height`).to.be.gte(40);
          expect(rect.top, `${label}: ${selector} inside transport (top)`).to.be.gte(
            transport.top - 1,
          );
          expect(rect.bottom, `${label}: ${selector} inside viewport (bottom)`).to.be.lte(
            win.innerHeight + 1,
          );
          expect(rect.left, `${label}: ${selector} inside viewport (left)`).to.be.gte(-1);
          expect(rect.right, `${label}: ${selector} inside viewport (right)`).to.be.lte(
            win.innerWidth + 1,
          );
        }
        expect(seek.width, `${label}: seek width`).to.be.gt(80);
      });
    };

    cy.then(() => {
      flags.albums = ['synthetic-a', 'synthetic-long'];
    });
    cy.viewport(320, 568);
    cy.visit('/ousgroup/?album=synthetic-long');
    expectAlbumReady();
    cy.get('[data-track-index="0"]').should('contain.text', 'Bardzo Długi Tytuł');
    expectNaturalTransport('320x568', { narrow: true });

    // At 320x480 the compact transport leaves usable content above it, and
    // playback controls remain reachable.
    cy.viewport(320, 480);
    expectNaturalTransport('320x480', { narrow: true });
    cy.window().should((win) => {
      const doc = win.document;
      const transport = doc.querySelector('[data-player]').getBoundingClientRect();
      const clearance = parseFloat(
        win.getComputedStyle(doc.documentElement).getPropertyValue('--transport-clearance'),
      );
      expect(clearance, '320x480: bottom clearance covers transport height').to.be.gte(
        transport.height - 1,
      );
    });
    cy.window().then((win) => {
      win.scrollTo(0, win.document.documentElement.scrollHeight);
    });
    cy.get('[data-track-index="0"]').should(($row) => {
      const row = $row.get(0).getBoundingClientRect();
      const transport = $row.get(0).ownerDocument
        .querySelector('[data-player]')
        .getBoundingClientRect();
      expect(row.top, '320x480: first track row reachable (top)').to.be.gte(-1);
      expect(row.bottom, '320x480: first track row clears the transport').to.be.lte(
        transport.top + 1,
      );
    });
    cy.get('[data-play-toggle]').click();
    expectPlaying('/albums/synthetic-long/audio/01.m4a');
    cy.get('[data-play-toggle]').click();
    expectPaused('/albums/synthetic-long/audio/01.m4a');

    // Exactly at the breakpoint and immediately above it: compact column then
    // the ordinary row layout, both without overlap.
    cy.viewport(340, 568);
    expectNaturalTransport('340x568', { narrow: true });
    cy.viewport(341, 568);
    expectNaturalTransport('341x568', { narrow: false });
    cy.viewport(390, 844);
    expectNaturalTransport('390x844', { narrow: false });
    cy.viewport(1280, 720);
    expectNaturalTransport('1280x720', { narrow: false });
  });

  it('narrow error and blocked notices at 320px stay readable and actionable without empty transport space or overflow', () => {
    const expectNoticeLayout = (label, { actionSelector }) => {
      cy.window().should((win) => {
        const doc = win.document;
        const transport = doc.querySelector('[data-player]').getBoundingClientRect();
        const track = doc.querySelector('.transport-track').getBoundingClientRect();
        const meta = doc.querySelector('.transport-meta').getBoundingClientRect();
        const controls = doc.querySelector('.transport-controls').getBoundingClientRect();
        const notice = doc.querySelector('[data-notice]');
        const noticeRect = notice.getBoundingClientRect();
        const text = doc.querySelector('[data-status-text]');
        const textRect = text.getBoundingClientRect();
        const progress = doc.querySelector('.transport-progress').getBoundingClientRect();
        expect(notice.hidden, `${label}: notice visible`).to.eq(false);
        expect(text.textContent.length, `${label}: notice text non-empty`).to.be.gt(0);
        expect(text.scrollWidth, `${label}: notice text wraps`).to.be.lte(text.clientWidth + 1);
        expect(textRect.left, `${label}: notice text inside viewport (left)`).to.be.gte(-1);
        expect(textRect.right, `${label}: notice text inside viewport (right)`).to.be.lte(
          win.innerWidth + 1,
        );
        expect(textRect.height, `${label}: notice text readable height`).to.be.gt(20);
        expect(noticeRect.right, `${label}: notice inside viewport`).to.be.lte(win.innerWidth + 1);
        expect(progress.top - noticeRect.bottom, `${label}: no empty gap after notice`)
          .to.be.gte(-1)
          .and.lte(20);
        // The track box stays content-sized in the face of long notices.
        expect(track.height, `${label}: track still content-sized`).to.be.closeTo(
          meta.height,
          2,
        );
        expect(controls.top - track.bottom, `${label}: compact gap above controls`)
          .to.be.gte(-1)
          .and.lte(12);
        expect(doc.documentElement.scrollWidth, `${label}: no horizontal overflow`).to.be.lte(
          win.innerWidth + 1,
        );
        expect(transport.bottom, `${label}: transport anchored`).to.be.closeTo(
          win.innerHeight,
          1,
        );
        const play = doc.querySelector('[data-play-toggle]').getBoundingClientRect();
        expect(play.width, `${label}: play control usable width`).to.be.gte(44);
        expect(play.height, `${label}: play control usable height`).to.be.gte(44);
        expect(play.top, `${label}: play control inside viewport (top)`).to.be.gte(
          transport.top - 1,
        );
        expect(play.bottom, `${label}: play control inside viewport (bottom)`).to.be.lte(
          win.innerHeight + 1,
        );
        if (actionSelector) {
          const action = doc.querySelector(actionSelector);
          expect(action.hidden, `${label}: recovery action visible`).to.eq(false);
          const actionRect = action.getBoundingClientRect();
          expect(actionRect.height, `${label}: recovery action touch height`).to.be.gte(44);
          expect(actionRect.width, `${label}: recovery action touch width`).to.be.gte(44);
          expect(actionRect.left, `${label}: recovery action inside viewport (left)`).to.be.gte(-1);
          expect(actionRect.right, `${label}: recovery action inside viewport (right)`).to.be.lte(
            win.innerWidth + 1,
          );
          expect(actionRect.top, `${label}: recovery action inside viewport (top)`).to.be.gte(
            transport.top - 1,
          );
          expect(actionRect.bottom, `${label}: recovery action inside viewport (bottom)`).to.be.lte(
            win.innerHeight + 1,
          );
        }
      });
    };

    cy.then(() => {
      flags.albums = ['synthetic-long-list', 'synthetic-a'];
      flags.failLongTrack30 = true;
    });
    cy.viewport(320, 568);
    cy.visit('/ousgroup/?album=synthetic-long-list');
    expectAlbumReady();
    cy.get('[data-player]').should(($player) => {
      expect($player.get(0).getBoundingClientRect().height, 'normal transport budget')
        .to.be.lte(180);
    });

    cy.get('[data-track-index="29"]').scrollIntoView();
    cy.get('[data-track-index="29"]').click();
    cy.get('[data-status-text]').should(($text) => {
      expect($text.text().trim(), 'media error message').to.match(/Nie udało się odtworzyć pliku/);
    });
    cy.get('[data-retry]').should('be.visible');
    expectNoticeLayout('320x568 error', { actionSelector: '[data-retry]' });
    cy.viewport(320, 480);
    expectNoticeLayout('320x480 error', { actionSelector: '[data-retry]' });
    // The page above the error transport remains navigable at 320x480.
    cy.scrollTo('top');
    cy.window().should((win) => {
      const doc = win.document;
      const title = doc.querySelector('.album-title').getBoundingClientRect();
      const transport = doc.querySelector('[data-player]').getBoundingClientRect();
      expect(win.scrollY, '320x480 error: scrolled to top').to.be.lte(1);
      expect(title.height, '320x480 error: album heading visible height').to.be.gt(0);
      expect(title.top, '320x480 error: album heading starts in viewport').to.be.gte(-1);
      expect(title.bottom, '320x480 error: album heading clears transport').to.be.lte(
        transport.top - 1,
      );
      expect(doc.documentElement.scrollHeight > win.innerHeight, '320x480 error: page scrollable')
        .to.eq(true);
    });

    cy.then(() => {
      flags.failLongTrack30 = false;
    });
    cy.get('[data-retry]').click();
    expectPlaying('/albums/synthetic-long-list/audio/30.m4a');
    cy.get('[data-play-toggle]').click();
    expectPaused('/albums/synthetic-long-list/audio/30.m4a');

    // Blocked autoplay guidance goes through the same compact transport and
    // keeps the play control actionable.
    cy.viewport(320, 568);
    cy.window().then((win) => {
      const proto = win.HTMLMediaElement.prototype;
      if (proto.__blockedPlayOrig) return;
      proto.__blockedPlayOrig = proto.play;
      proto.play = function blockedPlay() {
        const failure = new win.Error('blocked by test');
        failure.name = 'NotAllowedError';
        return win.Promise.reject(failure);
      };
    });
    cy.get('[data-play-toggle]').click();
    cy.get('[data-player]').should('have.attr', 'data-status', 'blocked');
    cy.get('[data-status-text]').should('contain.text', 'zablokowała odtwarzanie');
    expectNoticeLayout('320x568 blocked', { actionSelector: null });
    cy.window().then((win) => {
      const proto = win.HTMLMediaElement.prototype;
      if (proto.__blockedPlayOrig) {
        proto.play = proto.__blockedPlayOrig;
        delete proto.__blockedPlayOrig;
      }
    });
    cy.get('[data-play-toggle]').click();
    expectPlaying('/albums/synthetic-long-list/audio/30.m4a');
  });

  it('catalog reserves no transport bottom space and returning restores scroll and focus to the originating cover', () => {
    cy.viewport(390, 720);
    cy.visit('/ousgroup/');
    expectCatalog();
    cy.window().should((win) => {
      expect(parseFloat(win.getComputedStyle(win.document.body).paddingBottom), 'catalog body bottom padding').to.eq(0);
    });
    cy.get(catalogLink('synthetic-b')).scrollIntoView();
    cy.window().then((win) => {
      win.__catalogScrollBeforeOpen = win.scrollY;
      expect(win.scrollY, 'catalog scrolled before opening').to.be.gt(0);
    });
    openAlbum('synthetic-b');
    cy.window().should((win) => {
      expect(win.scrollY, 'album starts at the top').to.eq(0);
    });
    backHome();
    cy.focused().should('have.attr', 'data-album-id', 'synthetic-b');
    cy.window().should((win) => {
      expect(Math.abs(win.scrollY - win.__catalogScrollBeforeOpen), 'catalog scroll restored').to.be.lte(2);
    });
  });

  it('unknown album URL retry restores focus to the catalog after the failed load recovers', () => {
    cy.then(() => {
      flags.failCatalog = true;
    });
    cy.visit('/ousgroup/?album=no-such-album');
    cy.get('[data-retry]').should('be.visible').focus();
    cy.then(() => {
      flags.failCatalog = false;
    });
    cy.get('[data-retry]').click();
    expectCatalog();
    cy.get('[data-notice]').should('be.visible');
    cy.focused().should('have.attr', 'data-album-id', 'synthetic-a');
  });
});

// Single-album shortcut has no back link: same album chrome minus it.
function expectAlbumReadyNoBack() {
  cy.get('[data-album-view]').should('be.visible');
  cy.get('[data-catalog-view]').should('be.hidden');
  cy.get('[data-player]').should('be.visible');
  cy.get('[data-play-toggle]').should('not.be.disabled');
  cy.get('[data-back-link]').should('be.hidden');
  cy.get('[data-album-picker], [data-album-select]').should('not.exist');
}
