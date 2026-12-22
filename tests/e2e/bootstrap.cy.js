// Bootstrap hardening regressions.
//
// These tests assert user-visible settlement of the boot sequence, not
// implementation details: a visit must end with the catalog (or a direct
// album) visible, or with a Polish load-error notice in the existing
// [data-status-text] + a visible, enabled retry/reload action in
// [data-retry] (or an equivalent reload control). It must never remain on
// "Ładowanie albumów…" and the visible error must not contain a stack
// trace, a TypeError name, or a JS file/line reference.
//
// Contracts the product fix must satisfy for these tests (see tester
// report): the shared notice subtree in site/index.html is reused for
// bootstrap failures (including module-load and incompatible-DOM ones)
// and recreated visibly when [data-notice]/[data-status-text]/
// [data-retry] are missing or the legacy notice sits in a container
// that gets hidden;
// a recovery action in a dead-module/incompatible-DOM state performs a
// full reload (a plain catalog refetch in the same broken document would
// loop); module/init/DOM failures surface promptly (well within the 8s
// default assertion timeout, ideally via an error listener rather than
// only a long watchdog); catalog/manifest fetching uses a ~15s
// manual-setTimeout + AbortController deadline shared across the whole
// catalog init (catalog response and body included), advanced here with
// cy.clock/cy.tick; HTML asset references and the transitive player.js
// import carry the same release version token (query ?v= or a hashed
// filename) on relative URLs.

function syntheticAlbum(id, title, artist) {
  return {
    version: 1,
    id,
    title,
    artist,
    releaseDate: '2020',
    artwork: {
      cover: { src: 'artwork/cover.webp', width: 128, height: 128, alt: `${title} cover` },
    },
    tracks: [{ number: 1, title: `${title} One`, src: 'audio/01.m4a', duration: 2 }],
  };
}

const ALBUM_A = syntheticAlbum('synthetic-a', 'Album A', 'Artist A');
const ALBUM_B = syntheticAlbum('synthetic-b', 'Album B', 'Artist B');

// Picker-era app module (pre-catalog DOM contract): it assumes a
// [data-album-select] element exists and dies during module evaluation
// on the current HTML. This is the user-visible mechanism of the
// "new HTML + cached old app.js" mixed release, without depending on
// git history at test runtime.
const STALE_PICKER_APP = [
  "const albumSelect = document.querySelector('[data-album-select]');",
  "albumSelect.addEventListener('change', () => {});",
].join('\n');

// Minimal picker-era document (cached HTML from a previous release),
// matching the real previous layout: unversioned app.js, a picker
// <select>, NO catalog list/view, and the shared notice subtree
// ([data-status-text] + hidden [data-retry] + live region) INSIDE the
// visible <aside data-player> transport — so an error merely revealed
// there becomes invisible again as soon as the transport is hidden.
// Only served for the first document request of a test; a reload then
// passes through to the real current index.html, which models the
// browser eventually fetching the fresh release.
const LEGACY_PICKER_HTML = `<!doctype html>
<html lang="pl">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>OusGroup</title>
    <style>[hidden] { display: none !important; }</style>
    <script type="module" src="app.js"></script>
  </head>
  <body>
    <div class="page">
      <main data-album-view>
        <label>
          Album
          <select data-album-select id="album-select">
            <option value="19-22">Tech – 19:22</option>
            <option value="nwp">Tech – (N)asz (W)spólny (P)rojekt</option>
          </select>
        </label>
        <ol id="tracklist"></ol>
      </main>
    </div>
    <aside data-player aria-label="Odtwarzacz albumu">
      <div class="app-notice" data-notice>
        <p class="notice-text" data-status-text>Ładowanie albumów…</p>
        <button type="button" data-retry hidden aria-label="Spróbuj ponownie">Spróbuj ponownie</button>
        <button type="button" data-restart hidden>Odtwórz album ponownie</button>
      </div>
      <p data-live role="status" aria-live="polite" aria-atomic="true"></p>
    </aside>
    <audio id="audio" preload="none"></audio>
  </body>
</html>`;

const state = {};
let pendingCatalog = [];
let pendingManifestB = [];
let documentFixtureHtml = null;
let documentFixtureServed = false;
let documentInterceptRegistered = false;
let currentIndexHtml = '';
let missingCatalogListHtml = '';
let missingNoticeHtml = '';
let missingStatusHtml = '';
let missingRetryHtml = '';

