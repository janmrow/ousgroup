// Lightweight post-deployment smoke against the actual GitHub Pages site.
// Verifies successful initialization, catalog availability, resolved loading
// state, critical resources and absence of fatal bootstrap errors.
import { chromium, devices } from 'playwright';

const PRODUCTION_URL =
  process.env.PRODUCTION_URL || process.argv[2] || 'https://janmrow.github.io/ousgroup/';
const TIMEOUT_MS = 15000;

function fail(message) {
  throw new Error(message);
}

async function fetchOk(url, { json = false } = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) fail(`${url}: HTTP ${response.status}`);
  return json ? response.json() : response.text();
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ ...devices['Pixel 5'] });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const badResponses = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('requestfailed', (request) =>
    failedRequests.push(`${request.method()} ${request.url()} ${request.failure()?.errorText}`),
  );
  page.on('response', (response) => {
    if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`);
  });

  const base = new URL(PRODUCTION_URL);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  await page.goto(base.href, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(
    () => {
      const catalog = document.querySelector('[data-catalog-view]');
      const notice = document.querySelector('[data-notice]');
      const status = document.querySelector('[data-status-text]');
      const links = document.querySelectorAll('[data-catalog-link]');
      return (
        catalog &&
        !catalog.hidden &&
        links.length > 0 &&
        status?.textContent.trim() !== 'Ładowanie albumów…' &&
        (!notice || notice.hidden)
      );
    },
    undefined,
    { timeout: TIMEOUT_MS },
  );
  await page.waitForFunction(
    () => {
      const images = [...document.querySelectorAll('[data-catalog-cover]')];
      return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0);
    },
    undefined,
    { timeout: TIMEOUT_MS },
  );

  const catalog = await fetchOk(new URL('catalog.json', base), { json: true });
  if (!Array.isArray(catalog.albums) || catalog.albums.length === 0) {
    fail('production catalog.json is empty or invalid');
  }
  const linkCount = await page.locator('[data-catalog-link]').count();
  if (linkCount !== catalog.albums.length) {
    fail(`catalog links (${linkCount}) do not match catalog.json albums (${catalog.albums.length})`);
  }
  for (const id of catalog.albums) {
    const manifest = await fetchOk(new URL(`albums/${id}/album.json`, base), { json: true });
    if (manifest.id !== id) fail(`album manifest ${id} has id ${manifest.id}`);
  }

  const resources = await page.evaluate(() => ({
    script: document.querySelector('script[type="module"][src]')?.src,
    stylesheet: document.querySelector('link[rel="stylesheet"][href]')?.href,
  }));
  if (!resources.script || !resources.stylesheet) fail('missing module script or stylesheet');
  const appSource = await fetchOk(resources.script);
  await fetchOk(resources.stylesheet);
  const playerImport = /['"]([^'"]*player\.js[^'"]*)['"]/.exec(appSource)?.[1];
  if (!playerImport) fail('app module does not import player.js');
  await fetchOk(new URL(playerImport, resources.script));

  if (failedRequests.length > 0) fail(`failed requests:\n${failedRequests.join('\n')}`);
  if (badResponses.length > 0) fail(`HTTP error responses:\n${badResponses.join('\n')}`);
  if (pageErrors.length > 0) fail(`fatal page errors:\n${pageErrors.join('\n')}`);
  if (consoleErrors.length > 0) fail(`console errors:\n${consoleErrors.join('\n')}`);

  console.log(
    `Production smoke passed: ${base.href} (${catalog.albums.length} album(s), ` +
      `${linkCount} catalog link(s), loading resolved, critical assets 200, no fatal errors)`,
  );
} catch (error) {
  console.error(`Production smoke failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
