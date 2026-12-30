import { createPlayer } from './player.js?v=076a7ef2e009';

const audio = document.querySelector('#audio');
const albumView = document.querySelector('[data-album-view]');
const catalogView = document.querySelector('[data-catalog-view]');
const catalogList = document.querySelector('[data-catalog-list]');
const backLink = document.querySelector('[data-back-link]');
const albumHeading = document.querySelector('.album-title');
const skipLink = document.querySelector('.skip-link');
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
const artistEl = document.querySelector('[data-artist]');
const albumTitleEl = document.querySelector('[data-album-title]');
const albumMetaEl = document.querySelector('[data-album-meta]');
const coverFigure = document.querySelector('[data-cover-figure]');
const coverStage = document.querySelector('[data-cover-stage]');
const coverImg = document.querySelector('[data-cover]');
const coverBackImg = document.querySelector('[data-cover-back]');
const coverFallback = document.querySelector('[data-cover-fallback]');
const artworkToggle = document.querySelector('[data-artwork-toggle]');
const artworkToggleText = document.querySelector('[data-artwork-toggle-text]');
const catalogCount = document.querySelector('[data-catalog-count]');
const tracklist = document.querySelector('#tracklist');
const creditsDetails = document.querySelector('[data-credits]');
const creditsList = document.querySelector('#credits-list');
const descriptionMeta = document.querySelector('meta[name="description"]');
const playButton = document.querySelector('[data-play-toggle]');
const prevButton = document.querySelector('[data-prev]');
const nextButton = document.querySelector('[data-next]');
const seekInput = document.querySelector('[data-seek]');
const elapsedEl = document.querySelector('[data-elapsed]');
const totalEl = document.querySelector('[data-total]');
const nowTitleEl = document.querySelector('[data-now-title]');
const stateTextEl = document.querySelector('[data-state-text]');
const transportArt = document.querySelector('[data-transport-art]');
const transport = document.querySelector('[data-player]');
const notice = document.querySelector('[data-notice]');
const noticePageSlot = document.querySelector('[data-notice-slot="page"]');
const noticeTransportSlot = document.querySelector('[data-notice-slot="transport"]');
const statusText = document.querySelector('[data-status-text]');
const retryButton = document.querySelector('[data-retry]');
const restartButton = document.querySelector('[data-restart]');
const liveRegion = document.querySelector('[data-live]');
const volumeBox = document.querySelector('[data-volume-box]');
const volumeInput = document.querySelector('[data-volume]');
const muteButton = document.querySelector('[data-mute]');

const BOOTSTRAP_ERROR_MESSAGE =
  'Nie udało się wczytać albumów. Odśwież stronę i spróbuj ponownie.';
const REQUEST_TIMEOUT_MS = 15000;
const bootstrapFailed = () => Boolean(globalThis.OusGroupBootstrap?.failed);

const requiredElements = {
  audio,
  albumView,
  catalogView,
  catalogList,
  catalogCount,
  backLink,
  albumHeading,
  skipLink,
  themeColorMeta,
  artistEl,
  albumTitleEl,
  albumMetaEl,
  coverFigure,
  coverStage,
  coverImg,
  coverBackImg,
  coverFallback,
  artworkToggle,
  artworkToggleText,
  tracklist,
  creditsDetails,
  creditsList,
  descriptionMeta,
  playButton,
  prevButton,
  nextButton,
  seekInput,
  elapsedEl,
  totalEl,
  nowTitleEl,
  stateTextEl,
  transportArt,
  transport,
  notice,
  noticePageSlot,
  noticeTransportSlot,
  statusText,
  retryButton,
  restartButton,
  liveRegion,
  volumeBox,
  volumeInput,
  muteButton,
};
const missingElements = Object.entries(requiredElements)
  .filter(([, element]) => !element)
  .map(([name]) => name);

function reloadFreshPage() {
  const url = new URL(window.location.href);
  url.searchParams.set('_ousgroup_refresh', String(Date.now()));
  window.location.replace(url.href);
}

function recoverStaleShell(error) {
  console.error('OusGroup stale application shell:', error);
  const url = new URL(window.location.href);
  if (!url.searchParams.has('_ousgroup_refresh')) {
    reloadFreshPage();
    return;
  }
  const host =
    document.querySelector('[data-notice-slot="page"]') ??
    document.querySelector('.page') ??
    document.body;
  if (!host) return;
  let legacyNotice = document.querySelector('[data-notice]');
  if (!legacyNotice) {
    legacyNotice = document.createElement('div');
    legacyNotice.className = 'app-notice';
    legacyNotice.dataset.notice = '';
    host.prepend(legacyNotice);
  } else if (legacyNotice.closest('[data-catalog-view], [data-album-view], [data-player]')) {
    host.prepend(legacyNotice);
  }
  let legacyStatus = legacyNotice.querySelector('[data-status-text]');
  if (!legacyStatus) {
    legacyStatus = document.createElement('p');
    legacyStatus.className = 'notice-text';
    legacyStatus.dataset.statusText = '';
    legacyNotice.prepend(legacyStatus);
  }
  let legacyRetry = legacyNotice.querySelector('[data-retry]');
  if (!legacyRetry) {
    legacyRetry = document.createElement('button');
    legacyRetry.type = 'button';
    legacyRetry.className = 'notice-button';
    legacyRetry.dataset.retry = '';
    legacyRetry.setAttribute('aria-label', 'Spróbuj ponownie');
    legacyRetry.textContent = 'Spróbuj ponownie';
    legacyNotice.append(legacyRetry);
  }
  let legacyLive = document.querySelector('[data-live]');
  if (!legacyLive) {
    legacyLive = document.createElement('p');
    legacyLive.className = 'sr-only';
    legacyLive.dataset.live = '';
    legacyLive.setAttribute('role', 'status');
    legacyLive.setAttribute('aria-live', 'polite');
    legacyLive.setAttribute('aria-atomic', 'true');
    host.append(legacyLive);
  } else if (legacyLive.closest('[data-catalog-view], [data-album-view], [data-player]')) {
    host.append(legacyLive);
  }
  for (const selector of ['[data-catalog-view]', '[data-album-view]', '[data-player]']) {
    const view = document.querySelector(selector);
    if (view) view.hidden = true;
  }
  legacyNotice.hidden = false;
  legacyNotice.dataset.kind = 'error';
  legacyNotice.style.color = 'var(--error)';
  legacyStatus.textContent = BOOTSTRAP_ERROR_MESSAGE;
  legacyLive.textContent = `${BOOTSTRAP_ERROR_MESSAGE} Spróbuj ponownie.`;
  legacyRetry.hidden = false;
  legacyRetry.disabled = false;
  legacyRetry.addEventListener('click', reloadFreshPage);
}

if (missingElements.length > 0) {
  const error = new Error(`Missing required DOM elements: ${missingElements.join(', ')}`);
  if (globalThis.OusGroupBootstrap) globalThis.OusGroupBootstrap.fail(error);
  else recoverStaleShell(error);
}

const pad2 = (value) => String(value).padStart(2, '0');
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;
const isSafeRelativePath = (value) => {
  if (!isNonEmptyString(value) || value.includes('\\') || value.startsWith('/')) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return false;
  return value.split('/').every((segment) => segment && segment !== '.' && segment !== '..');
};
const isCredits = (value) =>
  value === undefined ||
  (Array.isArray(value) &&
    value.every(
      (credit) =>
        credit &&
        typeof credit === 'object' &&
        isNonEmptyString(credit.role) &&
        isNonEmptyString(credit.name),
    ));

const formatTime = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = String(total % 60).padStart(2, '0');
  return `${minutes}:${rest}`;
};