function resetState() {
  Object.assign(state, {
    catalogMode: 'ok', // ok | http500 | invalid
    manifestAMode: 'ok', // ok | http500 | invalid
    manifestBMode: 'ok', // ok | http500 | invalid
    hangCatalog: false,
    hangManifestB: false,
    failApp: false,
    staleApp: false,
    failPlayer: false,
    catalogRequested: false,
    manifestBRequested: false,
  });
  pendingCatalog = [];
  pendingManifestB = [];
  documentFixtureHtml = null;
  documentFixtureServed = false;
  documentInterceptRegistered = false;
}

// Intercept gates: while armed, the reply is held until releaseGate()
// replies (the same deterministic pattern as multi-album.cy.js). A
// cy.clock tick (not wall time) fires the app-side abort timer; the
// release after an abort is best-effort because the request may already
// be gone, and must never fail the test for that reason.
function holdReply(req, respond, pending) {
  return new Promise((resolveHeld) => {
    pending.push(() => {
      try {
        respond();
      } catch {
        // The app may already have aborted this request after timeout.
      }
      resolveHeld();
    });
  });
}

function releaseGate(pending) {
  const releases = pending.splice(0, pending.length);
  for (const release of releases) {
    try {
      release();
    } catch {
      // Releasing an already-aborted held request is best-effort.
    }
  }
}

// After the app has aborted a held request on timeout, do not reply to
// the dead request at all: drop its gate and let the retry start a
// fresh request through the same intercept with the hang disarmed.
function abandonGate(pending) {
  pending.length = 0;
}

function serveDocumentFixtureOnce(html) {
  documentFixtureHtml = html;
  documentFixtureServed = false;
  // Register the document intercepts once per test; later phases in the
  // same test only swap documentFixtureHtml/documentFixtureServed (via
  // cy.then, in queue order) and must not stack duplicate intercepts.
  if (documentInterceptRegistered) return;
  documentInterceptRegistered = true;
  const handler = (req) => {
    if (documentFixtureHtml && !documentFixtureServed) {
      documentFixtureServed = true;
      req.reply({
        statusCode: 200,
        contentType: 'text/html; charset=utf-8',
        headers: { 'cache-control': 'no-store' },
        body: documentFixtureHtml,
      });
      return;
    }
    req.continue();
  };
  cy.intercept('GET', '**/ousgroup/', handler);
  cy.intercept('GET', '**/ousgroup/index.html', handler);
  // A still-stale second load already carrying the refresh marker.
  cy.intercept('GET', '**/ousgroup/?_ousgroup_refresh=*', handler);
}

function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isVisibleEl(el) {
  if (!el || el.hidden) return false;
  const view = el.ownerDocument?.defaultView;
  if (!view) return false;
  const style = view.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return el.getClientRects().length > 0;
}

const RECOVERY_LABEL = /odśwież|załaduj ponownie|spróbuj ponownie/i;

function findRecoveryAction(doc) {
  const retry = doc.querySelector('[data-retry]');
  if (isVisibleEl(retry) && !retry.disabled) return retry;
  const candidates = [...doc.querySelectorAll('button, a, [role="button"]')];
  return (
    candidates.find(
      (el) =>
        isVisibleEl(el) &&
        !el.disabled &&
        RECOVERY_LABEL.test(normalizeText(el.textContent || el.getAttribute('aria-label'))),
    ) || null
  );
}

function textHasStackLeak(text) {
  return /\b(?:TypeError|ReferenceError|SyntaxError)\b|Cannot read (?:properties|property)|(?:app|player)\.js:\d+|:\d+:\d+/.test(
    text,
  );
}

// A fallback-created error may live in freshly rendered markup without
// (or instead of) [data-status-text]. Find the first *visible* element
// carrying the Polish load-error text; elements inside hidden
// containers have no client rects and never qualify.
function findVisibleErrorLeaf(doc) {
  const candidates = [...doc.querySelectorAll('[data-status-text], [role="alert"], div, p, span')];
  for (const el of candidates) {
    if (!isVisibleEl(el)) continue;
    const candidateText = normalizeText(el.textContent);
    if (
      !candidateText ||
      candidateText === 'Ładowanie albumów…' ||
      candidateText.length > 300 ||
      textHasStackLeak(candidateText) ||
      !/nie udało się|nie można|błąd/i.test(candidateText)
    ) {
      continue;
    }
    return { el, text: candidateText };
  }
  return null;
}

