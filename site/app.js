import { createPlayer } from './player.js';

const audio = document.querySelector('#audio');
const albumView = document.querySelector('[data-album-view]');
const albumPicker = document.querySelector('[data-album-picker]');
const albumSelect = document.querySelector('[data-album-select]');
const artistEl = document.querySelector('[data-artist]');
const albumTitleEl = document.querySelector('[data-album-title]');
const albumMetaEl = document.querySelector('[data-album-meta]');
const coverFigure = document.querySelector('[data-cover-figure]');
const coverImg = document.querySelector('[data-cover]');
const coverFallback = document.querySelector('[data-cover-fallback]');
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
const statusText = document.querySelector('[data-status-text]');
const retryButton = document.querySelector('[data-retry]');
const restartButton = document.querySelector('[data-restart]');
const liveRegion = document.querySelector('[data-live]');
const volumeBox = document.querySelector('[data-volume-box]');
const volumeInput = document.querySelector('[data-volume]');
const muteButton = document.querySelector('[data-mute]');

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

const albumOptionLabel = (album) => {
  const year = album.releaseDate ? album.releaseDate.slice(0, 4) : null;
  return `${album.artist} – ${album.title}${year ? ` · ${year}` : ''}`;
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
  constructor(scope, albumId = null) {
    super(scope === 'album' ? `album ${albumId}` : 'catalog');
    this.scope = scope;
    this.albumId = albumId;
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
      ...(manifest.artwork.back ? { back: manifest.artwork.back } : {}),
    },
    mediaArtwork,
    transportArtUrl,
    tracks: manifest.tracks.map((track) => ({
      ...track,
      src: resolveUrl(track.src),
    })),
  };
}

async function fetchJson(url) {
  let response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch {
    throw new Error('network');
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new Error('invalid JSON');
  }
}

async function loadAlbums() {
  let catalog;
  try {
    catalog = await fetchJson(new URL('catalog.json', document.baseURI));
    validateCatalogData(catalog);
  } catch (error) {
    if (error instanceof CatalogLoadError) throw error;
    throw new CatalogLoadError('catalog');
  }
  return Promise.all(
    catalog.albums.map(async (id) => {
      const manifestUrl = new URL(`albums/${id}/album.json`, document.baseURI);
      try {
        const manifest = await fetchJson(manifestUrl);
        validateAlbumData(id, manifest);
        return prepareAlbum(id, manifest, manifestUrl);
      } catch (error) {
        if (error instanceof CatalogLoadError) throw error;
        throw new CatalogLoadError('album', id);
      }
    }),
  );
}

let albums = [];
let currentAlbum = null;
let player = null;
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
let lastTransportHeight = 0;
let transportHeightFrame = 0;

const observeTransportHeight = () => {
  const height = Math.ceil(transport.getBoundingClientRect().height);
  if (height > 0 && height !== lastTransportHeight) {
    lastTransportHeight = height;
    document.documentElement.style.setProperty('--transport-height', `${height}px`);
  }
};
const scheduleTransportHeight = () => {
  if (transportHeightFrame) return;
  transportHeightFrame = requestAnimationFrame(() => {
    transportHeightFrame = 0;
    observeTransportHeight();
  });
};
window.addEventListener('resize', scheduleTransportHeight);
if ('ResizeObserver' in window) {
  new ResizeObserver(scheduleTransportHeight).observe(transport);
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

function showLoading() {
  albumView.hidden = true;
  albumPicker.hidden = true;
  albumSelect.replaceChildren();
  transport.dataset.status = 'loading';
  notice.hidden = false;
  statusText.textContent = 'Ładowanie albumów…';
  retryButton.hidden = true;
  restartButton.hidden = true;
  setTransportDisabled(true);
  liveRegion.textContent = 'Ładowanie albumów.';
  document.title = 'OusGroup';
  scheduleTransportHeight();
}

function loadErrorMessage(error) {
  if (error instanceof CatalogLoadError && error.scope === 'album') {
    return 'Nie udało się wczytać albumu.';
  }
  return 'Nie udało się wczytać albumów.';
}

function showLoadError(error) {
  console.warn('OusGroup load failed:', error);
  albumView.hidden = true;
  albumPicker.hidden = true;
  albumSelect.replaceChildren();
  transport.dataset.status = 'error';
  const message = loadErrorMessage(error);
  notice.hidden = false;
  statusText.textContent = message;
  retryButton.hidden = false;
  restartButton.hidden = true;
  setTransportDisabled(true);
  transport.dataset.status = 'error';
  liveRegion.textContent = `${message} Spróbuj ponownie.`;
  document.title = 'OusGroup';
  scheduleTransportHeight();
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
      '(min-width: 860px) min(34vw, 62vh, 544px), min(78vw, 34svh, 320px)';
  }
  coverImg.src = cover.url;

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
  if (albumSelect.options.length > 0) albumSelect.value = album.id;
}

