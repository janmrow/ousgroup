function finiteDuration(audio) {
  const value = audio.duration;
  return Number.isFinite(value) && value > 0 ? value : null;
}

function mediaErrorText(mediaError) {
  switch (mediaError?.code) {
    case 1:
      return 'Wczytywanie utworu zostało przerwane. Spróbuj ponownie.';
    case 2:
      return 'Błąd sieci: nie udało się pobrać utworu. Spróbuj ponownie.';
    case 3:
      return 'Nie udało się zdekodować utworu. Spróbuj ponownie.';
    case 4:
      return 'Nie udało się wczytać pliku utworu. Spróbuj ponownie lub wybierz inny.';
    default:
      return 'Nie udało się odtworzyć utworu. Spróbuj ponownie lub wybierz inny.';
  }
}

const MIME = {
  opus: 'audio/ogg; codecs="opus"',
  flac: 'audio/flac',
  mp3: 'audio/mpeg',
};

const normalizeQuality = (value) => (value === 'bezstratna' ? 'bezstratna' : 'wysoka');

function canPlay(audio, format) {
  try {
    return typeof audio.canPlayType === 'function' && audio.canPlayType(MIME[format]) !== '';
  } catch {
    return false;
  }
}

function trackSource(track, format) {
  const sources = track.sources ?? track;
  if (format === 'mp3') return sources.mp3 ?? track.src;
  return sources[format];
}

const isCodecError = (mediaError) => mediaError?.code === 3 || mediaError?.code === 4;

