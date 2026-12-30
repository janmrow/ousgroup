// Targeted mobile-browser bootstrap regressions (Chromium and WebKit).
// Uses real HTTP responses, browser HTTP caching and controlled timers; no
// arbitrary sleeps or implementation-only console assertions.
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { chromium, devices, webkit } from 'playwright';

import { syncAssetVersions } from '../../tools/version-assets.mjs';

const SITE_ROOT = resolve(fileURLToPath(new URL('../../site', import.meta.url)));
const PREFIX = '/ousgroup/';
const ROOT_FILES = new Set(['index.html', 'app.js', 'player.js', 'styles.css']);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const BROWSERS = [
  ['Chromium', 'chromium', devices['Pixel 5']],
  ['WebKit', 'webkit', devices['iPhone 13']],
];

let browsers;
const tempDirs = [];

before(async () => {
  browsers = {
    chromium: await chromium.launch(),
    webkit: await webkit.launch(),
  };
});

after(async () => {
  await Promise.all(Object.values(browsers ?? {}).map((browser) => browser.close()));
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function startSiteServer({ cacheControl = 'no-cache', hook = null } = {}) {
  const state = {
    releaseDir: null,
    cacheControl,
    hook,
    requests: [],
  };
  const server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (pathname === '/ousgroup') {
        res.writeHead(301, { Location: PREFIX });
        res.end();
        return;
      }
      if (!pathname.startsWith(PREFIX)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const rel = pathname.slice(PREFIX.length) || 'index.html';
      if (
        rel.includes('\\') ||
        rel.split('/').some((segment) => !segment || segment.startsWith('.') || segment === '..')
      ) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      state.requests.push(rel);
      if (state.hook && (await state.hook(rel, req, res, state))) return;
      const root = state.releaseDir && ROOT_FILES.has(rel) ? state.releaseDir : SITE_ROOT;
      const filePath = resolve(root, ...rel.split('/'));
      if (!filePath.startsWith(root + sep)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const body = await readFile(filePath);
      const ext = extname(rel).toLowerCase();
      const cache = ext === '.json' ? 'no-store' : state.cacheControl;
      res.writeHead(200, {
        'Content-Type': TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': cache,
      });
      res.end(body);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end('Not found');
    }
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    url: `${origin}${PREFIX}`,
    state,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolveClose) => server.close(resolveClose));
    },
  };
}

async function readCatalog() {
  return JSON.parse(await readFile(join(SITE_ROOT, 'catalog.json'), 'utf8'));
}

async function waitForCatalog(page, expectedCount) {
  await page.waitForFunction(
    (count) => {
      const catalog = document.querySelector('[data-catalog-view]');
      const notice = document.querySelector('[data-notice]');
      const status = document.querySelector('[data-status-text]');
      const links = document.querySelectorAll('[data-catalog-link]');
      return (
        catalog &&
        !catalog.hidden &&
        links.length === count &&
        status?.textContent.trim() !== 'Ładowanie albumów…' &&
        (!notice || notice.hidden)
      );
    },
    expectedCount,
    { timeout: 10000 },
  );
}

// First real catalog album whose manifest carries optional back artwork.
async function firstAlbumWithBack() {
  const catalog = await readCatalog();
  for (const id of catalog.albums) {
    const manifest = JSON.parse(
      await readFile(join(SITE_ROOT, 'albums', id, 'album.json'), 'utf8'),
    );
    if (manifest.artwork?.back) return { id, manifest };
  }
  assert.fail('mobile artwork tests need a catalog album with back artwork');
}

// Self-contained page-side artwork snapshot (Playwright serializes it):
// side, stage box, computed visibility/fit and natural size of both
// images, plus toggle label/text/busy state.
function pageArtworkSnapshot() {
  const img = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const style = getComputedStyle(el);
    return {
      complete: el.complete,
      naturalWidth: el.naturalWidth,
      naturalHeight: el.naturalHeight,
      currentSrc: el.currentSrc,
      hasSrc: el.hasAttribute('src'),
      opacity: style.opacity,
      visibility: style.visibility,
      objectFit: style.objectFit,
    };
  };
  const stage = document.querySelector('[data-cover-stage]');
  const toggle = document.querySelector('[data-artwork-toggle]');
  const rect = stage?.getBoundingClientRect();
  return {
    side: stage?.dataset.artworkSide ?? null,
    stageRect: rect ? { width: rect.width, height: rect.height } : null,
    front: img('[data-cover]'),
    back: img('[data-cover-back]'),
    toggle: toggle
      ? {
          label: toggle.getAttribute('aria-label'),
          text: (toggle.textContent || '').replace(/\s+/g, ' ').trim(),
          busy: toggle.getAttribute('aria-busy'),
          disabled: toggle.disabled,
          hidden: toggle.hidden,
        }
      : null,
  };
}

async function artworkSnapshot(page) {
  return page.evaluate(pageArtworkSnapshot);
}

// Waits until the side flag and the computed cross-fade have both settled
// on the wanted side (retries through the opacity transition).
async function waitForArtworkSide(page, side) {
  await page.waitForFunction(
    (wanted) => {
      const stage = document.querySelector('[data-cover-stage]');
      const front = document.querySelector('[data-cover]');
      const back = document.querySelector('[data-cover-back]');
      if (!stage || !front || !back || stage.dataset.artworkSide !== wanted) return false;
      const frontStyle = getComputedStyle(front);
      const backStyle = getComputedStyle(back);
      if (wanted === 'back') {
        return (
          backStyle.opacity === '1' &&
          backStyle.visibility === 'visible' &&
          frontStyle.opacity === '0' &&
          back.complete &&
          back.naturalWidth > 0
        );
      }
      return (
        frontStyle.opacity === '1' &&
        frontStyle.visibility === 'visible' &&
        backStyle.opacity === '0' &&
        backStyle.visibility === 'hidden'
      );
    },
    side,
    { timeout: 10000 },
  );
}

// The front currentSrc may be a responsive variant. With srcset/sizes,
// naturalWidth/Height are density-corrected to the layout slot rather than
// the variant's intrinsic pixel size, so assert the selected manifest
// candidate and its preserved aspect ratio instead.
function expectedFrontSize(manifest, front) {
  const file = (front?.currentSrc || '').split('/').pop().split('?')[0];
  const cover = manifest.artwork.cover;
  const match = [cover, ...(cover.variants ?? [])].find(
    (candidate) => candidate.src.split('/').pop() === file,
  );
  assert.ok(match, `front currentSrc "${file}" is a manifest front cover`);
  return match;
}

function assertFrontShown(state, manifest, label) {
  assert.equal(state.front.complete, true, `${label}: front complete`);
  const size = expectedFrontSize(manifest, state.front);
  assert.ok(state.front.naturalWidth > 0, `${label}: front natural width loaded`);
  assert.ok(state.front.naturalHeight > 0, `${label}: front natural height loaded`);
  assert.ok(
    Math.abs(
      state.front.naturalWidth / state.front.naturalHeight - size.width / size.height,
    ) <= 0.02,
    `${label}: front rendered aspect matches its manifest candidate`,
  );
  assert.equal(state.front.opacity, '1', `${label}: front computed opacity`);
  assert.equal(state.front.visibility, 'visible', `${label}: front computed visibility`);
  assert.equal(state.front.objectFit, 'contain', `${label}: front object-fit`);
}