const trackLabel = (track) => (track.bonus ? `${track.title} (Bonus Track)` : track.title);

const tracksLabel = (count) => {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (count === 1) return '1 utwór';
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return `${count} utwory`;
  return `${count} utworów`;
};

const albumsLabel = (count) => {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (count === 1) return '1 album';
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return `${count} albumy`;
  return `${count} albumów`;
};

const HOVER_PREVIEW_QUERY = '(hover: hover) and (pointer: fine)';
const supportsHoverPreview = () =>
  typeof window.matchMedia === 'function' && window.matchMedia(HOVER_PREVIEW_QUERY).matches;
const SVG_NS = 'http://www.w3.org/2000/svg';
const createOpenIcon = () => {
  const icon = document.createElementNS(SVG_NS, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('width', '16');
  icon.setAttribute('height', '16');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M5 12h14M13 6l6 6-6 6');
  icon.append(path);
  return icon;
};

const CATALOG_DESCRIPTION = 'OusGroup — odtwarzacz albumów w przeglądarce.';
const DEFAULT_THEME_COLOR = '#072125';
// Album-specific palettes are CSS blocks keyed by the stable album id; every
// other release (including future imports) falls back to the default :root.
const albumThemeColors = {
  nwp: '#1e1a12',
};

const statusLabels = {
  idle: 'Wybrany',
  loading: 'Ładowanie…',
  buffering: 'Buforowanie…',
  playing: 'Teraz gra',
  paused: 'Pauza',
  blocked: 'Zablokowany',
  error: 'Błąd',
  ended: 'Koniec albumu',
};

const stateText = {
  idle: (number, total) => `Wybrany · ${pad2(number)}/${total}`,
  loading: () => 'Ładowanie…',
  buffering: () => 'Buforowanie…',
  playing: (number, total) => `Teraz gra · ${pad2(number)}/${total}`,
  paused: (number, total) => `Pauza · ${pad2(number)}/${total}`,
  blocked: () => 'Odtwarzanie zablokowane',
  error: () => 'Błąd odtwarzania',
  ended: () => 'Koniec albumu',
};

class CatalogLoadError extends Error {
  constructor(scope, albumId = null, cause) {
    super(scope === 'album' ? `album ${albumId}` : 'catalog');
    this.scope = scope;
    this.albumId = albumId;
    this.cause = cause;
  }
}

function validateCatalogData(data) {
  if (!data || typeof data !== 'object' || data.version !== 1) {
    throw new CatalogLoadError('catalog');
  }
  if (!Array.isArray(data.albums) || data.albums.length === 0) {
    throw new CatalogLoadError('catalog');
  }
  const ids = new Set();
  for (const id of data.albums) {
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ||
      id.length > 64 ||
      ids.has(id)
    ) {
      throw new CatalogLoadError('catalog');
    }
    ids.add(id);
  }
}

function validateAlbumData(id, data) {
  const fail = () => {
    throw new CatalogLoadError('album', id);
  };
  if (!data || typeof data !== 'object' || data.version !== 1 || data.id !== id) fail();
  if (!isNonEmptyString(data.title) || !isNonEmptyString(data.artist)) fail();
  if (
    data.releaseDate !== undefined &&
    (typeof data.releaseDate !== 'string' || !/^\d{4}(?:-\d{2}-\d{2})?$/.test(data.releaseDate))
  ) {
    fail();
  }
  if (!isCredits(data.credits)) fail();
  const artwork = data.artwork;
  if (!artwork || typeof artwork !== 'object' || !artwork.cover || typeof artwork.cover !== 'object') {
    fail();
  }
  const cover = artwork.cover;
  if (
    !isSafeRelativePath(cover.src) ||
    !cover.src.startsWith('artwork/') ||
    !cover.src.endsWith('.webp') ||
    !isPositiveInteger(cover.width) ||
    !isPositiveInteger(cover.height) ||
    !isNonEmptyString(cover.alt) ||
    (cover.credits !== undefined && !isNonEmptyString(cover.credits))
  ) {
    fail();
  }
  if (cover.variants !== undefined) {
    if (!Array.isArray(cover.variants)) fail();
    const seen = new Set();
    for (const variant of cover.variants) {
      if (
        !variant ||
        typeof variant !== 'object' ||
        !isSafeRelativePath(variant.src) ||
        !variant.src.startsWith('artwork/') ||
        !variant.src.endsWith('.webp') ||
        !isPositiveInteger(variant.width) ||
        !isPositiveInteger(variant.height) ||
        seen.has(variant.src)
      ) {
        fail();
      }
      seen.add(variant.src);
    }
  }
  if (artwork.back !== undefined) {
    const back = artwork.back;
    if (
      !back ||
      typeof back !== 'object' ||
      !isSafeRelativePath(back.src) ||
      !back.src.startsWith('artwork/') ||
      !back.src.endsWith('.webp') ||
      !isPositiveInteger(back.width) ||
      !isPositiveInteger(back.height) ||
      (back.alt !== undefined && !isNonEmptyString(back.alt)) ||
      (back.credits !== undefined && !isNonEmptyString(back.credits))
    ) {
      fail();
    }
  }
  if (!Array.isArray(data.tracks) || data.tracks.length === 0) fail();
  data.tracks.forEach((track, index) => {
    if (!track || typeof track !== 'object' || track.number !== index + 1) fail();
    if (!isNonEmptyString(track.title)) fail();
    if (track.src !== `audio/${pad2(track.number)}.m4a`) fail();
    if (typeof track.duration !== 'number' || !Number.isFinite(track.duration) || track.duration <= 0) {
      fail();
    }
    if (track.bonus !== undefined && typeof track.bonus !== 'boolean') fail();
    if (!isCredits(track.credits)) fail();
  });
}

function prepareAlbum(id, manifest, manifestUrl) {
  const resolveUrl = (relative) => new URL(relative, manifestUrl).href;
  const cover = manifest.artwork.cover;
  const variants = (cover.variants ?? [])
    .map((variant) => ({
      ...variant,
      url: resolveUrl(variant.src),
    }))
    .sort((a, b) => a.width - b.width);
  const mainArtwork = { ...cover, url: resolveUrl(cover.src) };
  const backArtwork = manifest.artwork.back
    ? { ...manifest.artwork.back, url: resolveUrl(manifest.artwork.back.src) }
    : null;
  const candidates = [...variants, mainArtwork].sort((a, b) => a.width - b.width);
  const small = candidates[0];
  const large = [...candidates].reverse().find((entry) => entry.width <= 640) ?? candidates.at(-1);
  const mediaArtwork = [small, large]
    .filter((entry, index, list) => list.findIndex((item) => item.url === entry.url) === index)
    .map((entry) => ({
      src: entry.url,
      sizes: `${entry.width}x${entry.height}`,
      type: 'image/webp',
    }));
  const transportArtUrl =
    candidates.find((entry) => entry.width <= 128)?.url ??
    candidates[0]?.url ??
    mainArtwork.url;
  return {
    id,
    title: manifest.title,
    artist: manifest.artist,
    releaseDate: manifest.releaseDate,
    description: manifest.description,
    copyright: manifest.copyright,
    publication: manifest.publication,
    credits: manifest.credits,
    artwork: {
      cover: { ...mainArtwork, variants },
      ...(backArtwork ? { back: backArtwork } : {}),
    },
    mediaArtwork,
    transportArtUrl,
    tracks: manifest.tracks.map((track) => ({
      ...track,
      src: resolveUrl(track.src),
    })),
  };
}

