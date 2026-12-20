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
    this.loadCalls = 0;
    this.srcHistory = [];
    // Default = a browser with only MP3: existing MP3-primary tests stay valid.
    this.canPlayTypeResults = {
      'audio/ogg; codecs="opus"': '',
      'audio/flac': '',
      'audio/mpeg': 'probably',
    };
  }

  get currentTime() {
    return this._currentTime;
  }

  set currentTime(value) {
    this._currentTime = value;
    this.seekWrites.push(value);
  }

  canPlayType(mime) {
    return this.canPlayTypeResults[mime] ?? '';
  }

  // support('opus'|'flac'|'mp3', '' | 'maybe' | 'probably') — the format
  // names player.js uses; no alias probing.
  support(format, result) {
    const mime = {
      opus: 'audio/ogg; codecs="opus"',
      flac: 'audio/flac',
      mp3: 'audio/mpeg',
    }[format];
    if (mime) this.canPlayTypeResults[mime] = result;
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

  failMedia(code = 4) {
    this.error = { code, message: 'media error' };
    this.paused = true;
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