function assertBackShown(state, manifest, label) {
  const back = manifest.artwork.back;
  assert.equal(state.back.complete, true, `${label}: back complete`);
  assert.equal(state.back.naturalWidth, back.width, `${label}: back natural width matches manifest`);
  assert.equal(state.back.naturalHeight, back.height, `${label}: back natural height matches manifest`);
  assert.equal(state.back.opacity, '1', `${label}: back computed opacity`);
  assert.equal(state.back.visibility, 'visible', `${label}: back computed visibility`);
  assert.equal(state.back.objectFit, 'contain', `${label}: back object-fit`);
  assert.ok(
    (state.back.currentSrc || '').split('?')[0].endsWith(`/${back.src}`),
    `${label}: back currentSrc is the manifest back`,
  );
}

function assertBackHidden(state, label) {
  assert.equal(state.back.opacity, '0', `${label}: back computed opacity`);
  assert.equal(state.back.visibility, 'hidden', `${label}: back computed visibility`);
}

function assertStageStable(before, after, label) {
  assert.ok(Math.abs(after.width - before.width) <= 1, `${label}: stage width stable`);
  assert.ok(Math.abs(after.height - before.height) <= 1, `${label}: stage height stable`);
}

async function waitForErrorNotice(page) {
  await page.waitForFunction(
    () => {
      const notice = document.querySelector('[data-notice]');
      const status = document.querySelector('[data-status-text]');
      const retry = document.querySelector('[data-retry]');
      return (
        notice &&
        !notice.hidden &&
        status &&
        /Nie udało się wczytać/.test(status.textContent) &&
        retry &&
        !retry.hidden &&
        !retry.disabled
      );
    },
    undefined,
    { timeout: 8000 },
  );
  const state = await page.evaluate(() => {
    const status = document.querySelector('[data-status-text]');
    const catalog = document.querySelector('[data-catalog-view]');
    const album = document.querySelector('[data-album-view]');
    const transport = document.querySelector('[data-player]');
    return {
      statusText: status?.textContent ?? '',
      stackLeak: /TypeError|ReferenceError|SyntaxError|app\.js:\d+|:\d+:\d+/.test(
        status?.textContent ?? '',
      ),
      catalogHidden: catalog?.hidden ?? null,
      albumHidden: album?.hidden ?? null,
      transportHidden: transport?.hidden ?? null,
    };
  });
  assert.match(state.statusText, /Nie udało się wczytać/);
  assert.equal(state.stackLeak, false, 'no stack trace in the user-visible error');
  assert.notEqual(state.catalogHidden, false, 'catalog hidden behind error');
  assert.notEqual(state.albumHidden, false, 'album view hidden behind error');
  assert.notEqual(state.transportHidden, false, 'transport hidden behind error');
}

// While a stylesheet is still held, these "visible" checks are
// DOM/computed-style readiness only (hidden attributes, UA display and
// client rects): they are not evidence of styled rendering on a
// physical device. Styled visibility is asserted only after release.
// Self-contained page-side snapshots for errors the fallback may
// render before <body> forms (e.g. while a stylesheet is still held):
// they only touch page globals, so Playwright can serialize them.
function pageLoadErrorSnapshot() {
  const visible = (el) => {
    if (!el || el.hidden) return false;
    const style = getComputedStyle(el);
    return (
      style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0
    );
  };
  const hasStack = (text) =>
    /TypeError|ReferenceError|SyntaxError|app\.js:\d+|:\d+:\d+/.test(text);
  const textEl = [...document.querySelectorAll('[data-status-text], div, p, span')].find((el) => {
    const text = el.textContent || '';
    return (
      visible(el) &&
      /Nie udało się wczytać/.test(text) &&
      text.length < 300 &&
      !hasStack(text)
    );
  });
  const action = [...document.querySelectorAll('button, a, [role="button"]')].find(
    (el) =>
      visible(el) &&
      !el.disabled &&
      /spróbuj ponownie|odśwież|załaduj ponownie/i.test(
        el.textContent || el.getAttribute('aria-label') || '',
      ),
  );
  if (!textEl || !action) return false;
  return { text: textEl.textContent.trim(), hasText: true, hasAction: true };
}

async function waitForVisibleLoadError(page) {
  await page.waitForFunction(pageLoadErrorSnapshot, undefined, { timeout: 8000 });
  const state = await page.evaluate(pageLoadErrorSnapshot);
  assert.equal(state?.hasText, true, 'visible Polish load error rendered');
  assert.equal(state?.hasAction, true, 'visible retry/reload action rendered');
  assert.doesNotMatch(
    state.text,
    /TypeError|ReferenceError|SyntaxError|app\.js:\d+|:\d+:\d+/,
    'no stack trace in the visible error',
  );
  return state;
}

// Explicit in-page mutation readiness for error UI that appears after a
// navigation step: independent of Playwright's fake-clock-driven polling.
async function waitForVisibleLoadErrorDom(page) {
  let timer;
  try {
    await Promise.race([
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const ready = () => {
              const notice = document.querySelector('[data-notice]');
              const status = document.querySelector('[data-status-text]');
              const action = document.querySelector('[data-retry]');
              if (
                notice &&
                !notice.hidden &&
                status &&
                /Nie udało się wczytać/.test(status.textContent) &&
                action &&
                !action.hidden &&
                !action.disabled
              ) {
                observer.disconnect();
                resolve(true);
              }
            };
            const observer = new MutationObserver(ready);
            observer.observe(document.documentElement, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeFilter: ['hidden', 'disabled'],
            });
            ready();
          }),
      ),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('bootstrap error UI did not render after body arrival')),
          8000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  await waitForVisibleLoadError(page);
}