async function fetchJson(url, { signal, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  if (timeoutMs <= 0) throw new Error('timeout');
  const controller = new AbortController();
  let timedOut = false;
  const abortFromCaller = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abortFromCaller, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    let response;
    try {
      response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    } catch (error) {
      if (timedOut) throw new Error('timeout');
      if (signal?.aborted) throw error;
      throw new Error('network');
    }
    if (!response.ok) {
      const cancel = response.body?.cancel?.();
      if (cancel) cancel.catch(() => {});
      throw new Error(`HTTP ${response.status}`);
    }
    try {
      return await response.json();
    } catch (error) {
      if (timedOut) throw new Error('timeout');
      if (signal?.aborted) throw error;
      throw new Error('invalid JSON');
    }
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', abortFromCaller);
  }
}

async function loadAlbums(signal) {
  const deadline = Date.now() + REQUEST_TIMEOUT_MS;
  const fetchWithinDeadline = (url) =>
    fetchJson(url, { signal, timeoutMs: deadline - Date.now() });
  let catalog;
  try {
    catalog = await fetchWithinDeadline(new URL('catalog.json', document.baseURI));
    validateCatalogData(catalog);
  } catch (error) {
    if (error instanceof CatalogLoadError) throw error;
    throw new CatalogLoadError('catalog', null, error);
  }
  return Promise.all(
    catalog.albums.map(async (id) => {
      const manifestUrl = new URL(`albums/${id}/album.json`, document.baseURI);
      try {
        const manifest = await fetchWithinDeadline(manifestUrl);
        validateAlbumData(id, manifest);
        return prepareAlbum(id, manifest, manifestUrl);
      } catch (error) {
        if (error instanceof CatalogLoadError) throw error;
        throw new CatalogLoadError('album', id, error);
      }
    }),
  );
}

let albums = [];
let currentAlbum = null;
let player = null;
let view = 'loading';
let trackRows = [];
let preview = null;
let pointerGesture = null;
let albumGeneration = 0;
let lastLiveKey = '';
let lastMediaKey = '';
let lastMediaState = '';
let mediaSessionReady = false;
let pendingAlbumAnnouncement = null;
let loadToken = 0;
let activeLoadController = null;
let applicationStopped = false;
let lastTransportHeight = 0;
let lastTransportClearance = 0;
let transportHeightFrame = 0;
let catalogScrollY = null;
let lastAlbumId = null;

const observeTransportHeight = () => {
  const height = Math.ceil(transport.getBoundingClientRect().height);
  if (height <= 0) return;
  if (height !== lastTransportHeight) {
    lastTransportHeight = height;
    document.documentElement.style.setProperty('--transport-height', `${height}px`);
  }
  if (height > lastTransportClearance) {
    // Keep the largest needed bottom clearance so dismissing a notice cannot
    // shrink the scroll range and clamp the current scroll position.
    lastTransportClearance = height;
    document.documentElement.style.setProperty('--transport-clearance', `${height}px`);
  }
};
const resetTransportClearance = () => {
  lastTransportClearance = 0;
  document.documentElement.style.removeProperty('--transport-clearance');
};
const scheduleTransportHeight = () => {
  if (transportHeightFrame) return;
  transportHeightFrame = requestAnimationFrame(() => {
    transportHeightFrame = 0;
    observeTransportHeight();
  });
};
if (missingElements.length === 0) {
  window.addEventListener('resize', scheduleTransportHeight);
  if ('ResizeObserver' in window) {
    new ResizeObserver(scheduleTransportHeight).observe(transport);
  }
}

function setTransportDisabled(disabled) {
  playButton.disabled = disabled;
  prevButton.disabled = disabled;
  nextButton.disabled = disabled;
  if (disabled) {
    playButton.dataset.icon = 'play';
    playButton.setAttribute('aria-label', 'Odtwórz');
    transportArt.hidden = true;
    seekInput.disabled = true;
    seekInput.value = '0';
    seekInput.max = '1';
    seekInput.style.setProperty('--fill', '0%');
    seekInput.removeAttribute('aria-valuetext');
    elapsedEl.textContent = '0:00';
    totalEl.textContent = '0:00';
    nowTitleEl.textContent = '';
    stateTextEl.textContent = '';
    preview = null;
    pointerGesture = null;
  }
}

function setView(nextView) {
  view = nextView;
  document.documentElement.dataset.view = nextView;
}

function placeNotice(slot) {
  const target = slot === 'transport' ? noticeTransportSlot : noticePageSlot;
  if (notice.parentElement !== target) target.append(notice);
}

function setNotice(message, { kind = 'info', retry = false, restart = false } = {}) {
  notice.hidden = !message;
  notice.dataset.kind = kind;
  statusText.textContent = message ?? '';
  retryButton.hidden = !retry;
  restartButton.hidden = !restart;
}

function resetTheme() {
  document.documentElement.removeAttribute('data-album-theme');
  themeColorMeta.setAttribute('content', DEFAULT_THEME_COLOR);
}

function applyAlbumTheme(album) {
  const color = albumThemeColors[album.id];
  if (color) document.documentElement.dataset.albumTheme = album.id;
  else document.documentElement.removeAttribute('data-album-theme');
  themeColorMeta.setAttribute('content', color ?? DEFAULT_THEME_COLOR);
}

function clearMediaSession() {
  const hasSession = 'mediaSession' in navigator;
  if (hasSession) {
    try {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
    } catch {
      // Media Session is optional.
    }
  }
  lastMediaKey = '';
  lastMediaState = '';
}

function showLoading() {
  setView('loading');
  placeNotice('page');
  albumView.hidden = true;
  catalogView.hidden = true;
  transport.hidden = true;
  skipLink.hidden = true;
  transport.dataset.status = 'loading';
  setNotice('Ładowanie albumów…');
  setTransportDisabled(true);
  resetTheme();
  liveRegion.textContent = 'Ładowanie albumów.';
  document.title = 'OusGroup';
  descriptionMeta.setAttribute('content', CATALOG_DESCRIPTION);
  scheduleTransportHeight();
}

function loadErrorMessage(error) {
  if (error instanceof CatalogLoadError && error.scope === 'album') {
    return 'Nie udało się wczytać albumu.';
  }
  return 'Nie udało się wczytać albumów.';
}

function showLoadError(error) {
  console.warn('OusGroup load failed:', error, error.cause ?? '');
  setView('error');
  placeNotice('page');
  albumView.hidden = true;
  catalogView.hidden = true;
  transport.hidden = true;
  skipLink.hidden = true;
  transport.dataset.status = 'error';
  const message = loadErrorMessage(error);
  setNotice(message, { kind: 'error', retry: true });
  setTransportDisabled(true);
  resetTheme();
  liveRegion.textContent = `${message} Spróbuj ponownie.`;
  document.title = 'OusGroup';
  descriptionMeta.setAttribute('content', CATALOG_DESCRIPTION);
  scheduleTransportHeight();
}

function stopApplicationForBootstrapFailure() {
  if (applicationStopped || !bootstrapFailed()) return;
  applicationStopped = true;
  setView('failed');
  preview = null;
  pointerGesture = null;
  albumGeneration += 1;
  coverRequestToken += 1;
  artworkRequestToken += 1;
  transportArtRequestToken += 1;
  resetArtwork(null);
  if (player) {
    player.destroy();
    player = null;
  }
  currentAlbum = null;
  try {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  } catch {
    // Audio teardown is best-effort; the fallback notice stays authoritative.
  }
  clearMediaSession();
  lastLiveKey = '';
  pendingAlbumAnnouncement = null;
  setTransportDisabled(true);
  restartButton.hidden = true;
  skipLink.hidden = true;
  resetTheme();
  document.title = 'OusGroup';
  descriptionMeta.setAttribute('content', CATALOG_DESCRIPTION);
}

