import { album } from './album.js';
import { createPlayer } from './player.js';

const audio = document.querySelector('#audio');
const tracklist = document.querySelector('#tracklist');
const creditsList = document.querySelector('#credits-list');
const playButton = document.querySelector('[data-play-toggle]');
const prevButton = document.querySelector('[data-prev]');
const nextButton = document.querySelector('[data-next]');
const seekInput = document.querySelector('[data-seek]');
const elapsedEl = document.querySelector('[data-elapsed]');
const totalEl = document.querySelector('[data-total]');
const nowTitleEl = document.querySelector('[data-now-title]');
const stateTextEl = document.querySelector('[data-state-text]');
const transport = document.querySelector('[data-player]');
const notice = document.querySelector('[data-notice]');
const statusText = document.querySelector('[data-status]');
const retryButton = document.querySelector('[data-retry]');
const restartButton = document.querySelector('[data-restart]');
const liveRegion = document.querySelector('[data-live]');
const volumeBox = document.querySelector('[data-volume-box]');
const volumeInput = document.querySelector('[data-volume]');
const muteButton = document.querySelector('[data-mute]');
const albumTotalEl = document.querySelector('[data-album-total]');
const qualitySelect = document.querySelector('[data-quality]');
const qualityHintEl = document.querySelector('[data-quality-hint]');

const QUALITY_STORAGE_KEY = 'ousgroup.quality';
const qualityLabels = { wysoka: 'Wysoka', bezstratna: 'Bezstratna' };
const formatLabels = { opus: 'Opus', flac: 'FLAC', mp3: 'MP3' };
const qualityDescriptions = {
  wysoka: 'Bardzo dobra jakość · ok. 1,2 MB/min',
  bezstratna: 'Oryginalna jakość · ok. 6 MB/min',
};

const normalizeQuality = (value) => (value === 'bezstratna' ? 'bezstratna' : 'wysoka');

function readQualityPreference() {
  try {
    return normalizeQuality(window.localStorage.getItem(QUALITY_STORAGE_KEY));
  } catch {
    return 'wysoka';
  }
}

function saveQualityPreference(value) {
  try {
    window.localStorage.setItem(QUALITY_STORAGE_KEY, value);
  } catch {
    // Storage is optional; playback still works without it.
  }
}

const pad2 = (value) => String(value).padStart(2, '0');

const formatTime = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = String(total % 60).padStart(2, '0');
  return `${minutes}:${rest}`;
};

const trackLabel = (track) => (track.bonus ? `${track.title} (Bonus Track)` : track.title);

const totalDuration = album.tracks.reduce((sum, track) => sum + track.duration, 0);
albumTotalEl.textContent = formatTime(totalDuration);

const trackRows = album.tracks.map((track, index) => {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'track-row';
  button.dataset.trackIndex = String(index);
  if (index === 0) button.setAttribute('aria-current', 'true');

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
  item.append(button);
  return { button, trackState };
});

tracklist.replaceChildren(...trackRows.map(({ button }) => button.parentElement));
creditsList.replaceChildren(
  ...album.tracks.map((track) => {
    const item = document.createElement('li');
    item.textContent = `${pad2(track.number)} · ${trackLabel(track)} — Mix & Master: ${track.mixMaster}`;
    return item;
  }),
);

const initialQuality = readQualityPreference();
qualitySelect.value = initialQuality;

const player = createPlayer({
  audio,
  tracks: album.tracks,
  quality: initialQuality,
  onChange: render,
});

qualitySelect.addEventListener('change', () => {
  const next = normalizeQuality(qualitySelect.value);
  saveQualityPreference(next);
  player.setQuality(next);
});

let dragging = false;
let seekPointerChanged = false;
let lastLiveKey = '';
let lastPendingAnnouncement = '';
let lastLiveWasPending = false;
let lastMediaTrack = -1;
let lastMediaState = '';
let mediaSessionReady = false;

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

const trackCount = album.tracks.length;
const stateText = {
  idle: (number) => `Wybrany · ${pad2(number)}/${trackCount}`,
  loading: () => 'Ładowanie…',
  buffering: () => 'Buforowanie…',
  playing: (number) => `Teraz gra · ${pad2(number)}/${trackCount}`,
  paused: (number) => `Pauza · ${pad2(number)}/${trackCount}`,
  blocked: () => 'Odtwarzanie zablokowane',
  error: () => 'Błąd odtwarzania',
  ended: () => 'Koniec albumu',
};

