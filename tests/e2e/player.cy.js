// E2E on real audio files: no stubbing of play()/pause().
// The only network stubs (404) concern only the file-error/fallback tests.
// Opus/FLAC-primary tests assert canPlayType first and then demand the exact
// primary extension, so an unintended MP3 fallback cannot satisfy them.
// Track-navigation tests accept the MP3 compatibility fallback: that
// compatibility is the behaviour under test there.

const TITLES = [
  'Parabola Lotu',
  '3Bit',
  'Szpony',
  'Tora! Tora!',
  'Ale Szczerze...',
  'Pozytywka',
  'Mój Taniec',
  'X-Razy',
  'Środki Masowego Peklażu',
  'Hypnotic-Tattoo (Bonus Track)',
];

let failSecondTrack = false;
let failFlac = false;

function accessibleName($el) {
  const el = $el.get(0);
  const label = el.labels && el.labels[0] ? el.labels[0].textContent : '';
  return (el.getAttribute('aria-label') || label || el.textContent || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function expectControlName(selector, expected) {
  cy.get(selector).should(($el) => {
    expect(accessibleName($el), selector).to.eq(expected);
  });
}

function clickTrack(index) {
  cy.get(`[data-track-index="${index}"]`).click();
}

function expectPlayingAudio(srcPart) {
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('paused'), 'paused').to.eq(false);
    const currentSrc = $audio.prop('currentSrc');
    if (srcPart instanceof RegExp) expect(currentSrc, 'currentSrc').to.match(srcPart);
    else expect(currentSrc, 'currentSrc').to.include(srcPart);
  });
}

function expectPausedAudio(srcPart) {
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('paused'), 'paused').to.eq(true);
    const currentSrc = $audio.prop('currentSrc');
    if (srcPart instanceof RegExp) expect(currentSrc, 'currentSrc').to.match(srcPart);
    else expect(currentSrc, 'currentSrc').to.include(srcPart);
  });
}

// --- Quality control: one native radio group (Wysoka / Bezstratna). --------
// The radios may be visually hidden behind their segment labels, so select
// via the associated <label> (native activation) instead of Cypress's
// visibility-gated check/click on the input itself.
function qualityInput(value) {
  return `input[name="quality"][value="${value}"]`;
}

function selectQuality(label) {
  const value = label === 'Bezstratna' ? 'bezstratna' : 'wysoka';
  cy.get(qualityInput(value)).then(($input) => {
    const input = $input.get(0);
    const lab = input.labels && input.labels[0];
    if (lab) lab.click();
    else input.click();
  });
  cy.get(qualityInput(value)).should('be.checked');
}

function expectQuality(value) {
  cy.get(qualityInput(value)).should('be.checked');
  const other = value === 'wysoka' ? 'bezstratna' : 'wysoka';
  cy.get(qualityInput(other)).should('not.be.checked');
}

// Hint wording may be shortened by the toggle UI; pin the meaning, not the
// exact sentence: the estimate for an idle preference, the loaded format
// while a change is pending, and MP3 compatibility for the fallback.
function expectHintIncludes(...parts) {
  cy.get('[data-quality-hint]').should(($hint) => {
    const text = $hint.text().replace(/\s+/g, ' ').trim();
    for (const part of parts) expect(text, `quality hint: ${text}`).to.include(part);
  });
}

function expectHintPending(format) {
  cy.get('[data-quality-hint]').should(($hint) => {
    const text = $hint.text().replace(/\s+/g, ' ').trim();
    expect(text, `pending hint: ${text}`).to.include(format);
    expect(text, `pending hint: ${text}`).to.include('następnego utworu');
  });
}

function expectFallbackHint() {
  cy.get('[data-quality-hint]').should(($hint) => {
    const text = $hint.text().replace(/\s+/g, ' ').trim();
    expect(text, `fallback hint: ${text}`).to.include('MP3');
    expect(text, `fallback hint: ${text}`).to.include('Tryb zgodności');
    expect(text, 'MP3 fallback must never be presented as FLAC/lossless').to.not.include('FLAC');
  });
}

// Precondition for the exact-primary tests: fail loudly (not via an MP3
// fallback) when this browser cannot play the primary format at all.
function expectCanPlay(mime) {
  cy.window().then((win) => {
    expect(
      win.document.createElement('audio').canPlayType(mime),
      `precondition: canPlayType ${mime}`,
    ).to.not.eq('');
  });
}

function seekNearEnd() {
  cy.get('#audio')
    .should(($audio) => {
      const duration = $audio.prop('duration');
      expect(Number.isFinite(duration) && duration > 1, 'finite duration').to.eq(true);
    })
    .then(($audio) => {
      const el = $audio.get(0);
      el.currentTime = Math.max(0, el.duration - 0.25);
    });
}

// --- Seek-write instrumentation ---------------------------------------------
// Wrap the real element's currentTime setter so every JS media seek the app
// performs is recorded. Native playback progression does not go through the
// setter, so this counts app seek writes only — the redundant-write defect
// (62, 62 for one tap) is invisible to a final slider-value assertion.
function instrumentSeeks() {
  cy.window().then((win) => {
    const audio = win.document.querySelector('#audio');
    if (audio.__seekWrites) return;
    const desc = Object.getOwnPropertyDescriptor(win.HTMLMediaElement.prototype, 'currentTime');
    expect(desc && typeof desc.set, 'currentTime setter on HTMLMediaElement').to.eq('function');
    const writes = [];
    Object.defineProperty(audio, 'currentTime', {
      configurable: true,
      enumerable: desc.enumerable,
      get() {
        return desc.get.call(this);
      },
      set(value) {
        writes.push(value);
        desc.set.call(this, value);
      },
    });
    audio.__seekWrites = writes;
  });
}

function clearSeekWrites() {
  cy.get('#audio').then(($audio) => {
    const writes = $audio.get(0).__seekWrites;
    expect(writes, 'seek instrumentation installed').to.be.an('array');
    writes.length = 0;
  });
}

function expectSeekWrites(expected) {
  cy.get('#audio').should(($audio) => {
    const writes = $audio.get(0).__seekWrites;
    expect(writes, 'media currentTime writes').to.have.length(expected.length);
    expected.forEach((value, index) => {
      expect(writes[index], `seek write[${index}]`).to.be.closeTo(value, 0.6);
    });
  });
}

function expectNoSeekTo(values) {
  cy.get('#audio').should(($audio) => {
    const writes = $audio.get(0).__seekWrites || [];
    for (const value of values) {
      expect(writes.some((write) => Math.abs(write - value) < 0.6), `no seek to ${value}`).to.eq(false);
    }
  });
}

function formatClock(seconds) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

// Synthetic pointer-drag preview: pointerdown, then value+input per step
// (no release yet). Synthetic events omit native range defaults, and
// trusted-pointer behaviour is verified separately (CDP), not here.
function dispatchSeekPreview(values) {
  cy.get('[data-seek]').then(($seek) => {
    const el = $seek.get(0);
    const win = el.ownerDocument.defaultView;
    const audio = el.ownerDocument.querySelector('#audio');
    const duration = audio.duration;
    // A value may be (audio) => seconds, resolved here at dispatch time —
    // never in the synchronous test body, before queued commands have run
    // and the duration is known (e.g. the near-end target).
    const resolvedValues = values.map((value) => (typeof value === 'function' ? value(audio) : value));
    const xFor = (seconds) => {
      const rect = el.getBoundingClientRect();
      const ratio = Number.isFinite(duration) && duration > 0 ? Math.min(1, seconds / duration) : 0;
      return rect.left + rect.width * ratio;
    };
    const pointer = (type, seconds, buttons) =>
      el.dispatchEvent(
        new win.PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 7,
          isPrimary: true,
          pointerType: 'mouse',
          button: 0,
          buttons,
          clientX: xFor(seconds),
          clientY: el.getBoundingClientRect().top + 5,
        }),
      );
    pointer('pointerdown', resolvedValues[0], 1);
    for (const value of resolvedValues) {
      el.value = String(value);
      el.dispatchEvent(new win.Event('input', { bubbles: true }));
      pointer('pointermove', value, 1);
    }
  });
}