function buildTrackRow(index, track) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'track-row';
  button.dataset.trackIndex = String(index);

  const number = document.createElement('span');
  number.className = 'track-num';
  number.textContent = pad2(track.number);

  const label = document.createElement('span');
  label.className = 'track-label';
  const title = document.createElement('span');
  title.className = 'track-title';
  title.textContent = track.title;
  if (track.bonus) {
    title.append(document.createTextNode(' '));
    const bonus = document.createElement('span');
    bonus.className = 'track-bonus';
    bonus.textContent = '(Bonus Track)';
    title.append(bonus);
  }
  const trackState = document.createElement('span');
  trackState.className = 'track-state';
  label.append(title, trackState);

  const time = document.createElement('span');
  time.className = 'track-time';
  time.textContent = formatTime(track.duration);

  button.append(number, label, time);
  button.addEventListener('click', () => {
    if (player) player.activateTrack(index);
  });
  item.append(button);
  return { button, trackState };
}

function rebuildTrackRows() {
  trackRows = currentAlbum.tracks.map((track, index) => buildTrackRow(index, track));
  tracklist.replaceChildren(...trackRows.map(({ button }) => button.parentElement));
}

function rebuildCredits() {
  const items = [];
  for (const credit of currentAlbum.credits ?? []) {
    items.push(`${credit.role}: ${credit.name}`);
  }
  if (currentAlbum.artwork.cover.credits) {
    items.push(`Okładka — ${currentAlbum.artwork.cover.credits}`);
  }
  if (currentAlbum.artwork.back?.credits) {
    items.push(`Tylna okładka — ${currentAlbum.artwork.back.credits}`);
  }
  for (const track of currentAlbum.tracks) {
    if (!track.credits?.length) continue;
    const text = track.credits.map((credit) => `${credit.role}: ${credit.name}`).join(', ');
    items.push(`${pad2(track.number)} · ${trackLabel(track)} — ${text}`);
  }
  creditsDetails.open = false;
  creditsDetails.hidden = items.length === 0;
  creditsList.replaceChildren(
    ...items.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }),
  );
}

let coverRequestToken = 0;
let transportArtRequestToken = 0;
let artworkRequestToken = 0;
let backState = 'idle';
let wantBack = false;

const ARTWORK_FRONT_LABEL = 'Obróć na tylną okładkę';
const ARTWORK_BACK_LABEL = 'Obróć na przednią okładkę';
const ARTWORK_LOADING_LABEL = 'Wczytuję tylną okładkę';
const ARTWORK_RETRY_LABEL = 'Nie udało się wczytać tylnej okładki. Ponów';
const ARTWORK_PENDING_MESSAGE = 'Wczytywanie tylnej okładki…';
const ARTWORK_CANCELLED_MESSAGE = 'Anulowano wczytywanie tylnej okładki.';
const ARTWORK_FAILED_MESSAGE = 'Nie udało się wczytać tylnej okładki. Spróbuj ponownie.';

function setArtworkSide(side) {
  const showBack = side === 'back';
  coverStage.dataset.artworkSide = showBack ? 'back' : 'front';
  if (showBack) {
    coverImg.setAttribute('aria-hidden', 'true');
    coverBackImg.removeAttribute('aria-hidden');
    coverFallback.setAttribute('aria-hidden', 'true');
  } else {
    coverImg.removeAttribute('aria-hidden');
    coverBackImg.setAttribute('aria-hidden', 'true');
    coverFallback.removeAttribute('aria-hidden');
  }
}

function setArtworkControl(state) {
  artworkToggle.dataset.state = state;
  if (state === 'loading') {
    artworkToggle.setAttribute('aria-busy', 'true');
    artworkToggleText.textContent = 'Wczytuję';
    artworkToggle.setAttribute('aria-label', ARTWORK_LOADING_LABEL);
  } else if (state === 'retry') {
    artworkToggle.removeAttribute('aria-busy');
    artworkToggleText.textContent = 'Ponów';
    artworkToggle.setAttribute('aria-label', ARTWORK_RETRY_LABEL);
  } else {
    artworkToggle.removeAttribute('aria-busy');
    artworkToggleText.textContent = 'Obróć';
    artworkToggle.setAttribute(
      'aria-label',
      state === 'back' ? ARTWORK_BACK_LABEL : ARTWORK_FRONT_LABEL,
    );
  }
}

function resetArtwork(album = null) {
  artworkRequestToken += 1;
  backState = 'idle';
  wantBack = false;
  coverBackImg.onload = null;
  coverBackImg.onerror = null;
  coverBackImg.removeAttribute('src');
  coverBackImg.alt = '';
  coverBackImg.removeAttribute('width');
  coverBackImg.removeAttribute('height');
  setArtworkSide('front');
  setArtworkControl('front');
  const back = album?.artwork.back;
  artworkToggle.hidden = !back;
  artworkToggle.disabled = false;
  if (back) {
    coverBackImg.width = back.width;
    coverBackImg.height = back.height;
    coverBackImg.alt = back.alt ?? '';
  }
}

function requestAlbumBackArtwork(back) {
  if (backState === 'loading' || backState === 'loaded') return;
  backState = 'loading';
  const token = artworkRequestToken;
  setArtworkControl('loading');
  liveRegion.textContent = ARTWORK_PENDING_MESSAGE;
  coverBackImg.onload = () => {
    if (token !== artworkRequestToken) return;
    backState = 'loaded';
    if (wantBack) {
      setArtworkSide('back');
      setArtworkControl('back');
      liveRegion.textContent = 'Wyświetlono tylną okładkę.';
    } else {
      setArtworkSide('front');
      setArtworkControl('front');
    }
  };
  coverBackImg.onerror = () => {
    if (token !== artworkRequestToken) return;
    backState = 'error';
    if (!wantBack) {
      setArtworkSide('front');
      setArtworkControl('front');
      return;
    }
    wantBack = false;
    setArtworkSide('front');
    setArtworkControl('retry');
    liveRegion.textContent = ARTWORK_FAILED_MESSAGE;
  };
  coverBackImg.removeAttribute('src');
  coverBackImg.src = back.url;
}

function toggleAlbumArtwork() {
  if (view !== 'album' || !currentAlbum || !currentAlbum.artwork.back) return;
  if (coverStage.dataset.artworkSide === 'back') {
    wantBack = false;
    setArtworkSide('front');
    setArtworkControl('front');
    liveRegion.textContent = 'Wyświetlono przednią okładkę.';
    return;
  }
  if (backState === 'loading') {
    wantBack = !wantBack;
    if (wantBack) {
      setArtworkControl('loading');
      liveRegion.textContent = ARTWORK_PENDING_MESSAGE;
    } else {
      setArtworkControl('front');
      liveRegion.textContent = ARTWORK_CANCELLED_MESSAGE;
    }
    return;
  }
  if (backState === 'loaded') {
    wantBack = true;
    setArtworkSide('back');
    setArtworkControl('back');
    liveRegion.textContent = 'Wyświetlono tylną okładkę.';
    return;
  }
  wantBack = true;
  requestAlbumBackArtwork(currentAlbum.artwork.back);
}

