// Lightweight post-deployment smoke against the actual GitHub Pages site.
// Verifies successful initialization, catalog availability, resolved loading
// state, critical resources, absence of fatal bootstrap errors and bounded
// GET Range audio delivery (206/Content-Range/audio/mp4) for every album.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, devices } from 'playwright';

const PRODUCTION_URL =
  process.env.PRODUCTION_URL || process.argv[2] || 'https://janmrow.github.io/ousgroup/';
const TIMEOUT_MS = 15000;
const RANGE_START = 0;
const RANGE_END = 99;
const RANGE_LENGTH = RANGE_END - RANGE_START + 1;
const RANGE_HEADER = `bytes=${RANGE_START}-${RANGE_END}`;

function fail(message) {
  throw new Error(message);
}

async function discardResponse(response, controller) {
  controller?.abort();
  try {
    await response.body?.cancel();
  } catch {
    // Aborting the request may already have torn down the body.
  }
}

export async function probeAudioRange(
  url,
  { albumId, track, fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {},
) {
  const label = `${albumId ? `album ${albumId}` : 'album'} ${track ?? 'audio'} (${url})`;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { Range: RANGE_HEADER, 'Cache-Control': 'no-cache' },
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) throw new Error(`${label}: audio range request timed out after ${timeoutMs}ms`);
      throw new Error(`${label}: audio range request failed: ${error?.message ?? error}`);
    }
    if (response.status !== 206) {
      await discardResponse(response, controller);
      throw new Error(
        `${label}: expected HTTP 206 Partial Content for GET Range ${RANGE_HEADER}, got HTTP ${response.status}`,
      );
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.split(';', 1)[0].trim().toLowerCase() !== 'audio/mp4') {
      await discardResponse(response, controller);
      throw new Error(
        `${label}: expected Content-Type audio/mp4, got ${JSON.stringify(contentType || null)}`,
      );
    }
    const acceptRanges = (response.headers.get('accept-ranges') ?? '').trim().toLowerCase();
    if (acceptRanges !== 'bytes') {
      await discardResponse(response, controller);
      throw new Error(
        `${label}: expected Accept-Ranges: bytes, got ${JSON.stringify(acceptRanges || null)}`,
      );
    }
    const contentRange = (response.headers.get('content-range') ?? '').trim();
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(contentRange);
    if (!match) {
      await discardResponse(response, controller);
      throw new Error(
        `${label}: expected valid Content-Range bytes ${RANGE_START}-${RANGE_END}/<total>, got ${JSON.stringify(contentRange || null)}`,
      );
    }
    const [start, end, total] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (
      start !== RANGE_START ||
      end !== RANGE_END ||
      !Number.isSafeInteger(total) ||
      total <= RANGE_END
    ) {
      await discardResponse(response, controller);
      throw new Error(
        `${label}: expected Content-Range bytes ${RANGE_START}-${RANGE_END}/<total> with total > ${RANGE_END}, got ${JSON.stringify(contentRange)}`,
      );
    }
    const contentLength = response.headers.get('content-length');
    if (contentLength !== null && contentLength.trim() !== String(RANGE_LENGTH)) {
      await discardResponse(response, controller);
      throw new Error(
        `${label}: expected Content-Length ${RANGE_LENGTH}, got ${JSON.stringify(contentLength)}`,
      );
    }
    if (!response.body) {
      throw new Error(`${label}: range response has no body (expected ${RANGE_LENGTH} bytes)`);
    }
    const reader = response.body.getReader();
    let received = 0;
    try {
      while (received <= RANGE_LENGTH) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > RANGE_LENGTH) {
          await reader.cancel();
          controller.abort();
          throw new Error(`${label}: range response body exceeded ${RANGE_LENGTH} bytes`);
        }
      }
    } catch (error) {
      if (timedOut) {
        throw new Error(`${label}: range response body timed out after ${timeoutMs}ms`);
      }
      if (error instanceof Error && error.message.startsWith(label)) throw error;
      try {
        await reader.cancel();
      } catch {
        // The stream may already be closed.
      }
      controller.abort();
      throw new Error(
        `${label}: failed reading range response body: ${error?.message ?? error}`,
      );
    }
    if (timedOut) {
      throw new Error(`${label}: range response body timed out after ${timeoutMs}ms`);
    }
    if (received !== RANGE_LENGTH) {
      throw new Error(
        `${label}: truncated range response body: expected ${RANGE_LENGTH} bytes, got ${received}`,
      );
    }
    return { url, albumId, track, contentRange, contentType, totalBytes: total, bytes: received };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOk(url, { json = false } = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) fail(`${url}: HTTP ${response.status}`);
  return json ? response.json() : response.text();
}

function pickAudioTrack(albumId, manifest, manifestUrl) {
  const tracks = Array.isArray(manifest.tracks) ? manifest.tracks : [];
  const track = tracks.find(
    (entry) =>
      entry &&
      typeof entry.src === 'string' &&
      entry.src.trim() !== '' &&
      !entry.src.startsWith('/') &&
      !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(entry.src) &&
      entry.src.endsWith('.m4a'),
  );
  if (!track) {
    fail(`album ${albumId} manifest ${manifestUrl}: no valid .m4a track for audio range verification`);
  }
  return track;
}

export async function runProductionSmoke() {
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

    const albums = [];
    for (const id of catalog.albums) {
      const manifestUrl = new URL(`albums/${id}/album.json`, base);
      const manifest = await fetchOk(manifestUrl, { json: true });
      if (manifest.id !== id) fail(`album manifest ${id} has id ${manifest.id}`);
      const track = pickAudioTrack(id, manifest, manifestUrl);
      albums.push({ id, manifestUrl, track });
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

    const audioRanges = [];
    for (const { id, manifestUrl, track } of albums) {
      const audioUrl = new URL(track.src, manifestUrl);
      audioRanges.push(
        await probeAudioRange(audioUrl.href, {
          albumId: id,
          track: track.src,
          timeoutMs: TIMEOUT_MS,
        }),
      );
    }

    if (failedRequests.length > 0) fail(`failed requests:\n${failedRequests.join('\n')}`);
    if (badResponses.length > 0) fail(`HTTP error responses:\n${badResponses.join('\n')}`);
    if (pageErrors.length > 0) fail(`fatal page errors:\n${pageErrors.join('\n')}`);
    if (consoleErrors.length > 0) fail(`console errors:\n${consoleErrors.join('\n')}`);

    console.log(
      `Production smoke passed: ${base.href} (${catalog.albums.length} album(s), ` +
        `${linkCount} catalog link(s), ${audioRanges.length} audio range(s) 206, ` +
        `loading resolved, critical assets 200, no fatal errors)`,
    );
  } catch (error) {
    console.error(`Production smoke failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) await runProductionSmoke();