function loadErrorState(doc) {
  const statusEl = doc.querySelector('[data-status-text]');
  let text = normalizeText(statusEl?.textContent);
  let textEl = statusEl;
  const visibleLeaf = findVisibleErrorLeaf(doc);
  if (visibleLeaf && (!text || text === 'Ładowanie albumów…' || !isVisibleEl(statusEl))) {
    text = visibleLeaf.text;
    textEl = visibleLeaf.el;
  }
  const hasStackLeak = textHasStackLeak(text);
  const isError = Boolean(
    text &&
      text !== 'Ładowanie albumów…' &&
      !hasStackLeak &&
      /nie udało się|nie można|błąd/i.test(text),
  );
  return {
    text,
    isError,
    hasStackLeak,
    textEl,
    textVisible: isVisibleEl(textEl),
    action: isError ? findRecoveryAction(doc) : null,
  };
}

function expectActionableLoadError(pattern = /Nie udało się wczytać/) {
  cy.get('body').should(($body) => {
    const doc = $body.get(0).ownerDocument;
    const result = loadErrorState(doc);
    expect(result.text, 'load error replaces the loading text').to.match(pattern);
    expect(result.text, 'not stuck on loading').to.not.eq('Ładowanie albumów…');
    expect(result.hasStackLeak, 'no stack trace / module reference in the UI').to.eq(false);
    expect(result.textVisible, 'error text rendered outside any hidden container').to.eq(true);
    expect(result.action, 'visible enabled retry/reload action').to.exist;
  });
  // No partial experience behind the error in the current document.
  cy.get('[data-catalog-view]').should('be.hidden');
  cy.get('[data-album-view]').should('be.hidden');
  cy.get('[data-player]').should('be.hidden');
}

function clickRecoveryAction() {
  cy.get('body')
    .then(($body) => findRecoveryAction($body.get(0).ownerDocument))
    .then((action) => {
      expect(action, 'recovery action present before click').to.exist;
      cy.wrap(action).click();
    });
}

function expectCatalog() {
  cy.get('[data-catalog-view]').should('be.visible');
  cy.get('[data-catalog-link]').should(($links) => {
    expect($links, 'exactly one link per catalog album').to.have.length(2);
    expect(
      $links.map((_, el) => el.getAttribute('data-album-id')).get(),
      'catalog order',
    ).to.deep.eq(['synthetic-a', 'synthetic-b']);
  });
  cy.get('[data-status-text]').should(($text) => {
    expect(normalizeText($text.text()), 'loading text resolved').to.not.eq('Ładowanie albumów…');
  });
  cy.get('[data-notice]').should('be.hidden');
}

// Either the app auto-recovers (e.g. reloads into the fresh release), or
// it settles on an actionable error; clicking the action (which must
// fetch fresh assets/DOM) then recovers. Never indefinite loading.
function expectSettledThenRecover() {
  cy.get('body').should(($body) => {
    const doc = $body.get(0).ownerDocument;
    const catalogVisible = isVisibleEl(doc.querySelector('[data-catalog-view]'));
    const result = loadErrorState(doc);
    expect(
      Boolean(catalogVisible || (result.isError && result.action)),
      'bootstrap settles to the catalog or an actionable error',
    ).to.eq(true);
  });
  cy.get('body')
    .then(($body) => {
      const doc = $body.get(0).ownerDocument;
      if (isVisibleEl(doc.querySelector('[data-catalog-view]'))) return null;
      return findRecoveryAction(doc);
    })
    .then((action) => {
      if (!action) return;
      cy.wrap(action).click();
    });
  expectCatalog();
}