export function createPlayer({
  audio,
  tracks,
  onChange = () => {},
  quality: initialQuality,
}) {
  let selectedIndex = 0;
  let status = 'idle';
  let quality = normalizeQuality(initialQuality);
  let loadedQuality = null;
  let loadedFormat = null;
  let error = null;
  let currentTime = 0;
  let duration = null;
  let loaded = false;
  let loadedIndex = -1;
  let wantsPlay = false;
  let started = false;
  let attempt = 0;
  let switching = false;
  let destroyed = false;

  const snapshot = () => ({
    selectedIndex,
    status,
    currentTime,
    duration,
    canSeek: duration !== null && loaded && status !== 'error' && status !== 'idle',
    canNext: selectedIndex < tracks.length - 1,
    error,
    quality,
    loadedQuality,
    actualFormat: loadedFormat,
  });

  const chooseFormat = (track) => {
    const preferred = quality === 'bezstratna' ? 'flac' : 'opus';
    return canPlay(audio, preferred) && trackSource(track, preferred) ? preferred : 'mp3';
  };

  const canFallbackToMp3 = () =>
    loaded &&
    loadedFormat !== null &&
    loadedFormat !== 'mp3' &&
    !started &&
    canPlay(audio, 'mp3');

  const reconcileNativePlayback = () => {
    if (
      (Number.isFinite(audio.currentTime) && audio.currentTime > 0) ||
      (audio.played?.length ?? 0) > 0
    ) {
      started = true;
    }
    if (status === 'paused' && !audio.paused) {
      wantsPlay = true;
      started = true;
      status = 'playing';
      error = null;
    }
  };

  const emit = () => {
    if (!destroyed) onChange(snapshot());
  };

  const syncTiming = () => {
    if (Number.isFinite(audio.currentTime) && audio.currentTime >= 0) {
      currentTime = audio.currentTime;
    }
    duration = finiteDuration(audio);
  };

  const handlePlayFailure = (token, failure) => {
    if (destroyed || token !== attempt || !wantsPlay) return;
    reconcileNativePlayback();
    if (
      failure?.name === 'NotSupportedError' &&
      (!audio.error || isCodecError(audio.error)) &&
      canFallbackToMp3()
    ) {
      switchToMp3(true);
      return;
    }
    wantsPlay = false;
    if (failure?.name === 'NotAllowedError') {
      status = 'blocked';
      error = 'Przeglądarka zablokowała odtwarzanie. Dotknij przycisku odtwarzania, aby kontynuować.';
    } else if (failure?.name === 'AbortError') {
      status = 'error';
      error = 'Odtwarzanie zostało przerwane. Spróbuj ponownie.';
    } else {
      status = 'error';
      error = 'Nie udało się rozpocząć odtwarzania. Spróbuj ponownie lub wybierz inny utwór.';
    }
    emit();
  };

  const beginPlayback = () => {
    if (destroyed) return;
    if (!loaded || loadedIndex !== selectedIndex) {
      loadTrack(selectedIndex, true);
      return;
    }
    attempt += 1;
    const token = attempt;
    wantsPlay = true;
    error = null;
    status = 'loading';
    syncTiming();
    emit();
    let promise;
    try {
      promise = audio.play();
    } catch (failure) {
      handlePlayFailure(token, failure);
      return;
    }
    Promise.resolve(promise).then(
      () => {
        if (destroyed || token !== attempt || !wantsPlay) return;
        syncTiming();
        if (audio.paused) {
          wantsPlay = false;
          status = 'paused';
        } else {
          started = true;
          status = 'playing';
        }
        error = null;
        emit();
      },
      (failure) => handlePlayFailure(token, failure),
    );
  };

  const loadSource = (index, format) => {
    const source = trackSource(tracks[index], format);
    loaded = true;
    loadedIndex = index;
    loadedFormat = format;
    started = false;
    currentTime = 0;
    duration = null;
    switching = true;
    try {
      if (!source) throw new Error('missing source');
      audio.src = source;
      audio.load();
    } catch (failure) {
      switching = false;
      attempt += 1;
      wantsPlay = false;
      status = 'error';
      error = 'Nie udało się wczytać utworu. Spróbuj ponownie lub wybierz inny.';
      emit();
      return false;
    }
    switching = false;
    return true;
  };

  const switchToMp3 = (autoplay) => {
    if (destroyed || loadedFormat === 'mp3' || !canFallbackToMp3()) return false;
    attempt += 1;
    wantsPlay = false;
    error = null;
    currentTime = 0;
    duration = null;
    status = autoplay ? 'loading' : 'paused';
    if (!loadSource(loadedIndex, 'mp3')) return false;
    if (autoplay) {
      beginPlayback();
    } else {
      emit();
    }
    return true;
  };

  const loadTrack = (index, autoplay) => {
    if (destroyed || index < 0 || index >= tracks.length) return;
    attempt += 1;
    wantsPlay = false;
    selectedIndex = index;
    loadedQuality = quality;
    error = null;
    currentTime = 0;
    duration = null;
    status = autoplay ? 'loading' : 'paused';
    if (!loadSource(index, chooseFormat(tracks[index]))) return;
    if (autoplay) {
      beginPlayback();
    } else {
      emit();
    }
  };

  const onLoadedMetadata = () => {
    if (destroyed) return;
    syncTiming();
    emit();
  };

  const onTimeUpdate = () => {
    if (destroyed) return;
    syncTiming();
    emit();
  };

  const onPlaying = () => {
    if (destroyed || switching || !wantsPlay) return;
    started = true;
    syncTiming();
    status = 'playing';
    error = null;
    emit();
  };

  const onWaiting = () => {
    if (destroyed || switching || !wantsPlay) return;
    if (status === 'playing') {
      status = 'buffering';
      emit();
    }
  };

  const onPause = () => {
    if (destroyed || switching || audio.ended) return;
    // Pause during a source load is handled explicitly by pause(); ignore load-generated pause events.
    if (status !== 'playing' && status !== 'buffering') return;
    wantsPlay = false;
    attempt += 1;
    status = 'paused';
    emit();
  };

  const onEnded = () => {
    if (destroyed || switching) return;
    if (status !== 'playing' && status !== 'buffering') return;
    if (audio.ended === false) return;
    syncTiming();
    attempt += 1;
    wantsPlay = false;
    if (selectedIndex < tracks.length - 1) {
      loadTrack(selectedIndex + 1, true);
      return;
    }
    status = 'ended';
    error = null;
    emit();
  };

  const handleMediaError = (mediaError) => {
    if (destroyed || switching || !mediaError) return;
    reconcileNativePlayback();
    if (isCodecError(mediaError) && canFallbackToMp3()) {
      switchToMp3(wantsPlay);
      return;
    }
    attempt += 1;
    wantsPlay = false;
    status = 'error';
    error = mediaErrorText(mediaError);
    emit();
  };

  const onSeeked = () => {
    if (destroyed) return;
    syncTiming();
    emit();
  };

  const listeners = {
    loadedmetadata: onLoadedMetadata,
    durationchange: onLoadedMetadata,
    timeupdate: onTimeUpdate,
    playing: onPlaying,
    waiting: onWaiting,
    pause: onPause,
    ended: onEnded,
    error: () => handleMediaError(audio.error),
    seeked: onSeeked,
  };
  for (const [type, listener] of Object.entries(listeners)) {
    audio.addEventListener(type, listener);
  }

  function playTrack(index) {
    if (destroyed || index < 0 || index >= tracks.length) return;
    loadTrack(index, true);
  }

  function play() {
    if (destroyed) return;
    if (status === 'ended') {
      playTrack(0);
      return;
    }
    if (status === 'error') {
      retry();
      return;
    }
    if (status === 'playing' || status === 'loading' || status === 'buffering') return;
    if (!loaded || loadedIndex !== selectedIndex) {
      loadTrack(selectedIndex, true);
      return;
    }
    beginPlayback();
  }

  function pause() {
    if (destroyed) return;
    if (status !== 'playing' && status !== 'loading' && status !== 'buffering') return;
    attempt += 1;
    wantsPlay = false;
    if (Number.isFinite(audio.currentTime) && audio.currentTime >= 0) {
      currentTime = audio.currentTime;
    }
    status = 'paused';
    error = null;
    emit();
    audio.pause();
  }

  function toggle() {
    if (destroyed) return;
    if (status === 'playing' || status === 'loading' || status === 'buffering') {
      pause();
    } else if (status === 'ended') {
      playTrack(0);
    } else if (status === 'error') {
      retry();
    } else {
      play();
    }
  }

  function activateTrack(index) {
    if (destroyed || index < 0 || index >= tracks.length) return;
    if (status === 'ended') {
      playTrack(index);
    } else if (index === selectedIndex) {
      toggle();
    } else {
      playTrack(index);
    }
  }

  function next() {
    if (destroyed) return;
    if (selectedIndex >= tracks.length - 1) return;
    const autoplay = status === 'playing' || status === 'loading' || status === 'buffering';
    if (!loaded && status === 'idle') {
      selectedIndex += 1;
      error = null;
      currentTime = 0;
      duration = null;
      emit();
      return;
    }
    loadTrack(selectedIndex + 1, autoplay);
  }

  function previous() {
    if (destroyed) return;
    const time = Number.isFinite(audio.currentTime) ? audio.currentTime : currentTime;
    if (loaded && time >= 3) {
      audio.currentTime = 0;
      currentTime = 0;
      if (status === 'ended') {
        status = 'paused';
        wantsPlay = false;
      }
      emit();
      return;
    }
    if (selectedIndex === 0) {
      if (loaded) {
        audio.currentTime = 0;
        currentTime = 0;
        if (status === 'ended') {
          status = 'paused';
          wantsPlay = false;
        }
        emit();
      }
      return;
    }
    const autoplay = status === 'playing' || status === 'loading' || status === 'buffering';
    if (!loaded && status === 'idle') {
      selectedIndex -= 1;
      error = null;
      currentTime = 0;
      duration = null;
      emit();
      return;
    }
    loadTrack(selectedIndex - 1, autoplay);
  }

  function seek(seconds) {
    if (destroyed || !Number.isFinite(seconds)) return;
    const mediaDuration = finiteDuration(audio);
    if (mediaDuration === null) return;
    const target = Math.min(mediaDuration, Math.max(0, seconds));
    const current = Number.isFinite(audio.currentTime) ? audio.currentTime : currentTime;
    if (Math.abs(target - current) < 0.25) return;
    try {
      audio.currentTime = target;
    } catch {
      return;
    }
    currentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : target;
    duration = mediaDuration;
    if (status === 'ended') {
      status = 'paused';
      wantsPlay = false;
    }
    emit();
  }

  function setQuality(next) {
    if (destroyed) return;
    const normalized = normalizeQuality(next);
    if (normalized === quality) return;
    quality = normalized;
    emit();
  }

  function retry() {
    if (destroyed) return;
    if (status === 'blocked') {
      beginPlayback();
      return;
    }
    if (status === 'error') {
      loadTrack(selectedIndex, true);
      return;
    }
    if (status === 'paused' || status === 'idle') {
      play();
    }
  }

  function sync() {
    if (destroyed) return;
    syncTiming();
    if (audio.error) {
      handleMediaError(audio.error);
      return;
    }
    if (audio.ended && (status === 'playing' || status === 'buffering')) {
      onEnded();
      return;
    }
    if (status === 'playing' && audio.paused) {
      wantsPlay = false;
      status = 'paused';
    }
    reconcileNativePlayback();
    emit();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    attempt += 1;
    wantsPlay = false;
    for (const [type, listener] of Object.entries(listeners)) {
      audio.removeEventListener(type, listener);
    }
  }

  return {
    play,
    pause,
    toggle,
    playTrack,
    activateTrack,
    next,
    previous,
    seek,
    retry,
    setQuality,
    sync,
    getState: snapshot,
    destroy,
  };
}