// Release completing a preview: pointerup, then change at the same final
// target, in native order. A correct player commits exactly once across
// both. No click is dispatched: a synthetic click must not be able to
// commit via coordinates, so the write asserted by callers can only have
// come from the pointerup/change path.
function finishSeekGesture() {
  cy.get('[data-seek]').then(($seek) => {
    const el = $seek.get(0);
    const win = el.ownerDocument.defaultView;
    const duration = el.ownerDocument.querySelector('#audio').duration;
    const rect = el.getBoundingClientRect();
    const target = Number(el.value);
    const ratio =
      Number.isFinite(duration) && duration > 0 ? Math.min(1, Math.max(0, target / duration)) : 0;
    const clientX = rect.left + rect.width * ratio;
    const clientY = rect.top + 5;
    el.dispatchEvent(
      new win.PointerEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        isPrimary: true,
        pointerType: 'mouse',
        button: 0,
        buttons: 0,
        clientX,
        clientY,
      }),
    );
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  });
}

function completeSeekTo(seconds) {
  dispatchSeekPreview([seconds]);
  finishSeekGesture();
}

// Bare synthetic click at the far right of the range: coordinates only —
// no value change, no input/change, no pointerdown. This is what a
// Cypress .click('right') delivers. With the coordinate-click fallback
// removed it must write nothing; the positive commit path is value +
// input + change (assistiveSeekTo below).
function dispatchBareSyntheticClick() {
  cy.get('[data-seek]').then(($seek) => {
    const el = $seek.get(0);
    const win = el.ownerDocument.defaultView;
    const rect = el.getBoundingClientRect();
    el.dispatchEvent(
      new win.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width * 0.9,
        clientY: rect.top + 5,
      }),
    );
  });
}

// Assistive/scripted adjustment: value + input + change with NO
// pointerdown and NO click. A function value is resolved against the
// live audio element at dispatch time (see dispatchSeekPreview), so
// duration-relative targets stay correct inside the command queue.
function assistiveSeekTo(seconds) {
  cy.get('[data-seek]').then(($seek) => {
    const el = $seek.get(0);
    const win = el.ownerDocument.defaultView;
    const audio = el.ownerDocument.querySelector('#audio');
    const target = typeof seconds === 'function' ? seconds(audio) : seconds;
    el.value = String(target);
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  });
}

// expectPlayingAudio resolves as soon as paused === false, often at
// currentTime 0 and before loadedmetadata has enabled the seek range
// (max still the placeholder 1). Pausing or previewing at that instant
// freezes at 0 / clamps every preview value to 1. Wait for real progress
// and a usable range first; callers keep their own >0.5s assertions.
function expectSeekReady() {
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('paused'), 'playing').to.eq(false);
    expect($audio.prop('currentTime'), 'actual playback progress').to.be.gt(0.5);
    const duration = $audio.prop('duration');
    expect(Number.isFinite(duration) && duration > 1, 'finite duration').to.eq(true);
  });
  cy.get('[data-seek]').should('not.be.disabled');
  cy.get('[data-seek]').should(($seek) => {
    expect(Number($seek.prop('max')), 'seek max is the finite duration, not placeholder 1').to.be.gt(1);
  });
}

function pauseAfterProgress() {
  expectSeekReady();
  cy.get('[data-play-toggle]').click();
}

// --- Background Space ---------------------------------------------------------
// Full press (keydown+keyup) dispatched on <body>, so keydown- and
// keyup-based handlers are both exercised exactly once per press.
function pressBackgroundSpace(init = {}, presetPrevented = false) {
  cy.get('body').then(($body) => {
    const body = $body.get(0);
    const win = body.ownerDocument.defaultView;
    for (const type of ['keydown', 'keyup']) {
      const event = new win.KeyboardEvent(type, {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true,
        ...init,
      });
      if (presetPrevented) event.preventDefault();
      body.dispatchEvent(event);
    }
  });
}

function heldBackgroundSpace() {
  cy.get('body').then(($body) => {
    const body = $body.get(0);
    const win = body.ownerDocument.defaultView;
    const fire = (type, eventInit) =>
      body.dispatchEvent(
        new win.KeyboardEvent(type, {
          key: ' ',
          code: 'Space',
          bubbles: true,
          cancelable: true,
          ...eventInit,
        }),
      );
    fire('keydown', {});
    fire('keydown', { repeat: true });
    fire('keyup', {});
  });
}

function blurActiveElement() {
  cy.window().then((win) => {
    if (win.document.activeElement) win.document.activeElement.blur();
  });
}