function updateAlbumDom() {
  const album = currentAlbum;
  document.title = `${album.artist} – ${album.title} · OusGroup`;
  descriptionMeta.setAttribute(
    'content',
    `${album.artist} – ${album.title}. Posłuchaj albumu w przeglądarce.`,
  );
  artistEl.textContent = album.artist;
  albumTitleEl.textContent = album.title;
  const totalDuration = album.tracks.reduce((sum, track) => sum + track.duration, 0);
  const year = album.releaseDate ? album.releaseDate.slice(0, 4) : null;
  albumMetaEl.textContent = [
    'OusGroup',
    year,
    tracksLabel(album.tracks.length),
    `${Math.round(totalDuration / 60)} min`,
  ]
    .filter(Boolean)
    .join(' · ');

  const cover = album.artwork.cover;
  coverFigure.style.setProperty('--cover-ratio', `${cover.width} / ${cover.height}`);
  coverImg.hidden = true;
  coverImg.width = cover.width;
  coverImg.height = cover.height;
  coverImg.alt = cover.alt;
  coverImg.removeAttribute('src');
  coverImg.removeAttribute('srcset');
  coverImg.removeAttribute('sizes');
  coverFallback.hidden = false;
  coverFallback.textContent = '';
  const token = ++coverRequestToken;
  coverImg.onload = () => {
    if (token !== coverRequestToken) return;
    coverImg.hidden = false;
    coverFallback.hidden = true;
    coverFallback.textContent = '';
  };
  coverImg.onerror = () => {
    if (token !== coverRequestToken) return;
    coverImg.hidden = true;
    coverFallback.hidden = false;
    coverFallback.textContent = cover.alt;
  };
  const srcsetEntries = [...cover.variants, { ...cover, width: cover.width, height: cover.height }]
    .sort((a, b) => a.width - b.width)
    .map((entry) => `${entry.url} ${entry.width}w`);
  if (srcsetEntries.length > 1) {
    coverImg.srcset = srcsetEntries.join(', ');
    coverImg.sizes =
      '(min-width: 860px) max(120px, min(34vw, calc(100svh - 362px), 544px)), ' +
      'min(calc(100vw - 2rem), max(120px, min(78vw, 34svh, calc(100svh - 326px), 320px)))';
  }
  coverImg.src = cover.url;
  resetArtwork(album);

  transportArt.hidden = true;
  transportArt.removeAttribute('src');
  const artToken = ++transportArtRequestToken;
  transportArt.onload = () => {
    if (artToken !== transportArtRequestToken) return;
    transportArt.hidden = false;
  };
  transportArt.onerror = () => {
    if (artToken !== transportArtRequestToken) return;
    transportArt.hidden = true;
  };
  transportArt.src = album.transportArtUrl;

  rebuildTrackRows();
  rebuildCredits();
  applyAlbumTheme(album);
}

function updateMediaSession(state, track) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  const mediaSession = navigator.mediaSession;
  if (!mediaSessionReady) {
    mediaSessionReady = true;
    const active = () => view === 'album' && currentAlbum && player;
    const handlers = {
      play: () => {
        if (active()) player.play();
      },
      pause: () => {
        if (active()) player.pause();
      },
      previoustrack: () => {
        if (active()) player.previous();
      },
      nexttrack: () => {
        if (active() && player.getState().canNext) player.next();
      },
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {
        // Action not supported by this browser.
      }
    }
  }
  const mediaKey = `${currentAlbum.id}:${state.selectedIndex}`;
  if (lastMediaKey !== mediaKey) {
    lastMediaKey = mediaKey;
    try {
      mediaSession.metadata = new MediaMetadata({
        title: trackLabel(track),
        artist: currentAlbum.artist,
        album: currentAlbum.title,
        artwork: currentAlbum.mediaArtwork,
      });
    } catch {
      // Metadata is optional.
    }
  }
  if (lastMediaState !== state.status) {
    lastMediaState = state.status;
    let playbackState = 'none';
    if (state.status === 'playing') playbackState = 'playing';
    else if (state.status === 'paused' || state.status === 'blocked') playbackState = 'paused';
    try {
      mediaSession.playbackState = playbackState;
    } catch {
      // Playback state is optional.
    }
  }
}

function announce(state, label) {
  const key = `${currentAlbum.id}:${state.selectedIndex}:${state.status}:${state.status === 'error' ? state.error : ''}`;
  if (key === lastLiveKey) return;
  lastLiveKey = key;
  let message = '';
  switch (state.status) {
    case 'idle':
      message = `Wybrany utwór: ${label}.`;
      break;
    case 'loading':
      message = `Ładowanie utworu: ${label}.`;
      break;
    case 'buffering':
      message = `Buforowanie utworu: ${label}.`;
      break;
    case 'playing':
      message = `Odtwarzanie: ${label}.`;
      break;
    case 'paused':
      message = `Pauza: ${label}.`;
      break;
    case 'blocked':
      message = `Odtwarzanie zablokowane. ${state.error ?? ''}`.trim();
      break;
    case 'error':
      message = `Błąd: ${state.error ?? 'Nie udało się odtworzyć utworu.'}`;
      break;
    case 'ended':
      message = 'Koniec albumu. Odtwórz album ponownie od utworu 01.';
      break;
    default:
      break;
  }
  if (message && pendingAlbumAnnouncement) {
    const album = pendingAlbumAnnouncement;
    pendingAlbumAnnouncement = null;
    message = `Wybrano album: ${album.artist} – ${album.title}. ${message}`;
  }
  if (message) liveRegion.textContent = message;
}

// Minimal scroll adjustment only when an in-view selected row is covered by a
// notice that grew the fixed transport; never jump to the notice or page top.
function keepCurrentRowClear(previousTransportTop) {
  if (notice.hidden || notice.parentElement !== noticeTransportSlot || !currentAlbum || !player) return;
  const row = trackRows[player.getState().selectedIndex]?.button;
  if (!row) return;
  const rect = row.getBoundingClientRect();
  if (rect.top < 0 || rect.top >= previousTransportTop) return;
  observeTransportHeight();
  const delta = rect.bottom - (transport.getBoundingClientRect().top - 8);
  if (delta <= 0) return;
  window.scrollBy(0, Math.min(delta, rect.top));
}

