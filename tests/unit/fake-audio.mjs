// Minimal fake HTMLMediaElement: the full surface from the player.js contract
// plus controlled play() promises (auto, or resolved/rejected manually).
// `seekWrites` records JS assignments to currentTime (player.seek()/previous());
// simulated native playback (advanceTime/finishTrack) and source-load resets
// below use the backing field directly and are not recorded as seeks.
export class FakeAudio extends EventTarget {
  constructor() {
    super();
    this._src = '';
    this._currentTime = 0;
    this.seekWrites = [];
    this.duration = NaN;
    this.paused = true;
    this.ended = false;
    this.error = null;
    this.volume = 1;
    this.muted = false;
    this.autoResolve = true;
    this.playRequests = [];
    this.playCalls = 0;
    this.pauseCalls = 0;
    this.loadCalls = 0;
    this.srcHistory = [];
    this.removedAttributes = [];
    this._attributes = new Map();
    // No canPlayType()/support() probing: the player has one canonical
    // source per track and must never probe or select a format. If it
    // regresses to probing, these tests fail instead of silently passing
    // through a fake capability matrix.
  }

  get currentTime() {
    return this._currentTime;
  }

  set currentTime(value) {
    this._currentTime = value;
    this.seekWrites.push(value);
  }

  get src() {
    return this._src;
  }

  get currentSrc() {
    return this._src;
  }

  // Like a real element: a new src resets position, duration and error.
  set src(value) {
    this._src = value;
    if (value) this.srcHistory.push(value);
    this._currentTime = 0;
    this.duration = NaN;
    this.paused = true;
    this.ended = false;
    this.error = null;
  }

  // Attribute surface used by album switching (player.selectAlbum clears the
  // old source with removeAttribute('src') + load()). Clearing `src` must
  // empty src/currentSrc without recording a new source load in srcHistory;
  // the following load() then resets timing/paused/error like a real element
  // with no source. Other attributes are tracked for completeness.
  getAttribute(name) {
    if (name === 'src') return this._src === '' ? null : this._src;
    return this._attributes.has(name) ? this._attributes.get(name) : null;
  }

  hasAttribute(name) {
    if (name === 'src') return this._src !== '';
    return this._attributes.has(name);
  }

  setAttribute(name, value) {
    if (name === 'src') {
      this.src = String(value);
      return;
    }
    this._attributes.set(name, String(value));
  }

  removeAttribute(name) {
    this.removedAttributes.push(name);
    if (name === 'src') {
      this._src = '';
      this._currentTime = 0;
      this.duration = NaN;
      this.paused = true;
      this.ended = false;
      this.error = null;
      return;
    }
    this._attributes.delete(name);
  }

  emit(type) {
    this.dispatchEvent(new Event(type));
  }

  play() {
    this.playCalls += 1;
    const srcAtCall = this._src;
    let request;
    const promise = new Promise((resolve, reject) => {
      request = {
        src: srcAtCall,
        settled: false,
        resolve: () => {
          if (request.settled) return;
          request.settled = true;
          if (this._src === srcAtCall) {
            this.paused = false;
            this.ended = false;
            this.error = null;
            this.emit('play');
            this.emit('playing');
          }
          resolve();
        },
        reject: (error) => {
          if (request.settled) return;
          request.settled = true;
          reject(error);
        },
      };
    });
    this.playRequests.push(request);
    if (this.autoResolve) queueMicrotask(() => request.resolve());
    return promise;
  }

  pause() {
    this.pauseCalls += 1;
    this.paused = true;
    this.emit('pause');
  }

  load() {
    this.loadCalls += 1;
    this.paused = true;
    this.ended = false;
    this.error = null;
    this._currentTime = 0;
    this.duration = NaN;
    this.emit('emptied');
  }

  finishLoading(duration) {
    this.duration = duration;
    this.emit('loadedmetadata');
    this.emit('canplay');
  }

  advanceTime(seconds) {
    this._currentTime = seconds;
    this.emit('timeupdate');
  }

  stall() {
    this.emit('waiting');
  }

  finishTrack() {
    if (Number.isFinite(this.duration)) this._currentTime = this.duration;
    this.ended = true;
    this.paused = true;
    this.emit('ended');
  }

  // Chromium pauses itself on a media error; Firefox 151 can leave
  // paused === false. keepPlaying models the latter so player tests can
  // prove the player pauses the element itself on error/blocked.
  failMedia(code = 4, { keepPlaying = false } = {}) {
    this.error = { code, message: 'media error' };
    if (!keepPlaying) this.paused = true;
    this.emit('error');
  }

  unsettledPlays() {
    return this.playRequests.filter((request) => !request.settled);
  }

  lastUnsettledPlay() {
    const pending = this.unsettledPlays();
    return pending[pending.length - 1];
  }
}
