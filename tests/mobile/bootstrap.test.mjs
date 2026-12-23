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

function pageCatalogOrLoadError() {
  const visible = (el) => {
    if (!el || el.hidden) return false;
    const style = getComputedStyle(el);
    return (
      style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0
    );
  };
  const catalog = document.querySelector('[data-catalog-view]');
  if (visible(catalog) && document.querySelectorAll('[data-catalog-link]').length > 0) {
    return 'catalog';
  }
  const hasText = [...document.querySelectorAll('[data-status-text], div, p, span')].some(
    (el) =>
      visible(el) && /Nie udało się wczytać/.test(el.textContent || '') && el.textContent.length < 300,
  );
  const hasAction = [...document.querySelectorAll('button, a, [role="button"]')].some(
    (el) =>
      visible(el) &&
      !el.disabled &&
      /spróbuj ponownie|odśwież|załaduj ponownie/i.test(
        el.textContent || el.getAttribute('aria-label') || '',
      ),
  );
  return hasText && hasAction ? 'error' : false;
}

function pageClickVisibleRecovery() {
  const visible = (el) => {
    if (!el || el.hidden) return false;
    const style = getComputedStyle(el);
    return (
      style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0
    );
  };
  const action = [...document.querySelectorAll('button, a, [role="button"]')].find(
    (el) =>
      visible(el) &&
      !el.disabled &&
      /spróbuj ponownie|odśwież|załaduj ponownie/i.test(
        el.textContent || el.getAttribute('aria-label') || '',
      ),
  );
  if (!action) return false;
  action.click();
  return true;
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

  test(`mobile ${label}: hanging stylesheet does not block the bootstrap fallback; unhang + retry recovers`, async () => {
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
      // visible, actionable error even though CSS/DOMContentLoaded are
      // still stalled — a blank page here is the regression.
      await waitForVisibleLoadError(page);
      hangStylesheet = false;
      releaseStylesheet();
      // After the unhang the document may either stay on the terminal
      // fallback error (retry reloads fresh) or proceed into the
      // catalog; either way it must settle, never stay blank/loading.
      await page.waitForFunction(pageCatalogOrLoadError, undefined, { timeout: 8000 });
      const settled = await page.evaluate(pageCatalogOrLoadError);
      if (settled === 'error') {
        assert.equal(
          await page.evaluate(pageClickVisibleRecovery),
          true,
          'visible recovery action clicked',
        );
      }
      await waitForCatalog(page, catalog.albums.length);
    } finally {
      hangStylesheet = false;
      releaseStylesheet();
      await context.close();
      await server.close();
    }
  });

  test(`mobile ${label}: bootstrap timeout before the body exists still renders an actionable error once the body arrives`, async () => {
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
      await waitForVisibleLoadErrorDom(page);
      hangStylesheet = false;
      releaseStylesheet();
      await page.waitForFunction(pageCatalogOrLoadError, undefined, { timeout: 8000 });
      const settled = await page.evaluate(pageCatalogOrLoadError);
      if (settled === 'error') {
        assert.equal(
          await page.evaluate(pageClickVisibleRecovery),
          true,
          'visible recovery action clicked',
        );
      }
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

  test(`mobile ${label}: bootstrap timeout with an empty body finishing while DOMContentLoaded is blocked renders error before CSS release`, async () => {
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
      await waitForVisibleLoadErrorDom(page);
      assert.ok(
        heldStylesheetRes && !heldStylesheetRes.writableEnded,
        'error UI rendered while the stylesheet is still held',
      );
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
}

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