function render(state) {
  if (view !== 'album' || !currentAlbum || !player) return;
  const trackCount = currentAlbum.tracks.length;
  const track = currentAlbum.tracks[state.selectedIndex];
  const label = trackLabel(track);
  const active = state.status === 'playing' || state.status === 'loading' || state.status === 'buffering';
  const focusWasInNotice = notice.contains(document.activeElement);
  const nextWasFocused = document.activeElement === nextButton;
  const previousTransportTop = transport.getBoundingClientRect().top;
  const source = seekSource(state);
  if (preview && (!state.canSeek || preview.source !== source)) {
    preview = null;
  }
  if (pointerGesture && (!state.canSeek || pointerGesture.source !== source)) {
    pointerGesture.stale = true;
  }

  transport.dataset.status = state.status;
  playButton.disabled = false;
  prevButton.disabled = false;
  nowTitleEl.textContent = label;
  stateTextEl.textContent = stateText[state.status](track.number, trackCount);

  let playLabel = 'Odtwórz';
  let playIcon = 'play';
  if (active) {
    playLabel = 'Wstrzymaj';
    playIcon = 'pause';
  } else if (state.status === 'ended') {
    playLabel = 'Odtwórz album ponownie';
    playIcon = 'replay';
  } else if (state.status === 'error') {
    playLabel = 'Spróbuj ponownie';
  } else if (state.status === 'paused' || state.status === 'blocked') {
    playLabel = 'Wznów';
  }
  playButton.setAttribute('aria-label', playLabel);
  playButton.dataset.icon = playIcon;
  nextButton.disabled = !state.canNext;

  const durationForDisplay = state.duration ?? track.duration;
  totalEl.textContent = formatTime(durationForDisplay);
  const shownTime = preview ? preview.value : state.currentTime;
  elapsedEl.textContent = formatTime(shownTime);

  if (state.canSeek) {
    seekInput.disabled = false;
    seekInput.max = String(state.duration);
    if (!preview) {
      seekInput.value = String(Math.min(state.duration, Math.max(0, state.currentTime)));
    }
    const value = preview ? preview.value : Number(seekInput.value);
    const pct = state.duration > 0 ? Math.min(100, Math.max(0, (value / state.duration) * 100)) : 0;
    seekInput.style.setProperty('--fill', `${pct}%`);
    seekInput.setAttribute('aria-valuetext', `${formatTime(shownTime)} z ${formatTime(durationForDisplay)}`);
  } else {
    seekInput.disabled = true;
    seekInput.value = '0';
    seekInput.max = '1';
    seekInput.style.setProperty('--fill', '0%');
    seekInput.removeAttribute('aria-valuetext');
  }

  for (let index = 0; index < trackRows.length; index += 1) {
    const { button, trackState } = trackRows[index];
    if (index === state.selectedIndex) {
      button.setAttribute('aria-current', 'true');
      button.dataset.state = state.status;
      trackState.textContent = statusLabels[state.status];
    } else {
      button.removeAttribute('aria-current');
      delete button.dataset.state;
      trackState.textContent = '';
    }
  }

  if (state.status === 'error') {
    notice.hidden = false;
    notice.dataset.kind = 'error';
    statusText.textContent = state.error ?? 'Nie udało się odtworzyć utworu.';
    retryButton.hidden = false;
    restartButton.hidden = true;
  } else if (state.status === 'blocked') {
    notice.hidden = false;
    notice.dataset.kind = 'error';
    statusText.textContent = state.error ?? 'Odtwarzanie zostało zablokowane.';
    retryButton.hidden = true;
    restartButton.hidden = true;
  } else if (state.status === 'ended') {
    notice.hidden = false;
    notice.dataset.kind = 'info';
    statusText.textContent = 'Koniec albumu.';
    retryButton.hidden = true;
    restartButton.hidden = false;
  } else {
    notice.hidden = true;
    notice.dataset.kind = 'info';
    statusText.textContent = '';
    retryButton.hidden = true;
    restartButton.hidden = true;
  }

  keepCurrentRowClear(previousTransportTop);
  announce(state, label);
  if ((focusWasInNotice && notice.hidden) || (nextWasFocused && nextButton.disabled)) {
    playButton.focus({ preventScroll: true });
  }
  updateMediaSession(state, track);
  scheduleTransportHeight();
}

const UNKNOWN_ALBUM_MESSAGE = 'Nie znaleziono wybranego albumu. Wybierz album z listy.';
const catalogCoverLoaders = new Map();
const catalogHoverResets = [];

function resetCatalogPreviews() {
  for (const reset of catalogHoverResets) reset();
}

function buildCatalog(entries) {
  catalogCoverLoaders.clear();
  catalogHoverResets.length = 0;
  catalogCount.textContent = albumsLabel(entries.length);
  catalogList.replaceChildren(
    ...entries.map((album) => {
      const item = document.createElement('li');
      item.className = 'catalog-item';

      const link = document.createElement('a');
      link.className = 'catalog-link';
      link.dataset.catalogLink = '';
      link.dataset.albumId = album.id;
      link.href = `?album=${encodeURIComponent(album.id)}`;

      const cover = album.artwork.cover;
      const coverBox = document.createElement('span');
      coverBox.className = 'catalog-cover';
      coverBox.dataset.artworkSide = 'front';

      const img = document.createElement('img');
      img.dataset.catalogCover = '';
      img.alt = '';
      img.width = cover.width;
      img.height = cover.height;
      img.hidden = true;

      const fallback = document.createElement('span');
      fallback.className = 'catalog-cover-fallback';
      fallback.dataset.catalogCoverFallback = '';
      fallback.hidden = false;

      const back = album.artwork.back;
      const backImg = back ? document.createElement('img') : null;
      if (backImg) {
        backImg.className = 'catalog-back';
        backImg.dataset.catalogBack = '';
        backImg.alt = '';
        backImg.width = back.width;
        backImg.height = back.height;
      }

      catalogCoverLoaders.set(album.id, () => {
        if (img.dataset.coverActivated === 'true') return;
        img.dataset.coverActivated = 'true';
        img.addEventListener('load', () => {
          img.hidden = false;
          fallback.hidden = true;
          fallback.textContent = '';
        });
        img.addEventListener('error', () => {
          img.hidden = true;
          fallback.hidden = false;
          fallback.textContent = cover.alt;
        });
        const candidates = [...(cover.variants ?? []), { ...cover, width: cover.width, height: cover.height }]
          .sort((a, b) => a.width - b.width);
        if (candidates.length > 1) {
          img.srcset = candidates.map((entry) => `${entry.url} ${entry.width}w`).join(', ');
          img.sizes = '(min-width: 860px) min(46vw, 496px), calc(100vw - 2rem)';
        }
        img.src = cover.url;
      });

      if (backImg) {
        let backState = 'idle';
        let hovered = false;
        const showBack = () => {
          if (backState === 'loaded') coverBox.dataset.artworkSide = 'back';
        };
        const loadBack = () => {
          if (!back || backState !== 'idle') return;
          backState = 'loading';
          backImg.addEventListener('load', () => {
            backState = 'loaded';
            if (hovered) showBack();
          }, { once: true });
          backImg.addEventListener('error', () => {
            backState = 'error';
            hovered = false;
            coverBox.dataset.artworkSide = 'front';
          }, { once: true });
          backImg.src = back.url;
        };
        link.addEventListener('pointerenter', (event) => {
          if (event.pointerType === 'touch' || !supportsHoverPreview()) return;
          hovered = true;
          if (backState === 'loaded') showBack();
          else loadBack();
        });
        link.addEventListener('pointerleave', () => {
          hovered = false;
          coverBox.dataset.artworkSide = 'front';
        });
        catalogHoverResets.push(() => {
          hovered = false;
          coverBox.dataset.artworkSide = 'front';
        });
      }

      coverBox.append(fallback, img);
      if (backImg) coverBox.append(backImg);

      const caption = document.createElement('span');
      caption.className = 'catalog-caption';
      const artist = document.createElement('span');
      artist.className = 'catalog-artist';
      artist.textContent = album.artist;
      const title = document.createElement('span');
      title.className = 'catalog-album-name';
      title.textContent = album.title;
      const footer = document.createElement('span');
      footer.className = 'catalog-footer';
      const meta = document.createElement('span');
      meta.className = 'catalog-meta';
      const year = document.createElement('span');
      year.className = 'catalog-year';
      year.textContent = album.releaseDate ? album.releaseDate.slice(0, 4) : '—';
      const separator = document.createElement('span');
      separator.className = 'catalog-meta-sep';
      separator.setAttribute('aria-hidden', 'true');
      separator.textContent = '·';
      const trackCount = document.createElement('span');
      trackCount.className = 'catalog-track-count';
      trackCount.textContent = tracksLabel(album.tracks.length);
      meta.append(year, separator, trackCount);
      const open = document.createElement('span');
      open.className = 'catalog-open';
      open.append('Otwórz album', createOpenIcon());
      footer.append(meta, open);
      caption.append(artist, title, footer);

      link.append(coverBox, caption);
      item.append(link);
      return item;
    }),
  );
}

function activateCatalogImages() {
  for (const load of catalogCoverLoaders.values()) load();
}