describe('album player Tech – 19:22', () => {
  beforeEach(() => {
    failSecondTrack = false;
    failFlac = false;
    cy.intercept('GET', '**/audio/**', (req) => {
      // A track is only "file error" when BOTH its primary and its MP3
      // fallback fail; failing one extension alone must trigger fallback.
      const failSecond = failSecondTrack && /\/02\.(mp3|ogg|flac)(\?|$)/.test(req.url);
      const failFlacRequest = failFlac && /\.flac(\?|$)/.test(req.url);
      if (failSecond || failFlacRequest) {
        req.reply({ statusCode: 404, body: 'Not Found' });
        return;
      }
      req.continue();
    }).as('media');
    cy.visit('/ousgroup/');
  });

  it('start: zero audio requests before intent, src unset, full list and credits', () => {
    cy.location('pathname').should('eq', '/ousgroup/');
    cy.get('@media.all').should('have.length', 0);

    cy.get('#audio').should(($audio) => {
      expect($audio.attr('preload'), 'preload').to.eq('none');
      expect($audio.attr('src'), 'no src attribute').to.not.exist;
      expect($audio.prop('currentSrc'), 'currentSrc').to.eq('');
      expect($audio.prop('paused'), 'paused').to.eq(true);
    });

    cy.get('body').should('contain', '19:22');
    cy.get('.album-name').should('have.text', '19:22');
    cy.get('.album-meta').should(($meta) => {
      const text = $meta.text().replace(/\s+/g, ' ').trim();
      expect(text, 'album meta').to.include('OusGroup');
      expect(text, 'album meta').to.include('2026');
      expect(text, 'album meta').to.include('10 utworów');
      expect(text, 'album meta').to.include('37 min');
      expect(text, 'album meta must not show the m:ss album total').to.not.include('36:56');
      expect(text, 'album meta uses rounded minutes').to.not.match(/\d+:\d{2}/);
    });
    cy.get('link[rel="icon"]').should(($link) => {
      const href = $link.attr('href') || '';
      expect(href, 'favicon href is relative').to.not.match(/^(\/|https?:)/);
      expect(href, 'favicon href is an SVG').to.match(/\.svg$/);
      expect($link.prop('href'), 'favicon resolves under /ousgroup/').to.match(/\/ousgroup\/[^/]+\.svg$/);
    });
    cy.get('ol [data-track-index]').should('have.length', 10);
    TITLES.forEach((title, index) => {
      cy.get(`[data-track-index="${index}"]`).should(($row) => {
        expect($row.prop('tagName'), 'tag button').to.eq('BUTTON');
        expect($row.text(), 'title').to.include(title);
        expect($row.text(), 'visible time').to.match(/\d+:\d{2}/);
      });
    });

    cy.get('[data-track-index="0"]').should('have.attr', 'aria-current', 'true');
    cy.get('[data-credits]').should(($credits) => {
      const text = $credits.text();
      expect(text).to.match(/Mix\s*&\s*Master/);
      expect(text).to.include('Michos');
      expect(text).to.include('Hugiz');
      expect(text).to.include('Tech');
    });
    cy.get('[data-status]').should('exist');

    expectControlName('[data-play-toggle]', 'Odtwórz');
    expectControlName('[data-prev]', 'Poprzedni utwór');
    expectControlName('[data-next]', 'Następny utwór');
    expectControlName('[data-seek]', 'Pozycja utworu');
    cy.get('[data-next]').should('not.be.disabled');
    cy.get('[data-seek]').should('be.disabled');
  });

  it('first keyboard play plays the default Wysoka format (Opus in Electron); pause keeps position, resume continues', () => {
    // Environment precondition: without native Opus this test cannot
    // distinguish "default Wysoka" from an MP3-only player.
    expectCanPlay('audio/ogg; codecs="opus"');
    cy.get('[data-play-toggle]').focus().type('{enter}');

    // Exact primary: an unintended MP3 fallback must not satisfy this test.
    // Actual time progression is asserted below.
    expectPlayingAudio(/\/audio\/01\.ogg$/);
    cy.get('@media.all').should('have.length.greaterThan', 0);
    expectControlName('[data-play-toggle]', 'Wstrzymaj');

    let atPause = 0;
    let srcAtPause = '';
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'currentTime progress').to.be.gt(0.3);
      atPause = $audio.prop('currentTime');
      srcAtPause = $audio.prop('currentSrc');
    });

    cy.get('[data-play-toggle]').click();
    expectPausedAudio(srcAtPause);
    expectControlName('[data-play-toggle]', 'Wznów');

    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(false);
      expect($audio.prop('currentSrc'), 'currentSrc').to.eq(srcAtPause);
      expect($audio.prop('currentTime'), 'resumed position').to.be.gte(atPause - 0.35);
    });
  });

  it('row click plays the indicated track, clicking the current row pauses/resumes, prev/next switch tracks', () => {
    clickTrack(2);
    expectPlayingAudio(/\/ousgroup\/audio\/03\.(ogg|mp3)/);
    cy.get('[data-track-index="2"]').should('have.attr', 'aria-current', 'true');
    expectControlName('[data-play-toggle]', 'Wstrzymaj');

    clickTrack(2);
    expectPausedAudio(/\/ousgroup\/audio\/03\.(ogg|mp3)/);
    expectControlName('[data-play-toggle]', 'Wznów');

    clickTrack(2);
    expectPlayingAudio(/\/ousgroup\/audio\/03\.(ogg|mp3)/);

    cy.get('[data-next]').click();
    expectPlayingAudio(/\/ousgroup\/audio\/04\.(ogg|mp3)/);
    cy.get('[data-track-index="3"]').should('have.attr', 'aria-current', 'true');

    // Deterministically below the 3 s threshold, regardless of machine speed.
    cy.get('#audio').then(($audio) => {
      $audio.get(0).currentTime = 0.5;
    });
    cy.get('[data-prev]').click();
    expectPlayingAudio(/\/ousgroup\/audio\/03\.(ogg|mp3)/);
    cy.get('[data-track-index="2"]').should('have.attr', 'aria-current', 'true');
  });

  it('natural end advances to the next real track', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);

    seekNearEnd();

    expectPlayingAudio(/\/ousgroup\/audio\/02\.(ogg|mp3)/);
    cy.get('[data-track-index="1"]').should('have.attr', 'aria-current', 'true');
    expectControlName('[data-play-toggle]', 'Wstrzymaj');
    // Re-check the same src: the transition must not add another skip.
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc')).to.match(/\/ousgroup\/audio\/02\.(ogg|mp3)$/);
    });
  });

  it('after the last track the album ends; a row still plays the indicated track, and the main control replays the album from track 01', () => {
    clickTrack(9);
    expectPlayingAudio(/\/ousgroup\/audio\/10\.(ogg|mp3)/);
    cy.get('[data-next]').should('be.disabled');

    seekNearEnd();
    expectControlName('[data-play-toggle]', 'Odtwórz album ponownie');
    expectPausedAudio(/\/ousgroup\/audio\/10\.(ogg|mp3)/);
    cy.get('[data-track-index="9"]').should('have.attr', 'aria-current', 'true');

    clickTrack(2);
    expectPlayingAudio(/\/ousgroup\/audio\/03\.(ogg|mp3)/);
    cy.get('[data-track-index="2"]').should('have.attr', 'aria-current', 'true');

    clickTrack(9);
    expectPlayingAudio(/\/ousgroup\/audio\/10\.(ogg|mp3)/);
    seekNearEnd();
    expectControlName('[data-play-toggle]', 'Odtwórz album ponownie');

    cy.get('[data-play-toggle]').click();
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    cy.get('[data-track-index="0"]').should('have.attr', 'aria-current', 'true');
    expectControlName('[data-play-toggle]', 'Wstrzymaj');
  });

  it('seek from ended on the last track: synthetic pointer preview and commit move to paused on the same track with exactly one write, no advance or error', () => {
    clickTrack(9);
    expectPlayingAudio(/\/ousgroup\/audio\/10\.(ogg|mp3)/);
    seekNearEnd();
    expectControlName('[data-play-toggle]', 'Odtwórz album ponownie');
    expectPausedAudio(/\/ousgroup\/audio\/10\.(ogg|mp3)/);
    cy.get('[data-track-index="9"]').should('have.attr', 'aria-current', 'true');
    cy.get('[data-seek]').should('not.be.disabled');

    let endedSrc = '';
    let endedDuration = 0;
    cy.get('#audio').should(($audio) => {
      endedSrc = $audio.prop('currentSrc');
      endedDuration = $audio.prop('duration');
      expect(Number.isFinite(endedDuration) && endedDuration > 30, 'finite last-track duration').to.eq(true);
      expect($audio.prop('currentTime'), 'at the end before seeking').to.be.gt(endedDuration - 2);
    });
    instrumentSeeks();
    clearSeekWrites();

    // Preview must survive in ended state (not be cleared back to the end
    // position), with no media writes until release.
    dispatchSeekPreview([30]);
    cy.get('[data-elapsed]').should('have.text', '0:30');
    cy.get('[data-seek]').should(($seek) => {
      expect($seek.prop('value'), 'slider shows preview value from ended').to.eq('30');
      expect($seek.attr('aria-valuetext'), 'accessible preview value from ended').to.include('0:30');
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.get(0).__seekWrites, 'no media writes during ended preview').to.have.length(0);
      expect($audio.prop('currentTime'), 'media still at the end during preview').to.be.gt(endedDuration - 2);
    });

    finishSeekGesture();
    expectSeekWrites([30]);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc'), 'same last-track source after seek from ended').to.eq(endedSrc);
      expect($audio.prop('currentTime'), 'committed position from ended').to.be.closeTo(30, 0.6);
      expect($audio.prop('paused'), 'seek from ended leaves playback paused').to.eq(true);
    });
    expectControlName('[data-play-toggle]', 'Wznów');
    cy.get('[data-state-text]').should(($state) => {
      expect($state.text().replace(/\s+/g, ' ').trim(), 'paused on track 10 after seek').to.eq('Pauza · 10/10');
    });
    cy.get('[data-track-index="9"]').should('have.attr', 'aria-current', 'true');
    cy.get('[data-retry]').should('not.be.visible');
    cy.get('[data-seek]').should(($seek) => {
      expect(Number($seek.prop('value')), 'slider reflects the new position').to.be.closeTo(30, 1);
    });
    cy.get('[data-elapsed]').should('have.text', '0:30');
  });

  it('time slider works with keyboard and with scripted range input+change once a finite duration is available', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    cy.get('[data-seek]').should('not.be.disabled');

    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'progress before pause').to.be.gt(0.5);
    });
    cy.get('[data-play-toggle]').click();

    let frozenAtPause = 0;
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(true);
      expect($audio.prop('currentTime'), 'pause position').to.be.gt(0.5);
      frozenAtPause = $audio.prop('currentTime');
    });

    cy.get('[data-seek]')
      .focus()
      .type('{leftarrow}{leftarrow}{leftarrow}{leftarrow}{leftarrow}');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still paused').to.eq(true);
      expect($audio.prop('currentTime'), 'keyboard seek moves back').to.be.lt(frozenAtPause);
    });

    cy.get('[data-seek]').should('not.be.disabled');
    // Scripted adjustment (value + input + change, no pointer/click) —
    // not a mouse tap: Cypress synthetic clicks do not seek natively.
    assistiveSeekTo((audio) => Math.floor(audio.duration * 0.75));
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still paused').to.eq(true);
      expect($audio.prop('currentTime'), 'scripted input+change seek past halfway').to.be.gt($audio.prop('duration') * 0.5);
    });

    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused after resume').to.eq(false);
      expect($audio.prop('currentTime'), 'seek position preserved').to.be.gt(
        $audio.prop('duration') * 0.5,
      );
    });
  });

  it('seek commit via range input+change only (synthetic, no pointer, no click): a bare synthetic click writes nothing, value+input+change commits exactly once and stays paused', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    pauseAfterProgress();
    instrumentSeeks();

    let durationAtSeek = 0;
    let pausedAt = 0;
    let srcAtPause = '';
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(true);
      expect($audio.prop('currentTime'), 'progress before seek').to.be.gt(0.5);
      durationAtSeek = $audio.prop('duration');
      pausedAt = $audio.prop('currentTime');
      srcAtPause = $audio.prop('currentSrc');
      expect(Number.isFinite(durationAtSeek) && durationAtSeek > 1, 'finite duration').to.eq(true);
    });

    // Negative phase: coordinates alone, with no value/input/change, must
    // not seek. This guards against a click-coordinate fallback masking a
    // broken native commit path — that fallback turned exactly this
    // gesture into a media write (and hid duplicate 62,62 writes).
    clearSeekWrites();
    dispatchBareSyntheticClick();
    cy.get('#audio').should(($audio) => {
      expect($audio.get(0).__seekWrites, 'bare synthetic click writes nothing').to.have.length(0);
      expect($audio.prop('currentTime'), 'bare synthetic click does not move position').to.be.closeTo(pausedAt, 0.35);
      expect($audio.prop('currentSrc'), 'same source after bare synthetic click').to.eq(srcAtPause);
      expect($audio.prop('paused'), 'still paused after bare synthetic click').to.eq(true);
    });

    // Positive phase: the actual range commit path — set value, fire
    // input, then change. No pointer events and no click are dispatched,
    // so only the input/change path can produce the write asserted here.
    assistiveSeekTo((audio) => Math.floor(audio.duration * 0.9));
    cy.get('#audio').should(($audio) => {
      const target = Math.floor(durationAtSeek * 0.9);
      const writes = $audio.get(0).__seekWrites;
      expect(writes, 'exactly one media write for one input+change commit').to.have.length(1);
      expect(writes[0], 'commit lands at the set range value').to.be.closeTo(target, 0.6);
      expect($audio.prop('currentTime'), 'media position follows the single write').to.be.closeTo(target, 0.6);
      expect($audio.prop('currentSrc'), 'same source after commit').to.eq(srcAtPause);
      expect($audio.prop('paused'), 'commit while paused stays paused').to.eq(true);
    });
    cy.get('[data-seek]').should(($seek) => {
      expect(Number($seek.prop('value')), 'slider reflects committed position').to.be.closeTo(Math.floor(durationAtSeek * 0.9), 1);
    });
  });

  it('seek drag while playing: inputs only preview (elapsed/fill/aria), media keeps advancing with no writes, release commits exactly once, a rapid second gesture wins', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    expectSeekReady();
    instrumentSeeks();
    clearSeekWrites();

    dispatchSeekPreview([20, 40, 60]);

    // Preview is visible immediately and media timeupdate renders during
    // these retries must not overwrite it or move the media position.
    cy.get('[data-elapsed]').should('have.text', '1:00');
    cy.get('[data-seek]').should(($seek) => {
      expect($seek.prop('value'), 'slider shows preview value').to.eq('60');
      expect($seek.attr('aria-valuetext'), 'accessible preview value').to.include('1:00');
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.get(0).__seekWrites, 'no media writes during preview').to.have.length(0);
      expect($audio.prop('currentTime'), 'playback still at its original advancing position').to.be.lt(20);
      expect($audio.prop('paused'), 'still playing during preview').to.eq(false);
    });

    finishSeekGesture();
    expectSeekWrites([60]);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'playing continues after commit').to.eq(false);
      expect($audio.prop('currentTime'), 'committed position').to.be.gte(59.4);
    });

    // Rapid separate gesture: latest valid target wins, one more write.
    dispatchSeekPreview([30]);
    finishSeekGesture();
    expectSeekWrites([60, 30]);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still playing after second commit').to.eq(false);
      expect($audio.prop('currentTime'), 'latest target wins').to.be.gte(29.4);
      expect($audio.prop('currentTime'), 'latest target wins (upper)').to.be.lt(40);
    });
  });

  it('seek drag cancelled or focus lost while paused: preview discarded, no media writes, actual time and slider restored', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    pauseAfterProgress();
    instrumentSeeks();

    let pausedAt = 0;
    let srcAtPause = '';
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(true);
      expect($audio.prop('currentTime'), 'pause position').to.be.gt(0.5);
      pausedAt = $audio.prop('currentTime');
      srcAtPause = $audio.prop('currentSrc');
    });
    clearSeekWrites();

    dispatchSeekPreview([60]);
    cy.get('[data-elapsed]').should('have.text', '1:00');
    cy.get('#audio').should(($audio) => {
      expect($audio.get(0).__seekWrites, 'no writes before cancel').to.have.length(0);
    });

    cy.get('[data-seek]').then(($seek) => {
      const el = $seek.get(0);
      const win = el.ownerDocument.defaultView;
      el.dispatchEvent(
        new win.PointerEvent('pointercancel', { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: 'mouse' }),
      );
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.get(0).__seekWrites, 'cancel writes nothing').to.have.length(0);
      expect($audio.prop('currentTime'), 'position unchanged after cancel').to.be.closeTo(pausedAt, 0.35);
      expect($audio.prop('currentSrc'), 'same source after cancel').to.eq(srcAtPause);
      expect($audio.prop('paused'), 'still paused after cancel').to.eq(true);
    });
    cy.get('[data-elapsed]').should('have.text', formatClock(pausedAt));
    cy.get('[data-seek]').should(($seek) => {
      expect(Number($seek.prop('value')), 'slider restored to actual time').to.be.closeTo(pausedAt, 1);
    });

    // Focus loss abandons a preview the same way (blur on element or window).
    dispatchSeekPreview([30]);
    cy.get('[data-elapsed]').should('have.text', '0:30');
    cy.get('[data-seek]').then(($seek) => {
      const el = $seek.get(0);
      const win = el.ownerDocument.defaultView;
      el.dispatchEvent(new win.Event('blur'));
      win.dispatchEvent(new win.Event('blur'));
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.get(0).__seekWrites, 'focus-loss writes nothing').to.have.length(0);
      expect($audio.prop('currentTime'), 'position unchanged after focus loss').to.be.closeTo(pausedAt, 0.35);
    });
    cy.get('[data-elapsed]').should('have.text', formatClock(pausedAt));
  });

  it('seek after a cancelled or blurred drag: a later non-pointer input+change (assistive/scripted, no pointerdown) still commits exactly once', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    pauseAfterProgress();
    instrumentSeeks();

    let pausedAt = 0;
    let srcAtPause = '';
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(true);
      expect($audio.prop('currentTime'), 'pause position').to.be.gt(0.5);
      pausedAt = $audio.prop('currentTime');
      srcAtPause = $audio.prop('currentSrc');
    });
    clearSeekWrites();

    // Phase A — pointercancel abandons the preview with no writes, and
    // must not leave a stale gesture that swallows the next
    // non-pointer adjustment.
    dispatchSeekPreview([60]);
    cy.get('[data-elapsed]').should('have.text', '1:00');
    cy.get('[data-seek]').then(($seek) => {
      const el = $seek.get(0);
      const win = el.ownerDocument.defaultView;
      el.dispatchEvent(
        new win.PointerEvent('pointercancel', { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: 'mouse' }),
      );
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.get(0).__seekWrites, 'cancel writes nothing').to.have.length(0);
      expect($audio.prop('currentTime'), 'position unchanged after cancel').to.be.closeTo(pausedAt, 0.35);
    });
    cy.get('[data-elapsed]').should('have.text', formatClock(pausedAt));

    assistiveSeekTo(40);
    expectSeekWrites([40]);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'assistive seek after cancel lands').to.be.closeTo(40, 0.6);
      expect($audio.prop('currentSrc'), 'same source after assistive seek').to.eq(srcAtPause);
      expect($audio.prop('paused'), 'still paused after assistive seek').to.eq(true);
    });
    cy.get('[data-elapsed]').should('have.text', '0:40');
    cy.get('[data-seek]').should(($seek) => {
      expect(Number($seek.prop('value')), 'slider reflects assistive position').to.be.closeTo(40, 1);
    });
    cy.get('[data-retry]').should('not.be.visible');

    // Phase B — same abandonment via focus loss: preview discarded, then
    // a non-pointer adjustment still commits exactly once.
    dispatchSeekPreview([70]);
    cy.get('[data-elapsed]').should('have.text', '1:10');
    cy.get('#audio').should(($audio) => {
      expect($audio.get(0).__seekWrites, 'no new writes during second preview').to.have.length(1);
    });
    cy.get('[data-seek]').then(($seek) => {
      const el = $seek.get(0);
      const win = el.ownerDocument.defaultView;
      el.dispatchEvent(new win.Event('blur'));
      win.dispatchEvent(new win.Event('blur'));
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.get(0).__seekWrites, 'blur writes nothing new').to.have.length(1);
      expect($audio.prop('currentTime'), 'position unchanged after blur').to.be.closeTo(40, 0.35);
    });
    cy.get('[data-elapsed]').should('have.text', '0:40');

    assistiveSeekTo(50);
    expectSeekWrites([40, 50]);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'assistive seek after blur lands').to.be.closeTo(50, 0.6);
      expect($audio.prop('currentSrc'), 'same source after blur assistive seek').to.eq(srcAtPause);
      expect($audio.prop('paused'), 'still paused after blur assistive seek').to.eq(true);
    });
    cy.get('[data-elapsed]').should('have.text', '0:50');
    cy.get('[data-seek]').should(($seek) => {
      expect(Number($seek.prop('value')), 'slider reflects blur assistive position').to.be.closeTo(50, 1);
    });
    cy.get('[data-retry]').should('not.be.visible');
  });

  it('seek preview abandoned by a track switch: the old target is never applied to the new track, even if the old gesture then completes', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    expectSeekReady();
    instrumentSeeks();
    clearSeekWrites();

    dispatchSeekPreview([60]);
    cy.get('[data-elapsed]').should('have.text', '1:00');

    // Source change while the preview is active (click event only, via the
    // row's own click(), so no stray pointerup from this test interferes).
    cy.get('[data-track-index="1"]').then(($row) => {
      $row.get(0).click();
    });
    expectPlayingAudio(/\/ousgroup\/audio\/02\.(ogg|mp3)/);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'new track near its start, not the old preview').to.be.lt(10);
    });

    // The abandoned gesture now completes with its stale value.
    cy.get('[data-seek]').then(($seek) => {
      const el = $seek.get(0);
      const win = el.ownerDocument.defaultView;
      el.value = '60';
      el.dispatchEvent(
        new win.PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: 'mouse', button: 0, buttons: 0 }),
      );
      el.dispatchEvent(new win.Event('change', { bubbles: true }));
    });

    expectNoSeekTo([60]);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc'), 'still the new track').to.include('/02.');
      expect($audio.prop('currentTime'), 'stale target not applied to new track').to.be.lt(10);
      expect($audio.prop('paused'), 'new track keeps playing').to.eq(false);
    });
    cy.get('[data-elapsed]').should(($elapsed) => {
      expect($elapsed.text().trim(), 'preview not stuck after switch').to.not.eq('1:00');
    });
  });

  it('seek no-op: re-committing the current position via synthetic pointer preview + release writes nothing and stays paused', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    pauseAfterProgress();
    instrumentSeeks();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(true);
      expect($audio.prop('currentTime'), 'progress before establishing position').to.be.gt(0.5);
    });
    clearSeekWrites();

    completeSeekTo(30);
    expectSeekWrites([30]);

    clearSeekWrites();
    completeSeekTo(30);
    expectSeekWrites([]);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'position unchanged by no-op tap').to.be.closeTo(30, 1);
      expect($audio.prop('paused'), 'still paused after no-op tap').to.eq(true);
    });
  });

  it('rapid separate seeks latest-wins and a near-end seek while paused neither ends nor advances until played to the end', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    instrumentSeeks();
    cy.get('[data-play-toggle]').click();

    let duration = 0;
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(true);
      duration = $audio.prop('duration');
      expect(Number.isFinite(duration) && duration > 10, 'finite duration').to.eq(true);
    });
    clearSeekWrites();

    completeSeekTo(30);
    expectSeekWrites([30]);
    completeSeekTo(50);
    expectSeekWrites([30, 50]);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'latest separate seek wins').to.be.closeTo(50, 0.6);
      expect($audio.prop('paused'), 'still paused').to.eq(true);
    });

    // nearEnd must be computed inside the command chain, after the queued
    // duration capture above has run — `Math.floor(duration) - 1` in this
    // synchronous body would still see duration = 0. dispatchSeekPreview
    // resolves the function form against the live audio element at
    // dispatch time, and the assertion below reads the live duration too.
    completeSeekTo((audio) => Math.floor(audio.duration) - 1);
    cy.get('#audio').should(($audio) => {
      const liveDuration = $audio.prop('duration');
      const nearEnd = Math.floor(liveDuration) - 1;
      const writes = $audio.get(0).__seekWrites;
      expect(writes, 'two rapid writes plus the near-end write').to.have.length(3);
      expect(writes[0], 'first rapid seek').to.be.closeTo(30, 0.6);
      expect(writes[1], 'second rapid seek').to.be.closeTo(50, 0.6);
      expect(writes[2], 'near-end seek').to.be.closeTo(nearEnd, 0.6);
      expect($audio.prop('paused'), 'near-end seek while paused stays paused').to.eq(true);
      expect($audio.prop('currentSrc'), 'near-end seek does not advance while paused').to.match(/\/01\.(ogg|mp3)$/);
      expect($audio.prop('currentTime'), 'near but not at the end').to.be.lt(liveDuration);
      expect($audio.prop('currentTime'), 'near but not at the end (lower)').to.be.gt(liveDuration - 2);
    });

    cy.get('[data-play-toggle]').click();
    expectPlayingAudio(/\/ousgroup\/audio\/02\.(ogg|mp3)/);
    cy.get('[data-track-index="1"]').should('have.attr', 'aria-current', 'true');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc'), 'advanced exactly once').to.match(/\/02\.(ogg|mp3)$/);
    });
  });

  it('keyboard seek on the focused slider: exactly one write per discrete press (arrows 1 s, PageUp/Down 10 s, Home/End), paused stays paused', () => {
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    pauseAfterProgress();

    let duration = 0;
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(true);
      expect($audio.prop('currentTime'), 'progress before keyboard seek').to.be.gt(0.5);
      duration = $audio.prop('duration');
    });
    instrumentSeeks();
    clearSeekWrites();

    const capturePosition = (assign) =>
      cy.get('#audio').should(($audio) => {
        expect($audio.prop('paused'), 'keyboard seek keeps paused').to.eq(true);
        assign($audio.prop('currentTime'));
      });

    // ArrowRight: one press, one write of about +1 s (never a double step).
    let before = 0;
    capturePosition((pos) => { before = pos; });
    cy.get('[data-seek]').focus().type('{rightarrow}');
    cy.get('#audio').should(($audio) => {
      const writes = $audio.get(0).__seekWrites;
      expect(writes, 'one write for one ArrowRight').to.have.length(1);
      expect(Math.abs(writes[0] - (before + 1)), 'ArrowRight steps 1 s').to.be.lt(1);
      expect($audio.prop('currentTime'), 'position stepped once').to.be.closeTo(writes[0], 0.6);
      expect($audio.prop('paused'), 'still paused').to.eq(true);
    });
    clearSeekWrites();

    capturePosition((pos) => { before = pos; });
    cy.get('[data-seek]').focus().type('{pageup}');
    cy.get('#audio').should(($audio) => {
      const writes = $audio.get(0).__seekWrites;
      expect(writes, 'one write for one PageUp').to.have.length(1);
      expect(Math.abs(writes[0] - (before + 10)), 'PageUp steps 10 s').to.be.lt(1);
      expect($audio.prop('paused'), 'still paused after PageUp').to.eq(true);
    });
    clearSeekWrites();

    capturePosition((pos) => { before = pos; });
    cy.get('[data-seek]').focus().type('{pagedown}');
    cy.get('#audio').should(($audio) => {
      const writes = $audio.get(0).__seekWrites;
      expect(writes, 'one write for one PageDown').to.have.length(1);
      expect(Math.abs(writes[0] - (before - 10)), 'PageDown steps 10 s').to.be.lt(1);
      expect($audio.prop('paused'), 'still paused after PageDown').to.eq(true);
    });
    clearSeekWrites();

    cy.get('[data-seek]').focus().type('{home}');
    cy.get('#audio').should(($audio) => {
      const writes = $audio.get(0).__seekWrites;
      expect(writes, 'one write for Home').to.have.length(1);
      expect(writes[0], 'Home seeks to 0').to.be.closeTo(0, 0.35);
      expect($audio.prop('paused'), 'still paused after Home').to.eq(true);
    });
    clearSeekWrites();

    cy.get('[data-seek]').focus().type('{end}');
    cy.get('#audio').should(($audio) => {
      const writes = $audio.get(0).__seekWrites;
      expect(writes, 'one write for End').to.have.length(1);
      expect(writes[0], 'End seeks to the duration').to.be.closeTo(duration, 1);
      expect($audio.prop('paused'), 'End while paused stays paused, no advance').to.eq(true);
      expect($audio.prop('currentSrc'), 'End while paused stays on track 1').to.match(/\/01\.(ogg|mp3)$/);
    });

    cy.get('[data-seek]').focus().type('{home}');
    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'resumed from Home').to.eq(false);
      expect($audio.prop('currentTime'), 'progressing from Home').to.be.gt(0.3);
    });
  });

  it('background Space: first play, one toggle per press including held, modified/composing/already-handled ignored, no page scroll', () => {
    cy.get('@media.all').should('have.length', 0);
    blurActiveElement();

    pressBackgroundSpace();
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    expectControlName('[data-play-toggle]', 'Wstrzymaj');

    pressBackgroundSpace();
    expectPausedAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    expectControlName('[data-play-toggle]', 'Wznów');

    cy.scrollTo(0, 240);
    let scrollYAtSpace = 0;
    cy.window().should((win) => {
      scrollYAtSpace = win.scrollY;
      expect(scrollYAtSpace, 'page scrolled before Space test').to.be.gt(100);
    });

    // Held: keydown + one repeat keydown + keyup is exactly one toggle
    // (paused -> playing) for both keydown- and keyup-based handlers.
    heldBackgroundSpace();
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    cy.window().should((win) => {
      expect(win.scrollY, 'handled Space does not scroll the page').to.be.closeTo(scrollYAtSpace, 2);
    });

    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) {
      pressBackgroundSpace(init);
      cy.get('#audio').should(($audio) => {
        expect($audio.prop('paused'), `modified/composing Space ignored (${JSON.stringify(init)})`).to.eq(false);
      });
    }
    pressBackgroundSpace({}, true);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'already-handled (defaultPrevented) Space ignored').to.eq(false);
    });

    pressBackgroundSpace();
    expectPausedAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    expectControlName('[data-play-toggle]', 'Wznów');
  });

  it('Space on focused controls keeps native semantics exactly once and never toggles the player behind them', () => {
    expectCanPlay('audio/ogg; codecs="opus"');
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);

    let playingSrc = '';
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'progress').to.be.gt(0.5);
      playingSrc = $audio.prop('currentSrc');
    });

    // Focused play button: native Space pauses once (a global handler in
    // addition would resume it again).
    cy.get('[data-play-toggle]').focus().type(' ');
    expectPausedAudio(playingSrc);
    expectControlName('[data-play-toggle]', 'Wznów');

    let pausedAt = 0;
    cy.get('#audio').should(($audio) => {
      pausedAt = $audio.prop('currentTime');
    });

    // Focused seek slider: Space neither toggles nor seeks.
    cy.get('[data-seek]').focus().type(' ');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'Space on slider does not toggle').to.eq(true);
      expect($audio.prop('currentTime'), 'Space on slider does not seek').to.be.closeTo(pausedAt, 0.35);
    });

    // Focused track row: native Space toggles that track once (resume).
    cy.get('[data-track-index="0"]').focus().type(' ');
    expectPlayingAudio(playingSrc);
    expectControlName('[data-play-toggle]', 'Wstrzymaj');

    // Focused quality radio. Cypress .type(' ') on a radio literally types
    // a space into its value (value becomes ' bezstratna', radio unchecks),
    // so split the intent in two: (a) a synthetic full Space press targeted
    // at the focused radio must be ignored by any global Space handler —
    // no toggle, no reload, no position jump; (b) native activation via
    // the segment label then selects Bezstratna as the preference (pending
    // hint for the loaded Opus) with playback intact.
    let timeBeforeRadio = 0;
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'playing before radio step').to.eq(false);
      timeBeforeRadio = $audio.prop('currentTime');
    });
    cy.get(qualityInput('bezstratna')).then(($radio) => {
      const radio = $radio.get(0);
      radio.focus();
      const win = radio.ownerDocument.defaultView;
      for (const type of ['keydown', 'keyup']) {
        radio.dispatchEvent(
          new win.KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true }),
        );
      }
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'Space on focused radio does not toggle playback').to.eq(false);
      expect($audio.prop('currentSrc'), 'Space on focused radio does not reload').to.eq(playingSrc);
      expect($audio.prop('currentTime'), 'Space on focused radio does not jump position').to.be.gte(timeBeforeRadio - 0.35);
    });

    selectQuality('Bezstratna');
    expectQuality('bezstratna');
    expectHintPending('Opus');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'activating the radio does not toggle playback').to.eq(false);
      expect($audio.prop('currentSrc'), 'activating the radio does not reload the loaded source').to.eq(playingSrc);
      expect($audio.prop('currentTime'), 'activating the radio does not restart position').to.be.gte(timeBeforeRadio - 0.35);
    });

    // Focused summary. Cypress rejects <summary> for both .focus() and
    // .type() (its focusable/typeable lists omit it, though Chromium
    // focuses summary natively), so split as with the radio: (a) DOM-focus
    // the summary and dispatch a synthetic full Space press targeted at
    // it — a global handler must ignore it (no toggle/reload/jump);
    // (b) activate via the native click path and assert the disclosure
    // toggles exactly once, playback untouched. Cypress cannot deliver
    // native Space activation to summary, so (b) proves the summary's own
    // action, not a trusted Space keypress.
    let openBefore = null;
    cy.get('[data-credits]').then(($credits) => {
      openBefore = $credits.prop('open');
    });
    let timeBeforeSummary = 0;
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'playing before summary step').to.eq(false);
      timeBeforeSummary = $audio.prop('currentTime');
    });
    cy.get('[data-credits] summary').then(($summary) => {
      const summary = $summary.get(0);
      summary.focus();
      const win = summary.ownerDocument.defaultView;
      for (const type of ['keydown', 'keyup']) {
        summary.dispatchEvent(
          new win.KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true }),
        );
      }
    });
    cy.focused().should(($el) => {
      expect($el.get(0).tagName, 'summary actually focused for Space').to.eq('SUMMARY');
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'Space on focused summary does not toggle playback').to.eq(false);
      expect($audio.prop('currentSrc'), 'Space on focused summary does not reload').to.eq(playingSrc);
      expect($audio.prop('currentTime'), 'Space on focused summary does not jump position').to.be.gte(timeBeforeSummary - 0.35);
    });

    cy.get('[data-credits] summary').click();
    cy.get('[data-credits]').should(($credits) => {
      expect($credits.prop('open'), 'summary toggles exactly once when activated').to.not.eq(openBefore);
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'activating summary does not toggle playback').to.eq(false);
      expect($audio.prop('currentSrc'), 'activating summary keeps the source').to.eq(playingSrc);
    });

    // Focused link: Space neither activates the link nor toggles playback.
    // Same mechanics as the summary step (DOM focus + synthetic Space
    // press): this step was still unreached when .type() was rejected on
    // summary, and links do not activate on Space natively, so the
    // synthetic press loses no native-activation evidence. Assertions —
    // playback/source intact, focus stays on the link — are unchanged.
    cy.get('.skip-link').then(($link) => {
      const link = $link.get(0);
      link.focus();
      const win = link.ownerDocument.defaultView;
      for (const type of ['keydown', 'keyup']) {
        link.dispatchEvent(
          new win.KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true }),
        );
      }
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'Space on a link does not toggle').to.eq(false);
      expect($audio.prop('currentSrc'), 'Space on a link keeps the source').to.eq(playingSrc);
    });
    cy.focused().should('have.class', 'skip-link');
  });

  it('file error shows retry; retry recovers the track and another row gives free choice', () => {
    // The failure flag must change inside the Cypress command queue, not synchronously
    // in the test body, otherwise the route handler always sees its final value.
    cy.then(() => {
      failSecondTrack = true;
    });
    clickTrack(1);

    cy.get('[data-retry]').should('be.visible');
    cy.get('[data-retry]').should(($retry) => {
      expect(accessibleName($retry), 'retry name').to.match(/sprób/i);
    });
    cy.get('[data-status]').should(($status) => {
      expect($status.text().trim().length, 'error message').to.be.gt(0);
    });
    expectPausedAudio(/\/ousgroup\/audio\/02\.(ogg|mp3)/);

    cy.then(() => {
      failSecondTrack = false;
    });
    cy.get('[data-retry]').click();
    expectPlayingAudio(/\/ousgroup\/audio\/02\.(ogg|mp3)/);

    cy.then(() => {
      failSecondTrack = true;
    });
    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
    clickTrack(1);
    cy.get('[data-retry]').should('be.visible');

    clickTrack(0);
    expectPlayingAudio(/\/ousgroup\/audio\/01\.(ogg|mp3)/);
  });

  it('quality control: labelled native radio toggle with exactly Wysoka and Bezstratna, Wysoka by default, re-selecting the checked segment is a no-op, changing it before playback makes no audio request', () => {
    cy.get('@media.all').should('have.length', 0);
    cy.get('select[data-quality]').should('not.exist');
    cy.get('[data-quality] option').should('have.length', 0);
    cy.get('[data-quality]').should(($group) => {
      const group = $group.get(0);
      const legend = group.querySelector('legend');
      const innerLabelled = group.querySelector('fieldset[aria-label], [role="group"][aria-label]');
      const name =
        (legend && legend.textContent.trim()) ||
        group.getAttribute('aria-label') ||
        (innerLabelled && innerLabelled.getAttribute('aria-label')) ||
        '';
      expect(name, 'quality group accessible name').to.eq('Jakość dźwięku');
    });
    cy.get('input[name="quality"]').should('have.length', 2);
    cy.get('input[name="quality"]').then(($radios) => {
      expect($radios.map((_, r) => r.type).get(), 'both choices are native radios').to.deep.eq(['radio', 'radio']);
      expect($radios.map((_, r) => r.value).get()).to.deep.eq(['wysoka', 'bezstratna']);
      expect(
        $radios.map((_, r) => (r.labels && r.labels[0] ? r.labels[0].textContent.trim() : '')).get(),
        'segment labels',
      ).to.deep.eq(['Wysoka', 'Bezstratna']);
    });
    expectQuality('wysoka');
    cy.get('[data-quality-hint]').should('have.length', 1);
    expectHintIncludes('1,2 MB/min');

    // Activating the already-checked segment changes nothing: no new
    // announcement, same hint, still no audio request.
    let liveBefore = '';
    cy.get('[data-live]').then(($live) => {
      liveBefore = $live.text();
    });
    selectQuality('Wysoka');
    cy.get('[data-quality-hint]').should(($hint) => {
      expect($hint.text(), 'hint unchanged after re-select').to.include('1,2 MB/min');
    });
    cy.get('[data-live]').should(($live) => {
      expect($live.text(), 'no repeated announcement after re-select').to.eq(liveBefore);
    });
    cy.get('@media.all').should('have.length', 0);

    selectQuality('Bezstratna');
    expectQuality('bezstratna');
    expectHintIncludes('6 MB/min');

    cy.get('@media.all').should('have.length', 0);
    cy.get('#audio').should(($audio) => {
      expect($audio.attr('preload'), 'preload').to.eq('none');
      expect($audio.attr('src'), 'no src attribute').to.not.exist;
      expect($audio.prop('currentSrc'), 'currentSrc').to.eq('');
    });
  });

  it('quality toggle on a narrow phone: both segments fit without horizontal overflow and stay clear of the Utwory heading', () => {
    cy.viewport(320, 568);
    cy.reload();
    cy.get('#tracks-heading').should('be.visible').and('have.text', 'Utwory');
    cy.get('input[name="quality"]').then(($radios) => {
      expect($radios.length, 'two quality segments').to.eq(2);
      const doc = $radios.get(0).ownerDocument;
      const heading = doc.querySelector('#tracks-heading').getBoundingClientRect();
      const rects = $radios.map((_, radio) => {
        const lab = radio.labels && radio.labels[0];
        expect(lab, 'each radio has a segment label').to.exist;
        return lab.getBoundingClientRect();
      }).get();
      rects.forEach((rect, index) => {
        expect(rect.width, `segment ${index} width`).to.be.gt(0);
        expect(rect.height, `segment ${index} is a comfortable touch target`).to.be.gte(40);
        expect(rect.left, `segment ${index} inside viewport`).to.be.gte(0);
        expect(rect.right, `segment ${index} inside viewport`).to.be.lte(321);
        const overlapsHeading =
          rect.left < heading.right && rect.right > heading.left && rect.top < heading.bottom && rect.bottom > heading.top;
        expect(overlapsHeading, `segment ${index} does not cover the heading`).to.eq(false);
      });
      const overlapEachOther =
        rects[0].left < rects[1].right && rects[0].right > rects[1].left &&
        rects[0].top < rects[1].bottom && rects[0].bottom > rects[1].top;
      expect(overlapEachOther, 'segments do not overlap each other').to.eq(false);
    });
    cy.window().should((win) => {
      expect(win.document.documentElement.scrollWidth, 'no horizontal overflow at 320px').to.be.lte(win.innerWidth + 1);
    });
    expectQuality('wysoka');
  });

  it('quality: Bezstratna before first play plays FLAC with progress and seek, persists across reload, and an invalid stored value falls back to Wysoka and still plays', () => {
    expectCanPlay('audio/flac');
    expectCanPlay('audio/ogg; codecs="opus"');
    selectQuality('Bezstratna');
    cy.get('@media.all').should('have.length', 0);

    cy.get('[data-play-toggle]').click();
    // Exact FLAC primary; progression/seek/resume are asserted below.
    expectPlayingAudio(/\/audio\/01\.flac$/);

    // Risk 9 for FLAC (mirrors the Opus slider test's last part, without
    // duplicating its keyboard seek): real progress, a mid-file scripted
    // seek (range value + input + change, no pointer/click) while paused,
    // then resume keeps the FLAC source and the seeked position.
    cy.get('[data-seek]').should('not.be.disabled');
    let flacSrc = '';
    let seekedTo = 0;
    cy.get('#audio').should(($audio) => {
      const duration = $audio.prop('duration');
      expect(Number.isFinite(duration) && duration > 1, 'finite FLAC duration').to.eq(true);
      expect($audio.prop('currentTime'), 'FLAC progress').to.be.gt(0.5);
      flacSrc = $audio.prop('currentSrc');
    });
    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(true);
      expect($audio.prop('currentSrc'), 'paused FLAC source').to.eq(flacSrc);
    });
    assistiveSeekTo((audio) => Math.floor(audio.duration * 0.75));
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still paused after seek').to.eq(true);
      expect($audio.prop('currentTime'), 'FLAC seek past halfway').to.be.gt(
        $audio.prop('duration') * 0.5,
      );
      seekedTo = $audio.prop('currentTime');
    });
    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'resumed FLAC').to.eq(false);
      expect($audio.prop('currentSrc'), 'resume keeps FLAC source').to.eq(flacSrc);
      expect($audio.prop('currentTime'), 'resume keeps seek position').to.be.gte(seekedTo - 0.35);
    });
    cy.get('[data-play-toggle]').click();

    cy.reload();
    expectQuality('bezstratna');

    // Corrupt only the app's quality preference: an invalid stored value
    // must default to Wysoka, not break playback.
    cy.window().then((win) => {
      win.localStorage.setItem('ousgroup.quality', 'nieprawidłowa-wartość');
    });
    cy.reload();
    expectQuality('wysoka');

    cy.get('[data-play-toggle]').click();
    expectPlayingAudio(/\/audio\/01\.ogg$/);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'Wysoka-after-invalid-storage progression').to.be.gt(0.3);
    });
  });

  it('quality: changing while playing does not interrupt or restart the recording, shows as pending, reverting to the loaded preference clears the pending live announcement, applies from the next track, and resume keeps the loaded source', () => {
    expectCanPlay('audio/flac');
    expectCanPlay('audio/ogg; codecs="opus"');
    cy.get('[data-play-toggle]').click();
    expectPlayingAudio(/\/audio\/01\.ogg$/);

    let srcAtSwitch = '';
    let timeAtSwitch = 0;
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'currentTime progress').to.be.gt(0.5);
      srcAtSwitch = $audio.prop('currentSrc');
      timeAtSwitch = $audio.prop('currentTime');
    });

    selectQuality('Bezstratna');

    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still playing').to.eq(false);
      expect($audio.prop('currentSrc'), 'same loaded source').to.eq(srcAtSwitch);
      expect($audio.prop('currentTime'), 'not restarted').to.be.gte(timeAtSwitch - 0.35);
    });
    // Preference (Bezstratna segment checked) is now distinct from what is
    // playing: the hint must name the loaded Opus, not the pending quality.
    expectQuality('bezstratna');
    expectHintPending('Opus');
    cy.get('[data-quality-hint]').should(($hint) => {
      expect($hint.text(), 'pending hint must not present FLAC data size as current').to.not.include('6 MB/min');
    });
    cy.get('[data-live]').should(($live) => {
      const text = $live.text();
      expect(text, 'pending announcement').to.include('Opus');
      expect(text, 'pending announcement').to.include('Bezstratna');
      expect(text, 'pending announcement').to.include('następnego utworu');
    });

    // Revert/re-select while still playing (status unchanged): pause/resume
    // would mask a stale pending live announcement, so this must come first.
    selectQuality('Wysoka');
    expectHintIncludes('1,2 MB/min');
    cy.get('[data-live]').should('have.text', 'Odtwarzanie: Parabola Lotu.');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still playing after revert').to.eq(false);
      expect($audio.prop('currentSrc'), 'same source after revert').to.eq(srcAtSwitch);
      expect($audio.prop('currentTime'), 'position kept after revert').to.be.gte(timeAtSwitch - 0.35);
    });

    selectQuality('Bezstratna');
    expectHintPending('Opus');
    cy.get('[data-live]').should(($live) => {
      const text = $live.text();
      expect(text, 'pending announcement again').to.include('Opus');
      expect(text, 'pending announcement again').to.include('Bezstratna');
      expect(text, 'pending announcement again').to.include('następnego utworu');
    });
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still playing after re-select').to.eq(false);
      expect($audio.prop('currentSrc'), 'same source after re-select').to.eq(srcAtSwitch);
      expect($audio.prop('currentTime'), 'position kept after re-select').to.be.gte(timeAtSwitch - 0.35);
    });

    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(true);
      expect($audio.prop('currentSrc'), 'paused source unchanged').to.eq(srcAtSwitch);
    });
    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'resumed').to.eq(false);
      expect($audio.prop('currentSrc'), 'resume keeps loaded source').to.eq(srcAtSwitch);
      expect($audio.prop('currentTime'), 'resume position').to.be.gte(timeAtSwitch - 0.35);
    });

    cy.get('[data-next]').click();
    expectPlayingAudio(/\/audio\/02\.flac$/);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'FLAC progression on next track').to.be.gt(0.3);
    });
    expectQuality('bezstratna');
    expectHintIncludes('6 MB/min');
  });

  it('quality: FLAC startup failure falls back to MP3 of the same track, preference kept and MP3 not labelled lossless; total failure is recoverable', () => {
    expectCanPlay('audio/flac');
    cy.then(() => {
      failFlac = true;
    });
    selectQuality('Bezstratna');
    clickTrack(0);

    // Fallback target is MP3 (not Opus), same track, actually progressing.
    expectPlayingAudio(/\/audio\/01\.mp3$/);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'MP3 fallback progression').to.be.gt(0.3);
    });
    expectQuality('bezstratna');
    // The quality hint must present the loaded MP3 as compatibility mode,
    // never as the lossless primary.
    expectFallbackHint();
    // Changing preference while MP3 is loaded shows MP3 as pending; switching
    // back restores compatibility mode and keeps the flow below on Bezstratna.
    selectQuality('Wysoka');
    expectHintPending('MP3');
    expectQuality('wysoka');
    selectQuality('Bezstratna');
    expectFallbackHint();
    // Only that the FLAC primary was attempted: a browser may issue several
    // Range/cache requests for one load, and the exactly-one-fallback bound
    // is deterministic unit-tested, not counted here.
    cy.get('@media.all').should((interceptions) => {
      const flacAttempts = interceptions.filter((i) => /\/01\.flac/.test(i.request.url));
      expect(flacAttempts.length, 'FLAC primary attempted').to.be.gte(1);
    });

    // Primary and fallback both failing reaches the existing error state.
    cy.then(() => {
      failFlac = false;
      failSecondTrack = true;
    });
    clickTrack(1);
    cy.get('[data-retry]').should('be.visible');
    cy.get('[data-status]').should(($status) => {
      expect($status.text().trim().length, 'error message').to.be.gt(0);
    });
    expectQuality('bezstratna');

    cy.then(() => {
      failSecondTrack = false;
    });
    cy.get('[data-retry]').click();
    expectPlayingAudio(/\/audio\/02\.flac$/);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'recovered FLAC progression').to.be.gt(0.3);
    });
  });

  it('quality: throwing localStorage does not prevent selecting a quality or playback', () => {
    expectCanPlay('audio/flac');
    cy.visit('/ousgroup/', {
      onBeforeLoad(win) {
        const denied = () => {
          throw new Error('SecurityError: storage denied');
        };
        win.Storage.prototype.getItem = denied;
        win.Storage.prototype.setItem = denied;
        win.Storage.prototype.removeItem = denied;
      },
    });
    selectQuality('Bezstratna');
    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc'), 'currentSrc').to.match(/\/audio\/01\.flac$/);
      expect($audio.prop('currentTime'), 'FLAC progression despite denied storage').to.be.gt(0.3);
    });
    cy.get('[data-retry]').should('not.be.visible');
  });
});