function updateMediaSession(state, track) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  const mediaSession = navigator.mediaSession;
  if (!mediaSessionReady) {
    mediaSessionReady = true;
    const handlers = {
      play: () => player?.play(),
      pause: () => player?.pause(),
      previoustrack: () => player?.previous(),
      nexttrack: () => {
        if (player?.getState().canNext) player.next();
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

function render(state) {
  if (!currentAlbum || !player) return;
  const trackCount = currentAlbum.tracks.length;
  const track = currentAlbum.tracks[state.selectedIndex];
  const label = trackLabel(track);
  const active = state.status === 'playing' || state.status === 'loading' || state.status === 'buffering';
  const focusWasInNotice = notice.contains(document.activeElement);
  const nextWasFocused = document.activeElement === nextButton;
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
    statusText.textContent = state.error ?? 'Nie udało się odtworzyć utworu.';
    retryButton.hidden = false;
    restartButton.hidden = true;
  } else if (state.status === 'blocked') {
    notice.hidden = false;
    statusText.textContent = state.error ?? 'Odtwarzanie zostało zablokowane.';
    retryButton.hidden = true;
    restartButton.hidden = true;
  } else if (state.status === 'ended') {
    notice.hidden = false;
    statusText.textContent = 'Koniec albumu.';
    retryButton.hidden = true;
    restartButton.hidden = false;
  } else {
    notice.hidden = true;
    statusText.textContent = '';
    retryButton.hidden = true;
    restartButton.hidden = true;
  }

  announce(state, label);
  if ((focusWasInNotice && notice.hidden) || (nextWasFocused && nextButton.disabled)) {
    playButton.focus({ preventScroll: true });
  }
  updateMediaSession(state, track);
  scheduleTransportHeight();
}

function switchAlbum(album) {
  if (!album || album === currentAlbum || !player) return;
  preview = null;
  pointerGesture = null;
  albumGeneration += 1;
  currentAlbum = album;
  pendingAlbumAnnouncement = album;
  updateAlbumDom();
  player.selectAlbum(album.tracks);
}

function showExperienceReady() {
  albumView.hidden = false;
  transport.dataset.status = 'idle';
  notice.hidden = true;
  statusText.textContent = '';
  retryButton.hidden = true;
  restartButton.hidden = true;
}

function startExperience(entries) {
  albums = entries;
  if (albums.length > 1) {
    albumSelect.replaceChildren(
      ...albums.map((album) => {
        const option = document.createElement('option');
        option.value = album.id;
        option.textContent = albumOptionLabel(album);
        return option;
      }),
    );
    albumPicker.hidden = false;
  } else {
    albumSelect.replaceChildren();
    albumPicker.hidden = true;
  }
  currentAlbum = albums[0];
  albumView.dataset.multi = albums.length > 1 ? 'true' : 'false';
  albumGeneration += 1;
  albumSelect.value = currentAlbum.id;
  player = createPlayer({
    audio,
    tracks: currentAlbum.tracks,
    onChange: render,
  });
  updateAlbumDom();
  showExperienceReady();
  render(player.getState());
}

async function loadCatalog() {
  const token = ++loadToken;
  const hadNoticeFocus = notice.contains(document.activeElement);
  showLoading();
  try {
    const entries = await loadAlbums();
    if (token !== loadToken) return;
    startExperience(entries);
    if (hadNoticeFocus) playButton.focus({ preventScroll: true });
  } catch (error) {
    if (token !== loadToken) return;
    showLoadError(error);
    if (hadNoticeFocus) retryButton.focus({ preventScroll: true });
  }
}

function commitPreview() {
  if (!preview || !player) return;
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
  if (!player || seekInput.disabled) return;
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
  if (!player) return;
  event.preventDefault();
  if (event.repeat) return;
  player.toggle();
});

albumSelect.addEventListener('change', () => {
  const next = albums.find((album) => album.id === albumSelect.value);
  if (next) switchAlbum(next);
});

playButton.addEventListener('click', () => player?.toggle());
prevButton.addEventListener('click', () => player?.previous());
nextButton.addEventListener('click', () => player?.next());
retryButton.addEventListener('click', () => {
  if (player) player.retry();
  else void loadCatalog();
});
restartButton.addEventListener('click', () => player?.playTrack(0));

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') player?.sync();
});
window.addEventListener('pageshow', () => player?.sync());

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