function parseRoute(entries = albums) {
  const raw = new URLSearchParams(window.location.search).get('album');
  if (raw === null || raw === '') {
    return entries.length === 1 ? { kind: 'album', album: entries[0] } : { kind: 'catalog' };
  }
  const album = entries.find((entry) => entry.id === raw);
  if (album) return { kind: 'album', album };
  return { kind: 'unknown' };
}

function focusCatalogLink(albumId) {
  const links = [...catalogList.querySelectorAll('[data-catalog-link]')];
  const target = (albumId && links.find((link) => link.dataset.albumId === albumId)) ?? links[0];
  if (!target) return;
  target.focus({ preventScroll: true });
  if (Number.isFinite(catalogScrollY)) window.scrollTo(0, catalogScrollY);
  else target.scrollIntoView({ block: 'nearest' });
}

function resetAlbumToHidden() {
  const previousTracks = currentAlbum?.tracks ?? null;
  preview = null;
  pointerGesture = null;
  albumGeneration += 1;
  coverRequestToken += 1;
  artworkRequestToken += 1;
  transportArtRequestToken += 1;
  currentAlbum = null;
  resetArtwork(null);
  if (player && previousTracks) player.selectAlbum(previousTracks);
  clearMediaSession();
  lastLiveKey = '';
  pendingAlbumAnnouncement = null;
  liveRegion.textContent = '';
  coverImg.hidden = true;
  coverImg.removeAttribute('src');
  coverImg.removeAttribute('srcset');
  coverImg.removeAttribute('sizes');
  coverImg.alt = '';
  coverFallback.hidden = false;
  coverFallback.textContent = '';
  transportArt.hidden = true;
  transportArt.removeAttribute('src');
  tracklist.replaceChildren();
  creditsDetails.hidden = true;
  creditsList.replaceChildren();
  artistEl.textContent = '';
  albumTitleEl.textContent = '';
  albumMetaEl.textContent = '';
  setTransportDisabled(true);
  resetTheme();
  document.title = 'OusGroup';
  descriptionMeta.setAttribute('content', CATALOG_DESCRIPTION);
}

function showCatalog({ message = null, focusAlbumId = null, restoreFocus = false } = {}) {
  setView('catalog');
  placeNotice('page');
  albumView.hidden = true;
  catalogView.hidden = false;
  transport.hidden = true;
  skipLink.hidden = true;
  backLink.hidden = true;
  resetAlbumToHidden();
  if (catalogList.children.length === 0 && albums.length > 0) buildCatalog(albums);
  resetCatalogPreviews();
  setNotice(message ?? '');
  if (message) liveRegion.textContent = message;
  document.title = 'OusGroup';
  descriptionMeta.setAttribute('content', CATALOG_DESCRIPTION);
  activateCatalogImages();
  if (restoreFocus) focusCatalogLink(focusAlbumId);
  scheduleTransportHeight();
}

function showExperienceReady() {
  albumView.hidden = false;
  transport.hidden = false;
  skipLink.hidden = false;
  backLink.hidden = albums.length <= 1;
  placeNotice('transport');
  setNotice('');
  resetTransportClearance();
  observeTransportHeight();
  transport.dataset.status = 'idle';
}

function switchAlbum(album) {
  if (!album || !player || (view === 'album' && album === currentAlbum)) return;
  preview = null;
  pointerGesture = null;
  albumGeneration += 1;
  currentAlbum = album;
  lastAlbumId = album.id;
  pendingAlbumAnnouncement = album;
  lastLiveKey = '';
  updateAlbumDom();
  player.selectAlbum(album.tracks);
}

function enterAlbum(album, { focusHeading = false, initial = false } = {}) {
  if (!album || !player) return;
  setView('album');
  catalogView.hidden = true;
  showExperienceReady();
  switchAlbum(album);
  if (!initial) window.scrollTo(0, 0);
  if (focusHeading) albumHeading.focus({ preventScroll: true });
  scheduleTransportHeight();
}

function startExperience(entries) {
  albums = entries;
  if (!player) {
    player = createPlayer({
      audio,
      tracks: albums[0].tracks,
      onChange: render,
    });
  }
  const route = parseRoute(albums);
  if (route.kind === 'album') {
    enterAlbum(route.album, { initial: true });
    return route;
  }
  if (route.kind === 'unknown') {
    showCatalog({ message: UNKNOWN_ALBUM_MESSAGE });
    return route;
  }
  showCatalog();
  return route;
}

function openAlbumFromCatalog(album, { push = true, focusHeading = true } = {}) {
  if (!album || bootstrapFailed()) return;
  resetCatalogPreviews();
  if (view === 'catalog') catalogScrollY = window.scrollY;
  if (push) window.history.pushState({ album: album.id }, '', `?album=${encodeURIComponent(album.id)}`);
  enterAlbum(album, { focusHeading });
}

function returnToCatalog({ push = true, focusAlbumId = null } = {}) {
  if (bootstrapFailed()) return;
  const originId = focusAlbumId ?? currentAlbum?.id ?? lastAlbumId;
  if (push) window.history.pushState({ album: null }, '', './');
  showCatalog({ focusAlbumId: originId, restoreFocus: true });
}

function handleRoute({ pop = false } = {}) {
  if (bootstrapFailed() || !albums.length) return;
  const route = parseRoute(albums);
  if (route.kind === 'album') {
    if (view === 'album' && currentAlbum?.id === route.album.id) return;
    enterAlbum(route.album, { focusHeading: true });
    return;
  }
  const originId = currentAlbum?.id ?? lastAlbumId;
  if (route.kind === 'catalog') {
    if (view === 'catalog') {
      setNotice('');
      liveRegion.textContent = '';
      return;
    }
    showCatalog({ focusAlbumId: originId, restoreFocus: pop });
    return;
  }
  showCatalog({ message: UNKNOWN_ALBUM_MESSAGE });
}

async function loadCatalog() {
  if (bootstrapFailed()) return;
  const token = ++loadToken;
  activeLoadController?.abort();
  const controller = new AbortController();
  activeLoadController = controller;
  const hadNoticeFocus = notice.contains(document.activeElement);
  showLoading();
  globalThis.OusGroupBootstrap?.ready();
  try {
    const entries = await loadAlbums(controller.signal);
    if (token !== loadToken || bootstrapFailed()) return;
    const route = startExperience(entries);
    if (hadNoticeFocus) {
      if (route.kind === 'album') playButton.focus({ preventScroll: true });
      else focusCatalogLink(null);
    }
  } catch (error) {
    if (token !== loadToken || bootstrapFailed()) return;
    showLoadError(error);
    if (hadNoticeFocus) retryButton.focus({ preventScroll: true });
  } finally {
    if (activeLoadController === controller) {
      controller.abort();
      activeLoadController = null;
    }
  }
}

function commitPreview() {
  if (!preview || !player || view !== 'album' || !currentAlbum) return;
  const { value, source } = preview;
  const state = player.getState();
  preview = null;
  if (!state.canSeek || !sameSeekSource(source, state)) {
    render(state);
    return;
  }
  player.seek(value);
  render(player.getState());
}

function discardPreview() {
  preview = null;
  if (pointerGesture) pointerGesture.stale = true;
}

const seekSource = (state) => `${albumGeneration}:${state.selectedIndex}`;
const sameSeekSource = (source, state) => source === seekSource(state);

function onSeekInput() {
  if (!player || seekInput.disabled || view !== 'album' || !currentAlbum) return;
  const state = player.getState();
  if (!state.canSeek) return;
  const value = Number(seekInput.value);
  if (!Number.isFinite(value)) return;
  if (pointerGesture) {
    if (pointerGesture.stale || !sameSeekSource(pointerGesture.source, state)) {
      pointerGesture.stale = true;
      preview = null;
      render(state);
      return;
    }
    pointerGesture.hadInput = true;
    preview = { value, source: pointerGesture.source };
  } else {
    preview = { value, source: seekSource(state) };
  }
  render(state);
}