function updateMediaSession(state, track) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  const mediaSession = navigator.mediaSession;
  if (!mediaSessionReady) {
    mediaSessionReady = true;
    const handlers = {
      play: () => player.play(),
      pause: () => player.pause(),
      previoustrack: () => player.previous(),
      nexttrack: () => {
        if (player.getState().canNext) player.next();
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
  if (lastMediaTrack !== state.selectedIndex) {
    lastMediaTrack = state.selectedIndex;
    try {
      mediaSession.metadata = new MediaMetadata({
        title: trackLabel(track),
        artist: album.artist,
        album: album.title,
        artwork: [
          {
            src: new URL('artwork/front-128.webp', document.baseURI).href,
            sizes: '128x128',
            type: 'image/webp',
          },
          {
            src: new URL('artwork/front-640.webp', document.baseURI).href,
            sizes: '640x640',
            type: 'image/webp',
          },
        ],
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

function qualityStatus(state) {
  const active = state.status !== 'idle' && state.status !== 'error' && state.status !== 'ended';
  const pending = active && state.loadedQuality !== null && state.loadedQuality !== state.quality;
  const fallback = active && state.actualFormat === 'mp3';
  return { active, pending, fallback };
}

function announce(state, track, label) {
  const quality = qualityStatus(state);
  const actualFormat = formatLabels[state.actualFormat];
  const pendingKey = quality.pending
    ? `${state.quality}:${state.loadedQuality}:${state.actualFormat}`
    : '';
  if (pendingKey && pendingKey !== lastPendingAnnouncement) {
    lastPendingAnnouncement = pendingKey;
    lastLiveWasPending = true;
    const current = actualFormat ? `Teraz: ${actualFormat}. ` : '';
    liveRegion.textContent = `${current}Jakość ${qualityLabels[normalizeQuality(state.quality)]} od następnego utworu.`;
    return;
  }
  const pendingCleared = lastLiveWasPending && !quality.pending;
  if (!quality.pending) lastPendingAnnouncement = '';
  const key = `${state.selectedIndex}:${state.status}:${state.status === 'error' ? state.error : ''}`;
  if (key === lastLiveKey && !pendingCleared) return;
  lastLiveKey = key;
  lastLiveWasPending = false;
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
  if (message) liveRegion.textContent = message;
}

function render(state) {
  const track = album.tracks[state.selectedIndex];
  const label = trackLabel(track);
  const active = state.status === 'playing' || state.status === 'loading' || state.status === 'buffering';
  const focusWasInNotice = notice.contains(document.activeElement);
  const nextWasFocused = document.activeElement === nextButton;

  nowTitleEl.textContent = label;
  stateTextEl.textContent = stateText[state.status](track.number);
  transport.dataset.status = state.status;

  const quality = normalizeQuality(state.quality);
  if (qualitySelect.value !== quality) qualitySelect.value = quality;
  const source = qualityStatus(state);
  let qualityHint = qualityDescriptions[quality];
  if (source.active) {
    if (source.pending) {
      qualityHint = `Teraz: ${formatLabels[state.actualFormat]} · zmiana od następnego utworu`;
    } else if (source.fallback) {
      qualityHint = 'Tryb zgodności · MP3';
    }
  }
  if (qualityHintEl.textContent !== qualityHint) qualityHintEl.textContent = qualityHint;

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
  const shownTime = dragging ? Number(seekInput.value) : state.currentTime;
  elapsedEl.textContent = formatTime(shownTime);

  if (state.canSeek) {
    seekInput.disabled = false;
    seekInput.max = String(state.duration);
    if (!dragging) {
      seekInput.value = String(Math.min(state.duration, Math.max(0, state.currentTime)));
    }
    const value = Number(seekInput.value);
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

  announce(state, track, label);
  if ((focusWasInNotice && notice.hidden) || (nextWasFocused && nextButton.disabled)) {
    playButton.focus({ preventScroll: true });
  }
  updateMediaSession(state, track);
}

function onSeekInput() {
  if (seekInput.disabled) return;
  const value = Number(seekInput.value);
  if (Number.isFinite(value)) player.seek(value);
}

seekInput.addEventListener('pointerdown', () => {
  dragging = true;
  seekPointerChanged = false;
});
const endDrag = () => {
  if (!dragging) return;
  dragging = false;
  render(player.getState());
};
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
window.addEventListener('blur', endDrag);
seekInput.addEventListener('input', () => {
  seekPointerChanged = true;
  onSeekInput();
});
seekInput.addEventListener('change', onSeekInput);
seekInput.addEventListener('click', (event) => {
  if (seekInput.disabled || seekPointerChanged) return;
  const state = player.getState();
  if (!state.canSeek || !state.duration) return;
  const rect = seekInput.getBoundingClientRect();
  if (rect.width <= 0) return;
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  player.seek(ratio * state.duration);
});
seekInput.addEventListener('keydown', (event) => {
  if (seekInput.disabled) return;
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
  player.seek(target);
});

playButton.addEventListener('click', () => player.toggle());
prevButton.addEventListener('click', () => player.previous());
nextButton.addEventListener('click', () => player.next());
retryButton.addEventListener('click', () => player.retry());
restartButton.addEventListener('click', () => player.playTrack(0));

tracklist.addEventListener('click', (event) => {
  const row = event.target.closest('[data-track-index]');
  if (!row) return;
  player.activateTrack(Number(row.dataset.trackIndex));
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') player.sync();
});
window.addEventListener('pageshow', () => player.sync());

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

const observeTransportHeight = () => {
  const height = Math.ceil(transport.getBoundingClientRect().height);
  if (height > 0) {
    document.documentElement.style.setProperty('--transport-height', `${height}px`);
  }
};
if ('ResizeObserver' in window) {
  new ResizeObserver(observeTransportHeight).observe(transport);
} else {
  window.addEventListener('resize', observeTransportHeight);
}
observeTransportHeight();

render(player.getState());