// Playwright's waitForFunction polling can be frozen by page.clock, so
// waits that start before their condition is true use in-page events or a
// MutationObserver with a bounded Node-side timeout.
async function waitForPageLoad(page) {
  let timer;
  try {
    await Promise.race([
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const done = () => {
              if (document.readyState === 'complete') {
                window.removeEventListener('load', done);
                resolve(true);
              }
            };
            window.addEventListener('load', done);
            done();
          }),
      ),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('document did not finish loading')), 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function waitForDirectAlbumInitialized(page, expectedTitle) {
  let timer;
  try {
    await Promise.race([
      page.evaluate(
        (title) =>
          new Promise((resolve) => {
            const ready = () => {
              const album = document.querySelector('[data-album-view]');
              const audio = document.querySelector('#audio');
              const mediaTest = window.__mediaSessionTest;
              if (
                album &&
                !album.hidden &&
                document.querySelectorAll('[data-track-index]').length > 0 &&
                audio?.paused === true &&
                audio?.src === '' &&
                !window.OusGroupBootstrap?.failed &&
                mediaTest?.handlers?.size === 4 &&
                mediaTest?.state?.metadata?.title === title
              ) {
                observer.disconnect();
                resolve(true);
              }
            };
            const observer = new MutationObserver(ready);
            observer.observe(document.documentElement, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeFilter: ['hidden'],
            });
            ready();
          }),
        expectedTitle,
      ),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('direct album did not initialize while stylesheet held')),
          10000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const BOOTSTRAP_MESSAGE =
  'Nie udało się wczytać albumów. Odśwież stronę i spróbuj ponownie.';

// Terminal-failure snapshot: the watchdog fallback is authoritative.
// Self-contained (Playwright serializes it into the page). Media fields
// are null unless a test installed a Media Session double.
function pageTerminalBootstrapSnapshot() {
  const notice = document.querySelector('[data-notice]');
  const retry = document.querySelector('[data-retry]');
  const audio = document.querySelector('#audio');
  const mediaTest = window.__mediaSessionTest;
  return {
    failed: Boolean(window.OusGroupBootstrap?.failed),
    noticeHidden: notice ? notice.hidden : null,
    noticeInHiddenView: Boolean(
      notice?.closest('[data-catalog-view], [data-album-view], [data-player]'),
    ),
    statusText: document.querySelector('[data-status-text]')?.textContent ?? '',
    retryHidden: retry ? retry.hidden : null,
    retryDisabled: retry ? retry.disabled : null,
    catalogHidden: document.querySelector('[data-catalog-view]')?.hidden ?? null,
    albumHidden: document.querySelector('[data-album-view]')?.hidden ?? null,
    transportHidden: document.querySelector('[data-player]')?.hidden ?? null,
    audioPaused: audio ? audio.paused : null,
    audioSrc: audio ? audio.src : null,
    mediaActions: mediaTest ? mediaTest.actions() : null,
    mediaTitle: mediaTest?.state?.metadata?.title ?? null,
    mediaPlaybackState: mediaTest?.state?.playbackState ?? null,
  };
}

function pageIsTerminalBootstrapFailure() {
  const notice = document.querySelector('[data-notice]');
  const status = document.querySelector('[data-status-text]');
  const retry = document.querySelector('[data-retry]');
  const audio = document.querySelector('#audio');
  return Boolean(
    window.OusGroupBootstrap?.failed &&
      notice &&
      !notice.hidden &&
      !notice.closest('[data-catalog-view], [data-album-view], [data-player]') &&
      status?.textContent ===
        'Nie udało się wczytać albumów. Odśwież stronę i spróbuj ponownie.' &&
      retry &&
      !retry.hidden &&
      !retry.disabled &&
      document.querySelector('[data-catalog-view]')?.hidden === true &&
      document.querySelector('[data-album-view]')?.hidden === true &&
      document.querySelector('[data-player]')?.hidden === true &&
      audio?.paused === true &&
      audio?.src === '',
  );
}

// Immediate (non-retrying) assertion for steps whose triggers dispatch
// synchronously in-page; callers wait first for async steps (watchdog,
// stylesheet/manifest completion) via waitForTerminalBootstrapFailure.
async function assertTerminalBootstrapFailure(page, label) {
  const state = await page.evaluate(pageTerminalBootstrapSnapshot);
  assert.equal(state.failed, true, `${label}: bootstrap is in terminal failed state`);
  assert.equal(state.noticeHidden, false, `${label}: fallback notice is not hidden`);
  assert.equal(
    state.noticeInHiddenView,
    false,
    `${label}: fallback notice is outside catalog/album/player views`,
  );
  assert.equal(state.statusText, BOOTSTRAP_MESSAGE, `${label}: fallback message is intact`);
  assert.doesNotMatch(
    state.statusText,
    /TypeError|ReferenceError|SyntaxError|app\.js:\d+|:\d+:\d+/,
    `${label}: no stack trace in the fallback message`,
  );
  assert.equal(state.retryHidden, false, `${label}: recovery action is not hidden`);
  assert.equal(state.retryDisabled, false, `${label}: recovery action is enabled`);
  assert.equal(state.catalogHidden, true, `${label}: catalog view stays hidden`);
  assert.equal(state.albumHidden, true, `${label}: album view stays hidden`);
  assert.equal(state.transportHidden, true, `${label}: transport stays hidden`);
  assert.equal(state.audioPaused, true, `${label}: audio stays paused`);
  assert.equal(state.audioSrc, '', `${label}: no audio source is loaded`);
  return state;
}

async function waitForTerminalBootstrapFailure(page, label) {
  await page.waitForFunction(pageIsTerminalBootstrapFailure, undefined, { timeout: 8000 });
  return assertTerminalBootstrapFailure(page, label);
}

async function makeReleaseB() {
  const dir = await mkdtemp(join(tmpdir(), 'ousgroup-release-b-'));
  tempDirs.push(dir);
  for (const file of ['index.html', 'app.js', 'player.js', 'styles.css']) {
    await copyFile(join(SITE_ROOT, file), join(dir, file));
  }
  const appPath = join(dir, 'app.js');
  const app = await readFile(appPath, 'utf8');
  await writeFile(appPath, `${app}\nglobalThis.__ousgroupRelease = 'B';\n`);
  const { token } = syncAssetVersions(dir);
  return { dir, token };
}

for (const [label, browserKey, device] of BROWSERS) {
  test(`mobile ${label}: application initializes, loads critical resources and shows the catalog`, async () => {
    const catalog = await readCatalog();
    const server = await startSiteServer({ cacheControl: 'no-cache' });
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    const errors = [];
    const failedRequests = [];
    const responses = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('requestfailed', (request) =>
      failedRequests.push(`${request.method()} ${request.url()} ${request.failure()?.errorText}`),
    );
    page.on('response', (response) =>
      responses.push({ url: response.url(), status: response.status() }),
    );
    try {
      await page.goto(server.url, { waitUntil: 'load', timeout: 15000 });
      await waitForCatalog(page, catalog.albums.length);
      await page.waitForFunction(
        () => {
          const images = [...document.querySelectorAll('[data-catalog-cover]')];
          return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0);
        },
        undefined,
        { timeout: 10000 },
      );

      const urls = responses.map((entry) => new URL(entry.url));
      const hasResource = (name) =>
        responses.some((entry) => {
          const path = new URL(entry.url).pathname;
          return path.endsWith(`/${name}`) && entry.status === 200;
        });
      for (const name of ['styles.css', 'app.js', 'player.js', 'catalog.json']) {
        assert.ok(hasResource(name), `${label}: ${name} loaded with status 200`);
      }
      for (const id of catalog.albums) {
        assert.ok(
          urls.some(
            (url) =>
              url.pathname === `/ousgroup/albums/${id}/album.json` &&
              responses.find((entry) => entry.url === url.href)?.status === 200,
          ),
          `${label}: album manifest loaded for ${id}`,
        );
      }
      assert.deepEqual(failedRequests, [], `${label}: no failed requests`);
      assert.deepEqual(
        responses.filter((entry) => entry.status >= 400),
        [],
        `${label}: no HTTP error responses`,
      );
      assert.deepEqual(errors, [], `${label}: no uncaught/fatal browser errors`);

      const firstId = catalog.albums[0];
      const manifest = JSON.parse(
        await readFile(join(SITE_ROOT, 'albums', firstId, 'album.json'), 'utf8'),
      );
      await page.locator(`[data-catalog-link][data-album-id="${firstId}"]`).click();
      await page.waitForFunction(
        () => document.querySelector('[data-album-view]')?.hidden === false,
        undefined,
        { timeout: 5000 },
      );
      assert.equal(
        await page.locator('[data-track-index]').count(),
        manifest.tracks.length,
        `${label}: album tracklist rendered`,
      );
      await page.waitForFunction(
        () => {
          const cover = document.querySelector('[data-cover]');
          return cover && cover.complete && cover.naturalWidth > 0 && !cover.hidden;
        },
        undefined,
        { timeout: 10000 },
      );
      assert.deepEqual(errors, [], `${label}: no errors after opening the album`);
    } finally {
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: module loading failure shows an actionable error and retry recovers`, async () => {
    const catalog = await readCatalog();
    const server = await startSiteServer({ cacheControl: 'no-cache' });
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    let failApp = true;
    await page.route(
      (url) => url.pathname === '/ousgroup/app.js',
      (route) =>
        failApp
          ? route.fulfill({
              status: 404,
              contentType: 'text/plain',
              headers: { 'cache-control': 'no-store' },
              body: 'Not Found',
            })
          : route.continue(),
    );
    try {
      await page.goto(server.url, { waitUntil: 'load', timeout: 15000 });
      await waitForErrorNotice(page);
      failApp = false;
      await page.locator('[data-retry]').click();
      await page.waitForURL((url) => url.searchParams.has('_ousgroup_refresh'), {
        timeout: 5000,
      });
      await waitForCatalog(page, catalog.albums.length);
    } finally {
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: hanging catalog response body times out and retry recovers`, async () => {
    const catalog = await readCatalog();
    let hangCatalog = true;
    let catalogStarted;
    const started = new Promise((resolveStarted) => {
      catalogStarted = resolveStarted;
    });
    const server = await startSiteServer({
      cacheControl: 'no-store',
      hook: (rel, req, res) => {
        if (rel !== 'catalog.json' || !hangCatalog) return false;
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.write('{"version":1,');
        catalogStarted();
        return true;
      },
    });
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    try {
      await page.clock.install();
      await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await started;
      await page.waitForFunction(
        () => document.querySelector('[data-status-text]')?.textContent.trim() === 'Ładowanie albumów…',
        undefined,
        { timeout: 5000 },
      );
      await page.clock.runFor(16000);
      await waitForErrorNotice(page);
      hangCatalog = false;
      await page.locator('[data-retry]').click();
      await waitForCatalog(page, catalog.albums.length);
    } finally {
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: hanging stylesheet does not block the bootstrap fallback; terminal failure persists after release, retry reloads`, async () => {
    const catalog = await readCatalog();
    const cssBody = await readFile(join(SITE_ROOT, 'styles.css'));
    let hangStylesheet = true;
    let stylesheetStarted;
    const started = new Promise((resolveStarted) => {
      stylesheetStarted = resolveStarted;
    });
    let heldStylesheetRes = null;
    const releaseStylesheet = () => {
      const res = heldStylesheetRes;
      if (res && !res.destroyed && !res.writableEnded) {
        res.writeHead(200, {
          'Content-Type': 'text/css; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(cssBody);
      }
    };
    const server = await startSiteServer({
      cacheControl: 'no-store',
      hook: (rel, req, res) => {
        if (!hangStylesheet || !rel.startsWith('styles.css')) return false;
        heldStylesheetRes = res;
        stylesheetStarted();
        return true;
      },
    });
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    try {
      await page.clock.install();
      // A held stylesheet blocks the load event (and, in Chromium, every
      // following script). Wait until the fallback is registered and the
      // document body is parsed so the timeout has a host to render into
      // before advancing the controlled clock.
      await page.goto(server.url, { waitUntil: 'commit', timeout: 15000 });
      await started;
      await page.waitForFunction(
        () =>
          Boolean(window.OusGroupBootstrap) &&
          Boolean(document.body) &&
          document.body.children.length > 0,
        undefined,
        { timeout: 8000 },
      );
      await page.clock.runFor(16000);
      // The fallback (installed before the stylesheet) must render a
      // DOM-ready, actionable error even though CSS/DOMContentLoaded are
      // still stalled — a blank page here is the regression. While the
      // stylesheet is held this is DOM/computed-style evidence only, not
      // styled visual rendering.
      await waitForVisibleLoadError(page);
      const cssResponse = page.waitForResponse(
        (response) => new URL(response.url()).pathname.endsWith('/styles.css'),
        { timeout: 8000 },
      );
      hangStylesheet = false;
      releaseStylesheet();
      await cssResponse;
      // The load event fires after any deferred module script the
      // release unblocked has run and the stylesheet has applied.
      await waitForPageLoad(page);
      // Terminal failure is the only supported outcome after release:
      // the stylesheet completing (and, in Chromium, the module then
      // running) must not silently replace it with the catalog.
      await waitForTerminalBootstrapFailure(page, `${label} after stylesheet release`);
      await page.locator('[data-retry]').click();
      await page.waitForURL((url) => url.searchParams.has('_ousgroup_refresh'), {
        timeout: 5000,
      });
      await waitForCatalog(page, catalog.albums.length);
    } finally {
      hangStylesheet = false;
      releaseStylesheet();
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: bootstrap timeout before the body exists still renders an actionable error once the body arrives; terminal failure persists after stylesheet release`, async () => {
    const catalog = await readCatalog();
    const cssBody = await readFile(join(SITE_ROOT, 'styles.css'));
    const indexHtml = await readFile(join(SITE_ROOT, 'index.html'), 'utf8');
    const split = indexHtml.indexOf('<body>');
    assert.ok(split > 0, 'index.html has a body start');
    const headHtml = indexHtml.slice(0, split);
    const bodyHtml = indexHtml.slice(split);
    let deliverHead;
    const headSent = new Promise((resolveSent) => {
      deliverHead = resolveSent;
    });
    let releaseBody;
    const bodyGate = new Promise((resolveGate) => {
      releaseBody = resolveGate;
    });
    let stylesheetStarted;
    const started = new Promise((resolveStarted) => {
      stylesheetStarted = resolveStarted;
    });
    let heldStylesheetRes = null;
    let hangStylesheet = true;
    let interceptIndex = true;
    let bodyReleased = false;
    const releaseStylesheet = () => {
      const res = heldStylesheetRes;
      if (res && !res.destroyed && !res.writableEnded) {
        try {
          res.writeHead(200, {
            'Content-Type': 'text/css; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(cssBody);
        } catch {
          // The request may already have been torn down by cleanup.
        }
      }
    };
    const server = await startSiteServer({
      cacheControl: 'no-store',
      hook: async (rel, req, res) => {
        if (rel === 'index.html' && interceptIndex) {
          interceptIndex = false;
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.write(headHtml);
          deliverHead();
          await bodyGate;
          res.end(bodyHtml);
          return true;
        }
        if (!hangStylesheet || !rel.startsWith('styles.css')) return false;
        heldStylesheetRes = res;
        stylesheetStarted();
        return true;
      },
    });
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    try {
      await page.clock.install();
      await page.goto(server.url, { waitUntil: 'commit', timeout: 15000 });
      await headSent;
      await started;
      await page.waitForFunction(
        () => Boolean(window.OusGroupBootstrap) && !document.body,
        undefined,
        { timeout: 8000 },
      );
      await page.clock.runFor(16000);
      assert.equal(
        await page.evaluate(() => Boolean(document.body)),
        false,
        'timeout fired before the body was parsed',
      );
      releaseBody();
      bodyReleased = true;
      // DOM-level readiness while the stylesheet is still held (see
      // waitForVisibleLoadError), not styled visual evidence.
      await waitForVisibleLoadErrorDom(page);
      const cssResponse = page.waitForResponse(
        (response) => new URL(response.url()).pathname.endsWith('/styles.css'),
        { timeout: 8000 },
      );
      hangStylesheet = false;
      releaseStylesheet();
      await cssResponse;
      await waitForPageLoad(page);
      // Terminal failure is the only supported outcome after release;
      // recovery is the explicit retry reload, clicked for real.
      await waitForTerminalBootstrapFailure(page, `${label} after stylesheet release`);
      await page.locator('[data-retry]').click();
      await page.waitForURL((url) => url.searchParams.has('_ousgroup_refresh'), {
        timeout: 5000,
      });
      await waitForCatalog(page, catalog.albums.length);
    } finally {
      if (!bodyReleased) releaseBody();
      hangStylesheet = false;
      releaseStylesheet();
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: a failed stylesheet does not trigger a false bootstrap timeout after the app settles`, async () => {
    const catalog = await readCatalog();
    const server = await startSiteServer({
      cacheControl: 'no-store',
      hook: (rel, req, res) => {
        if (!rel.startsWith('styles.css')) return false;
        res.writeHead(404, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end('Not Found');
        return true;
      },
    });
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    try {
      await page.clock.install();
      await page.goto(server.url, { waitUntil: 'commit', timeout: 15000 });
      await waitForCatalog(page, catalog.albums.length);
      await page.clock.runFor(16000);
      const state = await page.evaluate(() => {
        const catalogView = document.querySelector('[data-catalog-view]');
        const notice = document.querySelector('[data-notice]');
        return {
          catalogVisible: Boolean(catalogView && !catalogView.hidden),
          noticeVisible: Boolean(notice && !notice.hidden && notice.getClientRects().length > 0),
          status: document.querySelector('[data-status-text]')?.textContent ?? '',
        };
      });
      assert.equal(state.catalogVisible, true, 'catalog remains visible past the watchdog deadline');
      assert.equal(state.noticeVisible, false, 'no false bootstrap error hides the catalog');
      assert.doesNotMatch(state.status, /Nie udało się wczytać/);
    } finally {
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: bootstrap timeout with a finished empty body still renders an actionable error`, async () => {
    const indexHtml = await readFile(join(SITE_ROOT, 'index.html'), 'utf8');
    const split = indexHtml.indexOf('<body>');
    assert.ok(split > 0, 'index.html has a body start');
    const headHtml = indexHtml
      .slice(0, split)
      .replace(/<script\b[^>]*type="module"[^>]*><\/script>/, '');
    assert.equal(headHtml.includes('type="module"'), false, 'test serves a shell without app module');
    const server = await startSiteServer({
      cacheControl: 'no-store',
      hook: (rel, req, res) => {
        if (rel !== 'index.html') return false;
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(headHtml);
        return true;
      },
    });
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    try {
      await page.clock.install();
      await page.goto(server.url, { waitUntil: 'commit', timeout: 15000 });
      await page.waitForFunction(
        () =>
          Boolean(window.OusGroupBootstrap) &&
          Boolean(document.body) &&
          document.body.children.length === 0,
        undefined,
        { timeout: 8000 },
      );
      await page.clock.runFor(16000);
      await waitForVisibleLoadError(page);
    } finally {
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: bootstrap timeout with an empty body finishing while DOMContentLoaded is blocked renders error before CSS release, persists after release and retry reloads`, async () => {
    const catalog = await readCatalog();
    const indexHtml = await readFile(join(SITE_ROOT, 'index.html'), 'utf8');
    const split = indexHtml.indexOf('<body>');
    assert.ok(split > 0, 'index.html has a body start');
    const headHtml = indexHtml.slice(0, split);
    const cssBody = await readFile(join(SITE_ROOT, 'styles.css'));
    let indexStarted;
    const started = new Promise((resolveStarted) => {
      indexStarted = resolveStarted;
    });
    let finishBody;
    const bodyGate = new Promise((resolveGate) => {
      finishBody = resolveGate;
    });
    let stylesheetStarted;
    const cssStarted = new Promise((resolveStarted) => {
      stylesheetStarted = resolveStarted;
    });
    let heldStylesheetRes = null;
    let hangStylesheet = true;
    let interceptIndex = true;
    let bodyFinished = false;
    const finishBodyResponse = () => {
      if (bodyFinished) return;
      bodyFinished = true;
      finishBody();
    };
    const releaseStylesheet = () => {
      const res = heldStylesheetRes;
      if (res && !res.destroyed && !res.writableEnded) {
        try {
          res.writeHead(200, {
            'Content-Type': 'text/css; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(cssBody);
        } catch {
          // The request may already have been torn down by cleanup.
        }
      }
    };
    const server = await startSiteServer({
      cacheControl: 'no-store',
      hook: async (rel, req, res) => {
        if (rel === 'index.html' && interceptIndex) {
          interceptIndex = false;
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.write(headHtml);
          res.write('<body>');
          indexStarted();
          await bodyGate;
          res.end('');
          return true;
        }
        if (!hangStylesheet || !rel.startsWith('styles.css')) return false;
        heldStylesheetRes = res;
        stylesheetStarted();
        return true;
      },
    });
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    try {
      await page.clock.install();
      await page.goto(server.url, { waitUntil: 'commit', timeout: 15000 });
      await started;
      await cssStarted;
      await page.waitForFunction(
        () =>
          Boolean(window.OusGroupBootstrap) &&
          Boolean(document.body) &&
          document.body.children.length === 0 &&
          document.readyState === 'loading',
        undefined,
        { timeout: 8000 },
      );
      await page.clock.runFor(16000);
      finishBodyResponse();
      // DOM-level readiness only: the stylesheet is still pending, so
      // this is not styled/visual evidence (see helpers above).
      await waitForVisibleLoadErrorDom(page);
      assert.ok(
        heldStylesheetRes && !heldStylesheetRes.writableEnded,
        'error UI rendered (DOM-level) while the stylesheet is still held',
      );
      const cssResponse = page.waitForResponse(
        (response) => new URL(response.url()).pathname.endsWith('/styles.css'),
        { timeout: 8000 },
      );
      hangStylesheet = false;
      releaseStylesheet();
      await cssResponse;
      await waitForPageLoad(page);
      // After release the fallback is styled and actionable, and remains
      // terminal rather than silently turning into an application view.
      await waitForVisibleLoadError(page);
      assert.equal(
        await page.evaluate(() => window.OusGroupBootstrap?.failed),
        true,
        'terminal failure persists after stylesheet release',
      );
      await page.locator('[data-retry]').click();
      await page.waitForURL((url) => url.searchParams.has('_ousgroup_refresh'), {
        timeout: 5000,
      });
      await waitForCatalog(page, catalog.albums.length);
    } finally {
      finishBodyResponse();
      hangStylesheet = false;
      releaseStylesheet();
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: returning user with warmed cache stays consistent across two releases`, async () => {
    const catalog = await readCatalog();
    const releaseB = await makeReleaseB();
    const server = await startSiteServer({ cacheControl: 'public, max-age=600' });
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    try {
      await page.goto(server.url, { waitUntil: 'load', timeout: 15000 });
      await waitForCatalog(page, catalog.albums.length);
      const releaseAToken = await page.evaluate(() => {
        const script = document.querySelector('script[type="module"][src]');
        return new URL(script.src).searchParams.get('v');
      });
      assert.ok(releaseAToken, `${label}: release A HTML references versioned assets`);

      server.state.releaseDir = releaseB.dir;
      await page.goto('about:blank');
      await page.goto(server.url, { waitUntil: 'load', timeout: 15000 });
      await waitForCatalog(page, catalog.albums.length);
      const warmed = await page.evaluate(() => ({
        token: new URL(document.querySelector('script[type="module"][src]').src).searchParams.get('v'),
        release: globalThis.__ousgroupRelease,
      }));
      assert.equal(warmed.token, releaseAToken, `${label}: cached HTML keeps release A assets`);
      assert.equal(warmed.release, undefined, `${label}: cached release A app.js stays paired with HTML`);

      const freshContext = await browsers[browserKey].newContext({ ...device });
      const freshPage = await freshContext.newPage();
      try {
        await freshPage.goto(server.url, { waitUntil: 'load', timeout: 15000 });
        await waitForCatalog(freshPage, catalog.albums.length);
        const fresh = await freshPage.evaluate(() => ({
          token: new URL(document.querySelector('script[type="module"][src]').src).searchParams.get('v'),
          release: globalThis.__ousgroupRelease,
        }));
        assert.notEqual(fresh.token, releaseAToken, `${label}: new HTML references new release token`);
        assert.equal(fresh.token, releaseB.token, `${label}: new HTML references release B token`);
        assert.equal(fresh.release, 'B', `${label}: fresh visitor loads release B app.js`);
      } finally {
        await freshContext.close();
      }
    } finally {
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: artwork toggle by touch loads the back once only on toggle, renders real front/back with a stable stage, and does not disturb playing track 01`, async () => {
    const { id, manifest } = await firstAlbumWithBack();
    const backRel = `albums/${id}/${manifest.artwork.back.src}`;
    const server = await startSiteServer();
    const context = await browsers[browserKey].newContext({ ...device });
    const page = await context.newPage();
    const backRequests = () => server.state.requests.filter((rel) => rel === backRel).length;
    const audioSnapshot = () =>
      page.evaluate(() => {
        const audio = document.querySelector('#audio');
        return {
          paused: audio.paused,
          currentSrc: audio.currentSrc,
          currentTime: audio.currentTime,
          status: document.querySelector('[data-player]')?.dataset.status,
          selected: document.querySelector('[data-track-index="0"]')?.getAttribute('aria-current'),
        };
      });
    try {
      await page.goto(`${server.url}?album=${encodeURIComponent(id)}`, {
        waitUntil: 'load',
        timeout: 15000,
      });
      await waitForArtworkSide(page, 'front');
      let state = await artworkSnapshot(page);
      assert.equal(backRequests(), 0, `${label}: no back request on album entry`);
      assert.equal(state.back.hasSrc, false, `${label}: back has no src before toggle`);
      assert.equal(state.back.naturalWidth, 0, `${label}: back not loaded before toggle`);
      assertFrontShown(state, manifest, label);
      assertBackHidden(state, label);
      assert.deepEqual(
        state.toggle,
        {
          label: 'Obróć na tylną okładkę',
          text: 'Obróć',
          busy: null,
          disabled: false,
          hidden: false,
        },
        `${label}: initial toggle label/text/state`,
      );
      const stageBefore = state.stageRect;

      // Real playback of track 01, then toggle by touch underneath it.
      await page.locator('[data-track-index="0"]').tap();
      await page.waitForFunction(
        () => {
          const audio = document.querySelector('#audio');
          return (
            audio &&
            !audio.paused &&
            audio.currentSrc.includes('/audio/01.m4a') &&
            audio.currentTime > 0.3 &&
            document.querySelector('[data-player]')?.dataset.status === 'playing'
          );
        },
        undefined,
        { timeout: 10000 },
      );
      const before = await audioSnapshot();
      assert.equal(before.selected, 'true', `${label}: track 01 selected before toggle`);

      await page.locator('[data-artwork-toggle]').tap();
      await waitForArtworkSide(page, 'back');
      state = await artworkSnapshot(page);
      assert.equal(backRequests(), 1, `${label}: back loaded exactly once, only on toggle`);
      assertBackShown(state, manifest, label);
      assert.equal(state.front.opacity, '0', `${label}: front computed-hidden while back shown`);
      assert.equal(state.toggle.label, 'Obróć na przednią okładkę', `${label}: back toggle label`);
      assert.equal(state.toggle.text, 'Obróć', `${label}: back toggle visible text`);
      assert.equal(state.toggle.busy, null, `${label}: no aria-busy once back shown`);
      assertStageStable(stageBefore, state.stageRect, label);

      const afterBack = await audioSnapshot();
      assert.equal(afterBack.paused, false, `${label}: toggle does not pause playback`);
      assert.equal(afterBack.currentSrc, before.currentSrc, `${label}: toggle keeps the playing src`);
      assert.ok(
        afterBack.currentTime >= before.currentTime,
        `${label}: toggle does not rewind (currentTime non-decreasing)`,
      );
      assert.equal(afterBack.selected, 'true', `${label}: selected track unchanged by toggle`);
      assert.equal(afterBack.status, before.status, `${label}: player status unchanged by toggle`);

      // Tap back to front: still exactly one back download, front really
      // shown again, and playback still undisturbed.
      await page.locator('[data-artwork-toggle]').tap();
      await waitForArtworkSide(page, 'front');
      state = await artworkSnapshot(page);
      assert.equal(backRequests(), 1, `${label}: returning to front downloads no second back`);
      assertFrontShown(state, manifest, label);
      assertBackHidden(state, label);
      assert.equal(state.toggle.label, 'Obróć na tylną okładkę', `${label}: front toggle label restored`);
      assertStageStable(stageBefore, state.stageRect, label);

      const afterFront = await audioSnapshot();
      assert.equal(afterFront.paused, false, `${label}: toggle back keeps playback running`);
      assert.equal(afterFront.currentSrc, before.currentSrc, `${label}: toggle back keeps the playing src`);
      assert.ok(
        afterFront.currentTime >= afterBack.currentTime,
        `${label}: toggle back does not rewind`,
      );
      assert.equal(afterFront.selected, 'true', `${label}: selected track unchanged by toggle back`);
      assert.equal(afterFront.status, before.status, `${label}: player status unchanged by toggle back`);
    } finally {
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: reduced-motion emulation effectively disables transitions/animations and smooth scrolling, and the artwork toggle still completes visibly`, async () => {
    const { id, manifest } = await firstAlbumWithBack();
    const backRel = `albums/${id}/${manifest.artwork.back.src}`;
    const server = await startSiteServer();
    const context = await browsers[browserKey].newContext({ ...device, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const backRequests = () => server.state.requests.filter((rel) => rel === backRel).length;
    try {
      await page.goto(`${server.url}?album=${encodeURIComponent(id)}`, {
        waitUntil: 'load',
        timeout: 15000,
      });
      await waitForArtworkSide(page, 'front');
      assert.equal(backRequests(), 0, `${label}: no back request on album entry (reduced motion)`);

      const motion = await page.evaluate(() => {
        const pick = (sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const style = getComputedStyle(el);
          return {
            transitionDuration: style.transitionDuration,
            animationDuration: style.animationDuration,
            scrollBehavior: style.scrollBehavior,
          };
        };
        return {
          reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
          html: pick('html'),
          front: pick('[data-cover]'),
          back: pick('[data-cover-back]'),
          toggle: pick('[data-artwork-toggle]'),
        };
      });
      assert.equal(motion.reduced, true, `${label}: reduced-motion media actually emulated`);
      const seconds = (value) => {
        const amount = parseFloat(value);
        return (value || '').trim().endsWith('ms') ? amount / 1000 : amount;
      };
      for (const [name, style] of Object.entries({
        html: motion.html,
        front: motion.front,
        back: motion.back,
        toggle: motion.toggle,
      })) {
        assert.ok(style, `${label}: ${name} computed style exists`);
        assert.ok(
          seconds(style.transitionDuration) <= 0.001,
          `${label}: ${name} transition effectively disabled (${style.transitionDuration})`,
        );
        assert.ok(
          seconds(style.animationDuration) <= 0.001,
          `${label}: ${name} animation effectively disabled (${style.animationDuration})`,
        );
        assert.equal(style.scrollBehavior, 'auto', `${label}: ${name} scroll-behavior auto`);
      }

      await page.locator('[data-artwork-toggle]').tap();
      await waitForArtworkSide(page, 'back');
      const state = await artworkSnapshot(page);
      assert.equal(backRequests(), 1, `${label}: back loaded exactly once under reduced motion`);
      assertBackShown(state, manifest, label);
      assert.equal(state.front.opacity, '0', `${label}: front computed-hidden under reduced motion`);
      assert.equal(state.toggle.label, 'Obróć na przednią okładkę', `${label}: back toggle label under reduced motion`);
    } finally {
      await context.close();
      await server.close();
    }
  });
}

// Terminal bootstrap failure isolation (WebKit only): WebKit runs the
// application module while a stylesheet is pending, so a direct album
// can already be initialized (and Media Session handlers registered)
// when the watchdog fails. Chromium blocks the module behind the held
// stylesheet, so this initialized-album sequence cannot occur there;
// Chromium is covered by the cross-browser hanging-stylesheet tests
// above, where only the fallback renders and must persist after release.
test('mobile WebKit: terminal bootstrap failure stays authoritative over lifecycle, routing and Media Session after direct album init', async () => {
  const catalog = await readCatalog();
  assert.ok(catalog.albums.length >= 2, 'test needs at least two catalog albums');
  const [targetId, otherId] = catalog.albums;
  const manifest = JSON.parse(
    await readFile(join(SITE_ROOT, 'albums', targetId, 'album.json'), 'utf8'),
  );
  const firstTrack = manifest.tracks[0];
  const expectedTitle = firstTrack.bonus
    ? `${firstTrack.title} (Bonus Track)`
    : firstTrack.title;
  const cssBody = await readFile(join(SITE_ROOT, 'styles.css'));
  let hangStylesheet = true;
  let stylesheetStarted;
  const started = new Promise((resolveStarted) => {
    stylesheetStarted = resolveStarted;
  });
  let heldStylesheetRes = null;
  const releaseStylesheet = () => {
    const res = heldStylesheetRes;
    if (res && !res.destroyed && !res.writableEnded) {
      try {
        res.writeHead(200, {
          'Content-Type': 'text/css; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(cssBody);
      } catch {
        // The request may already have been torn down by cleanup.
      }
    }
  };
  const server = await startSiteServer({
    cacheControl: 'no-store',
    hook: (rel, req, res) => {
      if (!hangStylesheet || !rel.startsWith('styles.css')) return false;
      heldStylesheetRes = res;
      stylesheetStarted();
      return true;
    },
  });
  const context = await browsers.webkit.newContext({ ...devices['iPhone 13'] });
  // Capture the handlers the app registers with Media Session, using
  // the same double shape as the Cypress suite, so this test can invoke
  // a previously registered action exactly as the browser would.
  await context.addInitScript(() => {
    const handlers = new Map();
    const state = { metadata: null, playbackState: 'none' };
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
    const session = {
      get metadata() {
        return state.metadata;
      },
      set metadata(value) {
        state.metadata = value;
      },
      get playbackState() {
        return state.playbackState;
      },
      set playbackState(value) {
        state.playbackState = value;
      },
      setActionHandler(action, handler) {
        if (handler === null) handlers.delete(action);
        else if (typeof handler === 'function') handlers.set(action, handler);
        else throw new TypeError('handler must be a function or null');
      },
    };
    Object.defineProperty(window.navigator, 'mediaSession', {
      configurable: true,
      get: () => session,
    });
    Object.defineProperty(window, 'MediaMetadata', {
      configurable: true,
      value: TestMediaMetadata,
    });
    window.__mediaSessionTest = {
      handlers,
      state,
      actions: () => [...handlers.keys()],
      invoke(action) {
        const handler = handlers.get(action);
        if (typeof handler !== 'function') return false;
        handler({ action });
        return true;
      },
    };
  });
  const page = await context.newPage();
  const audioRequestCount = () =>
    server.state.requests.filter((rel) => rel.includes('/audio/')).length;
  const popstateTo = async (href) => {
    await page.evaluate((route) => {
      window.history.pushState({}, '', route);
      window.dispatchEvent(new Event('popstate'));
    }, href);
  };
  try {
    await page.clock.install();
    await page.goto(`${server.url}?album=${encodeURIComponent(targetId)}`, {
      waitUntil: 'commit',
      timeout: 15000,
    });
    await started;
    // Precondition: despite the held stylesheet, WebKit has initialized
    // the direct album and registered Media Session handlers for it.
    await waitForDirectAlbumInitialized(page, expectedTitle);
    const beforeFailure = await page.evaluate(pageTerminalBootstrapSnapshot);
    assert.equal(beforeFailure.failed, false, 'setup: bootstrap has not failed yet');
    assert.equal(beforeFailure.albumHidden, false, 'setup: direct album view is shown');
    assert.equal(
      beforeFailure.mediaTitle,
      expectedTitle,
      'setup: Media Session metadata describes the initialized album',
    );

    await page.clock.runFor(16000);
    // Not styled evidence: the stylesheet is still held, so this is
    // DOM/computed-style readiness of the fallback.
    await waitForTerminalBootstrapFailure(page, 'WebKit after watchdog timeout');

    // Lifecycle synchronization must not re-render over the fallback.
    await page.evaluate(() => {
      window.dispatchEvent(new Event('pageshow'));
    });
    await assertTerminalBootstrapFailure(page, 'WebKit after pageshow');

    const visibilityState = await page.evaluate(() => {
      try {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'visible',
        });
      } catch {
        // Fall through to the visibilityState assertion below.
      }
      document.dispatchEvent(new Event('visibilitychange'));
      return document.visibilityState;
    });
    assert.equal(
      visibilityState,
      'visible',
      'setup: document can be presented as visible for visibilitychange',
    );
    await assertTerminalBootstrapFailure(page, 'WebKit after visibilitychange');

    // Previously registered Media Session actions must not start audio
    // or alter the Media Session state left by terminal failure.
    const beforeMedia = await assertTerminalBootstrapFailure(
      page,
      'WebKit before Media Session actions',
    );
    const audioRequestsBefore = audioRequestCount();
    const invoked = await page.evaluate(() =>
      ['play', 'pause', 'previoustrack', 'nexttrack'].map((action) => [
        action,
        window.__mediaSessionTest.invoke(action),
      ]),
    );
    assert.deepEqual(
      invoked,
      [
        ['play', true],
        ['pause', true],
        ['previoustrack', true],
        ['nexttrack', true],
      ],
      'setup: all four previously registered Media Session handlers were invoked',
    );
    const afterMedia = await assertTerminalBootstrapFailure(
      page,
      'WebKit after Media Session actions',
    );
    assert.equal(
      afterMedia.mediaTitle,
      beforeMedia.mediaTitle,
      'Media Session actions do not change the selected track metadata',
    );
    assert.equal(
      afterMedia.mediaPlaybackState,
      beforeMedia.mediaPlaybackState,
      'Media Session actions do not change playback state',
    );
    assert.equal(
      afterMedia.mediaPlaybackState,
      'none',
      'Media Session actions do not start playback state',
    );
    assert.equal(
      audioRequestCount(),
      audioRequestsBefore,
      'Media Session actions fetch no audio',
    );

    // Routing must not unhide a view or clear the fallback.
    await popstateTo('./');
    await assertTerminalBootstrapFailure(page, 'WebKit after popstate to catalog');
    await popstateTo(`?album=${encodeURIComponent(otherId)}`);
    await assertTerminalBootstrapFailure(page, 'WebKit after popstate to another album');
    await popstateTo('./');
    await assertTerminalBootstrapFailure(page, 'WebKit after popstate back to catalog');

    // Completing the pending stylesheet must not clear the failure.
    const cssResponse = page.waitForResponse(
      (response) => new URL(response.url()).pathname.endsWith('/styles.css'),
      { timeout: 8000 },
    );
    hangStylesheet = false;
    releaseStylesheet();
    await cssResponse;
    await waitForPageLoad(page);
    await waitForTerminalBootstrapFailure(page, 'WebKit after stylesheet release');

    // Recovery is a real click on the (now styled, actionable) retry
    // action; it reloads and reaches a healthy catalog.
    await page.locator('[data-retry]').click();
    await page.waitForURL((url) => url.searchParams.has('_ousgroup_refresh'), {
      timeout: 5000,
    });
    await waitForCatalog(page, catalog.albums.length);
  } finally {
    hangStylesheet = false;
    releaseStylesheet();
    await context.close();
    await server.close();
  }
});

// A manifest still in flight when the watchdog fails must not revive
// the app when it later completes. WebKit only (see above): app.js is
// held and released at fake t+10s, so the shared fetch deadline
// (~t+25s) has not fired when the watchdog (t+15s) fails — the later
// completion is a real in-flight completion, not an abort.
test('mobile WebKit: pending album manifest completing after terminal failure does not clear it; recovery reloads to catalog', async () => {
  const catalog = await readCatalog();
  assert.ok(catalog.albums.length >= 2, 'test needs at least two catalog albums');
  const [targetId, heldId] = catalog.albums;
  const cssBody = await readFile(join(SITE_ROOT, 'styles.css'));
  const appBody = await readFile(join(SITE_ROOT, 'app.js'));
  const heldManifestBody = await readFile(
    join(SITE_ROOT, 'albums', heldId, 'album.json'),
  );
  let hangStylesheet = true;
  let holdApp = true;
  let holdManifest = true;
  const held = { css: null, app: null, manifest: null };
  const releases = {
    css: [cssBody, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' }],
    app: [appBody, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }],
    manifest: [
      heldManifestBody,
      { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    ],
  };
  const releaseHeld = (key) => {
    const res = held[key];
    if (res && !res.destroyed && !res.writableEnded) {
      try {
        const [body, headers] = releases[key];
        res.writeHead(200, headers);
        res.end(body);
      } catch {
        // The request may already have been torn down by cleanup.
      }
    }
  };
  let resolveCssStarted;
  let resolveAppStarted;
  let resolveManifestStarted;
  const cssStarted = new Promise((resolveStarted) => {
    resolveCssStarted = resolveStarted;
  });
  const appStarted = new Promise((resolveStarted) => {
    resolveAppStarted = resolveStarted;
  });
  const manifestStarted = new Promise((resolveStarted) => {
    resolveManifestStarted = resolveStarted;
  });
  const server = await startSiteServer({
    cacheControl: 'no-store',
    hook: (rel, req, res) => {
      if (hangStylesheet && rel.startsWith('styles.css')) {
        held.css = res;
        resolveCssStarted();
        return true;
      }
      if (holdApp && rel === 'app.js') {
        held.app = res;
        resolveAppStarted();
        return true;
      }
      if (holdManifest && rel === `albums/${heldId}/album.json`) {
        held.manifest = res;
        resolveManifestStarted();
        return true;
      }
      return false;
    },
  });
  const context = await browsers.webkit.newContext({ ...devices['iPhone 13'] });
  const page = await context.newPage();
  try {
    await page.clock.install();
    await page.goto(`${server.url}?album=${encodeURIComponent(targetId)}`, {
      waitUntil: 'commit',
      timeout: 15000,
    });
    await Promise.all([cssStarted, appStarted]);
    await page.waitForFunction(
      () =>
        Boolean(window.OusGroupBootstrap) &&
        Boolean(document.body) &&
        document.body.children.length > 0,
      undefined,
      { timeout: 8000 },
    );
    await page.clock.runFor(10000);
    holdApp = false;
    releaseHeld('app');
    await manifestStarted;
    await page.clock.runFor(6000);
    await waitForTerminalBootstrapFailure(page, 'WebKit watchdog with pending manifest');

    const manifestResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith(`/albums/${heldId}/album.json`),
      { timeout: 8000 },
    );
    holdManifest = false;
    releaseHeld('manifest');
    await manifestResponse;
    await waitForTerminalBootstrapFailure(page, 'WebKit pending manifest completion');

    const cssResponse = page.waitForResponse(
      (response) => new URL(response.url()).pathname.endsWith('/styles.css'),
      { timeout: 8000 },
    );
    hangStylesheet = false;
    releaseHeld('css');
    await cssResponse;
    await waitForPageLoad(page);
    await waitForTerminalBootstrapFailure(page, 'WebKit stylesheet release after manifest');

    await page.evaluate(() => {
      window.history.pushState({}, '', './');
      window.dispatchEvent(new Event('popstate'));
    });
    await assertTerminalBootstrapFailure(page, 'WebKit popstate to catalog after manifest');
    await page.locator('[data-retry]').click();
    await page.waitForURL((url) => url.searchParams.has('_ousgroup_refresh'), {
      timeout: 5000,
    });
    await waitForCatalog(page, catalog.albums.length);
  } finally {
    hangStylesheet = false;
    holdApp = false;
    holdManifest = false;
    releaseHeld('css');
    releaseHeld('app');
    releaseHeld('manifest');
    await context.close();
    await server.close();
  }
});

// Sibling cancellation (Chromium only, to keep runtime low): when one
// manifest fails immediately, the still-open sibling manifest request
// must be aborted promptly — not left hanging until the shared
// deadline — and retry must recover once the server is healthy again.
test('mobile Chromium: sibling manifest held open is aborted when another manifest fails, then retry recovers', async () => {
  const catalog = await readCatalog();
  assert.ok(catalog.albums.length >= 2, 'test needs at least two catalog albums');
  const [idA, idB] = catalog.albums;
  let failMode = true;
  let resolveBStarted;
  let resolveBClosed;
  const bStarted = new Promise((resolveStarted) => {
    resolveBStarted = resolveStarted;
  });
  const bClosed = new Promise((resolveClosed) => {
    resolveBClosed = resolveClosed;
  });
  let heldBRes = null;
  const server = await startSiteServer({
    cacheControl: 'no-store',
    hook: (rel, req, res) => {
      if (!failMode) return false;
      if (rel === `albums/${idA}/album.json`) {
        res.writeHead(500, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.end('{}');
        return true;
      }
      if (rel === `albums/${idB}/album.json`) {
        // Headers + partial body, then held open indefinitely.
        heldBRes = res;
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.write('{"version":1,');
        // ServerResponse 'close' only: it fires on premature
        // termination of the held response (an abort), whereas the
        // request 'close' can fire as soon as the GET message ends.
        res.on('close', () => resolveBClosed());
        resolveBStarted();
        return true;
      }
      return false;
    },
  });
  const context = await browsers.chromium.newContext({ ...devices['Pixel 5'] });
  const page = await context.newPage();
  try {
    await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await bStarted;
    await waitForErrorNotice(page);
    // Bounded wait for the server-side close event only: resolves the
    // moment the abort lands, fails the test if it never does.
    let closeTimer;
    const closed = await Promise.race([
      bClosed.then(() => true),
      new Promise((resolveTimeout) => {
        closeTimer = setTimeout(() => resolveTimeout(false), 5000);
      }),
    ]);
    clearTimeout(closeTimer);
    assert.equal(
      closed,
      true,
      'held sibling manifest aborted promptly after the album failure (before any release/timeout)',
    );
    failMode = false;
    if (heldBRes && !heldBRes.destroyed) {
      try {
        heldBRes.end();
      } catch {
        // Already torn down by the abort; nothing to release.
      }
    }
    await page.locator('[data-retry]').click();
    await waitForCatalog(page, catalog.albums.length);
  } finally {
    failMode = false;
    await context.close();
    await server.close();
  }
});