function onSeekChange() {
  if (!preview || !player) return;
  const state = player.getState();
  if (!state.canSeek || !sameSeekSource(preview.source, state)) {
    preview = null;
    render(state);
    return;
  }
  commitPreview();
}

function endPointerGesture(event) {
  if (!pointerGesture || !player) return;
  if (
    event &&
    event.pointerId !== undefined &&
    pointerGesture.pointerId !== undefined &&
    event.pointerId !== pointerGesture.pointerId
  ) {
    return;
  }
  const gesture = pointerGesture;
  pointerGesture = null;
  if (gesture.stale) {
    preview = null;
    return;
  }
  if (gesture.hadInput && preview) {
    commitPreview();
    return;
  }
  preview = null;
  render(player.getState());
}

function cancelPointerGesture(event) {
  if (!pointerGesture) return;
  if (
    event &&
    event.pointerId !== undefined &&
    pointerGesture.pointerId !== undefined &&
    event.pointerId !== pointerGesture.pointerId
  ) {
    return;
  }
  discardPreview();
  pointerGesture = null;
  if (player) render(player.getState());
}

function cancelSeekPreview() {
  if (!preview && !pointerGesture) return;
  discardPreview();
  pointerGesture = null;
  if (player) render(player.getState());
}

function initializeApplication() {
  window.addEventListener('ousgroup-bootstrap-failed', stopApplicationForBootstrapFailure);
  if (bootstrapFailed()) {
    stopApplicationForBootstrapFailure();
    return;
  }
  seekInput.addEventListener('pointerdown', (event) => {
    if (!player || seekInput.disabled) return;
    if (event.isPrimary === false) return;
    if (event.button !== undefined && event.button !== 0) return;
    const state = player.getState();
    if (!state.canSeek) return;
    pointerGesture = {
      pointerId: event.pointerId,
      source: seekSource(state),
      hadInput: false,
      stale: false,
    };
  });
  window.addEventListener('pointerup', endPointerGesture);
  window.addEventListener('pointercancel', cancelPointerGesture);
  window.addEventListener('blur', cancelSeekPreview);
  seekInput.addEventListener('blur', cancelSeekPreview);
  seekInput.addEventListener('input', onSeekInput);
  seekInput.addEventListener('change', onSeekChange);
  seekInput.addEventListener('keydown', (event) => {
    if (!player || seekInput.disabled) return;
    const state = player.getState();
    if (!state.canSeek || !state.duration) return;
    const base =
      Number.isFinite(audio.currentTime) && audio.currentTime >= 0
        ? audio.currentTime
        : state.currentTime;
    let target = null;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        target = base - 1;
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        target = base + 1;
        break;
      case 'PageDown':
        target = base - 10;
        break;
      case 'PageUp':
        target = base + 10;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = state.duration;
        break;
      default:
        return;
    }
    event.preventDefault();
    const hadPreview = Boolean(preview || pointerGesture);
    if (hadPreview) discardPreview();
    player.seek(target);
    if (hadPreview) render(player.getState());
  });

  const isInteractiveTarget = (target) => {
    if (!(target instanceof Element)) return false;
    if (target.isContentEditable) return true;
    return Boolean(
      target.closest(
        'a[href], area[href], button, input, select, textarea, summary, label, [contenteditable], ' +
          '[role="button"], [role="link"], [role="slider"], [role="radio"], [role="checkbox"], ' +
          '[role="switch"], [role="tab"], [role="menuitem"], [role="option"], [tabindex]:not([tabindex="-1"])',
      ),
    );
  };

  document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' && event.key !== ' ') return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.isComposing || event.defaultPrevented) return;
    if (isInteractiveTarget(event.target)) return;
    if (view !== 'album' || !currentAlbum || !player) return;
    event.preventDefault();
    if (event.repeat) return;
    player.toggle();
  });

  function isPlainActivation(event) {
    return !(
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    );
  }

  catalogList.addEventListener('click', (event) => {
    if (!isPlainActivation(event) || event.button !== 0) return;
    const link = event.target instanceof Element ? event.target.closest('[data-catalog-link]') : null;
    if (!link || !catalogList.contains(link)) return;
    const album = albums.find((entry) => entry.id === link.dataset.albumId);
    if (!album) return;
    event.preventDefault();
    openAlbumFromCatalog(album);
  });

  catalogList.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.repeat || !isPlainActivation(event)) return;
    const link = event.target instanceof Element ? event.target.closest('[data-catalog-link]') : null;
    if (!link || !catalogList.contains(link)) return;
    const album = albums.find((entry) => entry.id === link.dataset.albumId);
    if (!album) return;
    event.preventDefault();
    openAlbumFromCatalog(album);
  });

  backLink.addEventListener('click', (event) => {
    if (!isPlainActivation(event) || event.button !== 0) return;
    event.preventDefault();
    returnToCatalog();
  });

  backLink.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.repeat || !isPlainActivation(event)) return;
    event.preventDefault();
    returnToCatalog();
  });

  window.addEventListener('popstate', () => {
    if (!albums.length) return;
    handleRoute({ pop: true });
  });

  playButton.addEventListener('click', () => player?.toggle());
  prevButton.addEventListener('click', () => player?.previous());
  nextButton.addEventListener('click', () => player?.next());
  artworkToggle.addEventListener('click', toggleAlbumArtwork);
  retryButton.addEventListener('click', () => {
    if (bootstrapFailed()) return;
    if (view === 'album' && currentAlbum && player) player.retry();
    else void loadCatalog();
  });
  restartButton.addEventListener('click', () => {
    if (view === 'album' && currentAlbum) player?.playTrack(0);
  });

  skipLink.addEventListener('click', (event) => {
    if (!isPlainActivation(event) || event.button !== 0) return;
    if (view === 'album' && currentAlbum && player) playButton.focus({ preventScroll: false });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && view === 'album' && currentAlbum) player?.sync();
  });
  window.addEventListener('pageshow', () => {
    if (view === 'album' && currentAlbum) player?.sync();
  });

  let volumeWritable = false;
  try {
    const initialVolume = audio.volume;
    const probe = initialVolume === 1 ? 0.5 : 1;
    audio.volume = probe;
    volumeWritable = audio.volume !== initialVolume;
    audio.volume = initialVolume;
  } catch {
    volumeWritable = false;
  }

  if (volumeWritable) {
    volumeBox.hidden = false;
    volumeInput.value = String(audio.volume);
    const syncVolumeUi = () => {
      muteButton.setAttribute('aria-label', audio.muted ? 'Włącz dźwięk' : 'Wycisz');
      muteButton.setAttribute('aria-pressed', String(audio.muted));
      muteButton.dataset.muted = String(audio.muted);
    };
    muteButton.addEventListener('click', () => {
      audio.muted = !audio.muted;
      if (!audio.muted && audio.volume === 0) {
        audio.volume = 1;
        volumeInput.value = '1';
      }
      syncVolumeUi();
    });
    volumeInput.addEventListener('input', () => {
      const value = Number(volumeInput.value);
      if (!Number.isFinite(value)) return;
      audio.volume = Math.min(1, Math.max(0, value));
      if (audio.muted && value > 0) audio.muted = false;
      syncVolumeUi();
    });
    audio.addEventListener('volumechange', syncVolumeUi);
    syncVolumeUi();
  }

  observeTransportHeight();

  void loadCatalog();
}

if (missingElements.length === 0) initializeApplication();