function assetVersion(url) {
  if (!url) return null;
  const query = /[?&]v=([^&#]+)/.exec(url);
  if (query) return decodeURIComponent(query[1]);
  const hashed = /\.([A-Za-z0-9_-]{6,})\.(?:js|css)(?:[?#].*)?$/.exec(url);
  return hashed ? hashed[1] : null;
}

function expectRelativeVersion(url, label) {
  expect(url, `${label}: reference present`).to.be.a('string').and.not.empty;
  expect(url, `${label}: relative (no scheme/host, no leading slash)`).to.not.match(
    /^(?:[a-z][a-z0-9+.-]*:)?\/\//i,
  );
  expect(url.startsWith('/'), `${label}: not root-absolute`).to.eq(false);
  const version = assetVersion(url);
  expect(version, `${label}: carries a release version token`).to.be.a('string').and.not.empty;
  return version;
}

function replyManifest(req, manifest, mode, pending = null) {
  const ok = () =>
    req.reply({
      statusCode: 200,
      contentType: 'application/json',
      headers: { 'cache-control': 'no-store' },
      body: manifest,
    });
  if (mode === 'http500') {
    req.reply({ statusCode: 500, contentType: 'application/json', body: {} });
    return undefined;
  }
  if (mode === 'invalid') {
    req.reply({
      statusCode: 200,
      contentType: 'application/json',
      headers: { 'cache-control': 'no-store' },
      body: '{"version":1,',
    });
    return undefined;
  }
  if (pending) return holdReply(req, ok, pending);
  ok();
  return undefined;
}

describe('bootstrap hardening', () => {
  before(() => {
    cy.readFile('site/index.html').then((html) => {
      currentIndexHtml = String(html);
      // A required element removed from the *current* document: the
      // served page is exactly what the fix ships (including any inline
      // fallback), minus [data-catalog-list].
      missingCatalogListHtml = currentIndexHtml.replace(
        /<ul\b[^>]*\bdata-catalog-list\b[^>]*>[\s\S]*?<\/ul>/,
        '',
      );
      // Error-UI elements removed one at a time from the shipped
      // document. The lookaheads keep [data-notice-slot] intact, and
      // the patterns target element tags (the inline fallback script
      // legitimately mentions these selectors as strings).
      missingNoticeHtml = currentIndexHtml.replace(
        /<div\b[^>]*\sdata-notice(?=[\s>])[^>]*>[\s\S]*?<\/div>/,
        '',
      );
      missingStatusHtml = currentIndexHtml.replace(
        /<p\b[^>]*\sdata-status-text(?=[\s>])[^>]*>[\s\S]*?<\/p>/,
        '',
      );
      missingRetryHtml = currentIndexHtml.replace(
        /<button\b[^>]*\sdata-retry(?=[\s>])[^>]*>[\s\S]*?<\/button>/,
        '',
      );
    });
  });

  beforeEach(() => {
    resetState();
    cy.intercept('GET', '**/catalog.json', (req) => {
      state.catalogRequested = true;
      if (state.catalogMode === 'http500') {
        req.reply({ statusCode: 500, contentType: 'application/json', body: {} });
        return undefined;
      }
      if (state.catalogMode === 'invalid') {
        req.reply({
          statusCode: 200,
          contentType: 'application/json',
          headers: { 'cache-control': 'no-store' },
          body: '{"version":1,',
        });
        return undefined;
      }
      const respond = () =>
        req.reply({
          statusCode: 200,
          contentType: 'application/json',
          headers: { 'cache-control': 'no-store' },
          body: { version: 1, albums: ['synthetic-a', 'synthetic-b'] },
        });
      if (state.hangCatalog) return holdReply(req, respond, pendingCatalog);
      respond();
      return undefined;
    }).as('catalog');
    cy.intercept('GET', '**/albums/synthetic-a/album.json', (req) =>
      replyManifest(req, ALBUM_A, state.manifestAMode),
    ).as('albumA');
    cy.intercept('GET', '**/albums/synthetic-b/album.json', (req) => {
      state.manifestBRequested = true;
      return replyManifest(req, ALBUM_B, state.manifestBMode, state.hangManifestB ? pendingManifestB : null);
    }).as('albumB');
    cy.intercept('GET', '**/albums/synthetic-*/artwork/*.webp', (req) => {
      req.reply({ statusCode: 404, contentType: 'text/plain', body: 'Not Found' });
    });
    cy.intercept('GET', '**/app.js*', (req) => {
      if (state.failApp) {
        req.reply({
          statusCode: 404,
          contentType: 'text/plain',
          headers: { 'cache-control': 'no-store' },
          body: 'Not Found',
        });
        return;
      }
      if (state.staleApp) {
        req.reply({
          statusCode: 200,
          contentType: 'text/javascript',
          headers: { 'cache-control': 'no-store' },
          body: STALE_PICKER_APP,
        });
        return;
      }
      req.continue();
    }).as('appJs');
    cy.intercept('GET', '**/player.js*', (req) => {
      if (state.failPlayer) {
        req.reply({
          statusCode: 404,
          contentType: 'text/plain',
          headers: { 'cache-control': 'no-store' },
          body: 'Not Found',
        });
        return;
      }
      req.continue();
    }).as('playerJs');
  });

  it('successful bootstrap on a phone viewport: catalog settles visible and HTML/JS/CSS/player assets carry one matching relative release version', () => {
    cy.viewport(390, 844);
    cy.visit('/ousgroup/');
    expectCatalog();
    cy.get('[data-album-view]').should('be.hidden');
    cy.get('[data-player]').should('be.hidden');

    let scriptSrc = '';
    let stylesheetHref = '';
    cy.get('script[type="module"][src]').then(($script) => {
      expect($script, 'exactly one module entry script').to.have.length(1);
      scriptSrc = $script.attr('src');
    });
    cy.get('link[rel="stylesheet"][href]').then(($link) => {
      expect($link, 'exactly one stylesheet').to.have.length(1);
      stylesheetHref = $link.attr('href');
    });
    cy.then(() => {
      const scriptVersion = expectRelativeVersion(scriptSrc, 'app script');
      const stylesheetVersion = expectRelativeVersion(stylesheetHref, 'stylesheet');
      expect(stylesheetVersion, 'css and js are the same release').to.eq(scriptVersion);
      const base = String(Cypress.config('baseUrl') || '').replace(/\/$/, '');
      const scriptUrl = new URL(scriptSrc, `${base}/ousgroup/`).href;
      return cy.request(scriptUrl).then((response) => {
        expect(response.status, 'versioned app script served').to.eq(200);
        const playerImport = /['"]([^'"]*player\.js[^'"]*)['"]/.exec(String(response.body));
        expect(playerImport, 'app imports player.js').to.exist;
        expect(
          expectRelativeVersion(playerImport[1], 'player import'),
          'transitive player.js is the same release as app.js',
        ).to.eq(scriptVersion);
      });
    });
  });

  it('returning user with warmed cache: stale picker-era HTML + current app.js never stays on loading, and recovery reaches the catalog', () => {
    cy.viewport(390, 844);
    serveDocumentFixtureOnce(LEGACY_PICKER_HTML);
    cy.visit('/ousgroup/');
    expectSettledThenRecover();
  });

  it('legacy HTML with _ousgroup_refresh already present (still-stale second load): error is visible outside hidden containers and retry reloads fresh to the catalog', () => {
    cy.viewport(390, 844);
    serveDocumentFixtureOnce(LEGACY_PICKER_HTML);
    cy.visit('/ousgroup/?_ousgroup_refresh=1234');
    // The auto-reload loop guard stops reloading and must instead show
    // the error where users can see it: the legacy notice lives inside
    // the transport <aside>, so revealing it there and then hiding the
    // transport is a blank page. The text and the action must both be
    // genuinely visible (not inside any hidden container), with the
    // album view hidden behind the error.
    cy.get('body').should(($body) => {
      const result = loadErrorState($body.get(0).ownerDocument);
      expect(result.text, 'Polish error text').to.match(/Nie udało się wczytać/);
      expect(result.textVisible, 'error text visible outside hidden containers').to.eq(true);
      expect(result.hasStackLeak, 'no stack trace in the UI').to.eq(false);
      expect(
        Boolean(result.action),
        'visible enabled retry/reload outside hidden containers',
      ).to.eq(true);
    });
    cy.get('[data-album-view]').should('be.hidden');
    clickRecoveryAction();
    expectCatalog();
  });

  it('missing required DOM in the current document ([data-catalog-list] removed): actionable error or safe reload, never indefinite loading', () => {
    cy.viewport(390, 844);
    cy.then(() => {
      expect(currentIndexHtml, 'setup: current index read').to.match(/data-catalog-list/);
      expect(missingCatalogListHtml, 'setup: catalog list element removed').to.not.match(
        /<ul\b[^>]*\bdata-catalog-list\b[^>]*>/,
      );
    });
    serveDocumentFixtureOnce(missingCatalogListHtml);
    cy.visit('/ousgroup/');
    expectSettledThenRecover();
  });

  it('missing or relocated error UI ([data-notice], [data-status-text], or [data-retry] removed from current HTML): fallback renders a visible Polish error + retry and recovers', () => {
    cy.viewport(390, 844);
    cy.then(() => {
      expect(missingNoticeHtml, 'setup: notice element removed').to.not.match(
        /<div\b[^>]*\sdata-notice(?=[\s>])/,
      );
      expect(missingStatusHtml, 'setup: status element removed').to.not.match(
        /<p\b[^>]*\sdata-status-text(?=[\s>])/,
      );
      expect(missingRetryHtml, 'setup: retry element removed').to.not.match(
        /<button\b[^>]*\sdata-retry(?=[\s>])/,
      );
    });
    // One phase per removed element; each phase's reload passes through
    // to the real current document, so recovery must reach the catalog.
    serveDocumentFixtureOnce(missingNoticeHtml);
    const runMissingErrorUiFixture = (html) => {
      cy.then(() => {
        documentFixtureHtml = html;
        documentFixtureServed = false;
      });
      cy.visit('/ousgroup/');
      expectActionableLoadError(/Nie udało się wczytać/);
      clickRecoveryAction();
      expectCatalog();
    };
    runMissingErrorUiFixture(missingNoticeHtml);
    runMissingErrorUiFixture(missingStatusHtml);
    runMissingErrorUiFixture(missingRetryHtml);
  });

  it('unavailable JS assets (app.js 404, then transitive player.js 404): actionable Polish error before/without app init, retry reload recovers', () => {
    cy.viewport(390, 844);
    cy.then(() => {
      state.failApp = true;
    });
    cy.visit('/ousgroup/');
    expectActionableLoadError(/Nie udało się wczytać/);
    cy.then(() => {
      state.failApp = false;
    });
    clickRecoveryAction();
    expectCatalog();

    // Same dead-module outcome through the transitive import: the app
    // module itself evaluates never, because player.js cannot load.
    cy.then(() => {
      state.failPlayer = true;
    });
    cy.reload();
    expectActionableLoadError(/Nie udało się wczytać/);
    cy.then(() => {
      state.failPlayer = false;
    });
    clickRecoveryAction();
    expectCatalog();
  });

  it('incompatible cached app.js (picker-era module throwing during evaluation on current HTML): actionable error with no stack in the UI, retry reload recovers', () => {
    cy.viewport(390, 844);
    cy.then(() => {
      state.staleApp = true;
    });
    cy.visit('/ousgroup/');
    expectActionableLoadError(/Nie udało się wczytać/);
    cy.then(() => {
      state.staleApp = false;
    });
    clickRecoveryAction();
    expectCatalog();
  });

  it('catalog failure (invalid JSON, then HTTP 500): Polish error + retry, and retry after recovery renders the catalog exactly once', () => {
    cy.then(() => {
      state.catalogMode = 'invalid';
    });
    cy.visit('/ousgroup/');
    expectActionableLoadError(/Nie udało się wczytać albumów/);
    cy.then(() => {
      state.catalogMode = 'ok';
    });
    clickRecoveryAction();
    expectCatalog();

    cy.then(() => {
      state.catalogMode = 'http500';
    });
    cy.reload();
    expectActionableLoadError(/Nie udało się wczytać albumów/);
    cy.then(() => {
      state.catalogMode = 'ok';
    });
    clickRecoveryAction();
    expectCatalog();
  });

  it('album manifest failure (invalid JSON, then HTTP 500): generic Polish error, no partial catalog, retry recovers the full catalog', () => {
    cy.then(() => {
      state.manifestBMode = 'invalid';
    });
    cy.visit('/ousgroup/');
    expectActionableLoadError(/Nie udało się wczytać albumu/);
    cy.get('[data-status-text]').should('not.contain.text', 'synthetic-b');
    cy.get('[data-catalog-link]').should('have.length', 0);
    cy.then(() => {
      state.manifestBMode = 'ok';
    });
    clickRecoveryAction();
    expectCatalog();

    cy.then(() => {
      state.manifestBMode = 'http500';
    });
    cy.reload();
    expectActionableLoadError(/Nie udało się wczytać albumu/);
    cy.get('[data-catalog-link]').should('have.length', 0);
    cy.then(() => {
      state.manifestBMode = 'ok';
    });
    clickRecoveryAction();
    expectCatalog();
  });

  it('hanging catalog response (headers never arrive) exceeds the ~15s timeout: clock-driven actionable error, retry recovers', () => {
    cy.clock();
    cy.then(() => {
      state.hangCatalog = true;
    });
    cy.visit('/ousgroup/');
    cy.get('[data-status-text]').should('have.text', 'Ładowanie albumów…');
    cy.wrap(null).should(() => {
      expect(state.catalogRequested, 'catalog fetch started and is held').to.eq(true);
    });
    cy.tick(16000);
    expectActionableLoadError(/Nie udało się wczytać albumów/);
    cy.then(() => {
      abandonGate(pendingCatalog);
      state.hangCatalog = false;
    });
    clickRecoveryAction();
    expectCatalog();
  });

  it('hanging catalog body (headers arrive, json()/text() never resolve) exceeds the ~15s timeout: actionable error, retry recovers', () => {
    cy.clock();
    cy.visit('/ousgroup/', {
      onBeforeLoad(win) {
        win.__hangCatalogBody = true;
        const originalFetch = win.fetch.bind(win);
        win.fetch = (input, init) => {
          const url = String(input && typeof input === 'object' && input.url ? input.url : input);
          if (!url.includes('catalog.json') || !win.__hangCatalogBody) {
            return originalFetch(input, init);
          }
          return originalFetch(input, init).then((response) => {
            if (!win.__hangCatalogBody) return response;
            // Replace the (already arrived) body with a stream that
            // never enqueues a chunk and only errors when the app's
            // fetch signal aborts. A real Response keeps json()/text()/
            // clone() native; without a signal nothing settles, so a
            // race-based app timeout must still surface the error.
            try {
              const cancelled = response.body?.cancel();
              if (cancelled?.catch) cancelled.catch(() => {});
            } catch {
              // The original body is replaced below either way.
            }
            const signal = init && init.signal;
            const stream = new win.ReadableStream({
              start(controller) {
                const fail = () => {
                  const error = new win.Error('Aborted');
                  error.name = 'AbortError';
                  try {
                    controller.error(error);
                  } catch {
                    // The stream may already be closed/errored.
                  }
                };
                if (signal) {
                  if (signal.aborted) fail();
                  else signal.addEventListener('abort', fail, { once: true });
                }
              },
            });
            return new win.Response(stream, {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
            });
          });
        };
      },
    });
    cy.get('[data-status-text]').should('have.text', 'Ładowanie albumów…');
    cy.wrap(null).should(() => {
      expect(state.catalogRequested, 'catalog fetch started').to.eq(true);
    });
    cy.tick(16000);
    expectActionableLoadError(/Nie udało się wczytać albumów/);
    cy.window().then((win) => {
      win.__hangCatalogBody = false;
    });
    clickRecoveryAction();
    expectCatalog();
  });

  it('overall catalog init is bounded across manifests: a catalog arriving at ~8s followed by a hanging manifest still errors at the shared ~15s deadline, then retry recovers', () => {
    cy.clock();
    cy.then(() => {
      state.hangCatalog = true;
      state.hangManifestB = true;
    });
    cy.visit('/ousgroup/');
    cy.get('[data-status-text]').should('have.text', 'Ładowanie albumów…');
    cy.wrap(null).should(() => {
      expect(state.catalogRequested, 'catalog fetch started and is held').to.eq(true);
    });
    cy.tick(8000);
    cy.then(() => {
      releaseGate(pendingCatalog);
      state.hangCatalog = false;
    });
    cy.wrap(null).should(() => {
      expect(state.manifestBRequested, 'manifest fetch started after the slow catalog').to.eq(true);
    });
    // ~16s from boot start: past a shared overall deadline, still well
    // inside a fresh per-manifest 15s timer. Only the shared deadline
    // (requirement) settles here.
    cy.tick(8000);
    expectActionableLoadError(/Nie udało się wczytać/);
    cy.then(() => {
      abandonGate(pendingManifestB);
      state.hangManifestB = false;
    });
    clickRecoveryAction();
    expectCatalog();
  });
});
