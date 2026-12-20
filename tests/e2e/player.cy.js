// E2E on real audio files: no stubbing of play()/pause().
// The only network stubs (404) concern only the file-error/fallback tests.
// Default quality is Wysoka: published expectations below therefore accept
// the Opus primary (.ogg) or its MP3 fallback (.mp3), never FLAC.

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

// --- Quality control helpers -------------------------------------------------
// Resilient to the exact widget (select / radio group / button group): the
// control must be labelled with Jakość; options are the Polish labels in the
// brief. If the developer picks a different widget shape, adapt only these.
function normalizeQualityLabel(text) {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  if (/bezstrat|lossless/i.test(t)) return 'Bezstratna';
  if (/wysok|high/i.test(t)) return 'Wysoka';
  return t;
}

function labelOfNode(node) {
  return (
    (node.labels && node.labels[0] && node.labels[0].textContent) ||
    node.getAttribute('aria-label') ||
    node.textContent ||
    node.value ||
    ''
  );
}

function findQualityControlEl(root) {
  const candidates = root.querySelectorAll(
    'select, [role="combobox"], [role="radiogroup"], [role="group"], fieldset',
  );
  for (const el of candidates) {
    const name = [
      el.getAttribute('aria-label') || '',
      (el.labels && el.labels[0] && el.labels[0].textContent) || '',
      (el.querySelector('legend') && el.querySelector('legend').textContent) || '',
      el.tagName === 'SELECT' ? '' : el.textContent || '',
    ].join(' ');
    if (/Jakość/.test(name)) return el;
  }
  return root.querySelector('select, [role="combobox"]');
}

function qualityOptionTexts(el) {
  if (!el) return [];
  if (el.tagName === 'SELECT') {
    return Array.from(el.options).map((o) => normalizeQualityLabel(o.textContent));
  }
  const texts = Array.from(
    el.querySelectorAll('label, button, input[type="radio"], [role="radio"], [role="button"]'),
  ).map((n) => normalizeQualityLabel(labelOfNode(n))).filter(Boolean);
  return [...new Set(texts)];
}

function selectedQualityText(el) {
  if (!el) return '';
  if (el.tagName === 'SELECT') {
    const opt = el.options[el.selectedIndex];
    return opt ? normalizeQualityLabel(opt.textContent) : '';
  }
  const checked = el.querySelector('input[type="radio"]:checked, [role="radio"][aria-checked="true"]');
  if (checked) return normalizeQualityLabel(labelOfNode(checked));
  const pressed = el.querySelector('[aria-pressed="true"], [aria-current="true"]');
  if (pressed) return normalizeQualityLabel(labelOfNode(pressed));
  return '';
}

function selectQuality(label) {
  cy.get('body').then(($body) => {
    const el = findQualityControlEl($body.get(0));
    expect(el, 'quality control labelled Jakość').to.not.eq(null);
    if (el.tagName === 'SELECT') {
      cy.wrap(el).select(label);
      return;
    }
    const nodes = Array.from(
      el.querySelectorAll('label, button, input[type="radio"], [role="radio"], [role="button"]'),
    );
    const match = nodes.find((n) => normalizeQualityLabel(labelOfNode(n)) === label);
    expect(match, `quality option ${label}`).to.not.eq(undefined);
    cy.wrap(match).click();
  });
}

function expectSelectedQuality(expected) {
  cy.get('body').should(($body) => {
    const el = findQualityControlEl($body.get(0));
    expect(el, 'quality control labelled Jakość').to.not.eq(null);
    expect(selectedQualityText(el), 'selected quality').to.eq(expected);
  });
}

function audioCaps(win) {
  const probe = win.document.createElement('audio');
  return {
    opus: probe.canPlayType('audio/ogg; codecs="opus"'),
    flac: probe.canPlayType('audio/flac'),
    mp3: probe.canPlayType('audio/mpeg'),
  };
}

// Preferred extension for a quality in THIS browser: primary when its
// canPlayType is non-empty, otherwise the MP3 fallback.
function expectCurrentSrcExt(qualityLabel, trackNumber, paused = false) {
  cy.window().then((win) => {
    const caps = audioCaps(win);
    const ext = qualityLabel === 'Bezstratna'
      ? (caps.flac ? 'flac' : 'mp3')
      : (caps.opus ? 'ogg' : 'mp3');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc'), 'currentSrc').to.match(
        new RegExp(`/audio/${trackNumber}\\.${ext}$`),
      );
      expect($audio.prop('paused'), 'paused').to.eq(paused);
    });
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
    cy.window().then((win) => {
      const caps = audioCaps(win);
      expect(caps.opus, 'precondition: Electron canPlayType opus').to.not.eq('');
      expect(caps.flac, 'precondition: Electron canPlayType flac').to.not.eq('');
    });
    cy.get('[data-play-toggle]').focus().type('{enter}');

    expectCurrentSrcExt('Wysoka', '01');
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

  it('time slider works with keyboard and mouse once a finite duration is available', () => {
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
    cy.get('[data-seek]').click('right');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still paused').to.eq(true);
      expect($audio.prop('currentTime'), 'mouse seek').to.be.gt($audio.prop('duration') * 0.5);
    });

    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused after resume').to.eq(false);
      expect($audio.prop('currentTime'), 'seek position preserved').to.be.gt(
        $audio.prop('duration') * 0.5,
      );
    });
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

  it('quality control: exactly Wysoka and Bezstratna, Wysoka by default, changing it before playback makes no audio request', () => {
    cy.get('@media.all').should('have.length', 0);
    cy.get('body').should(($body) => {
      const el = findQualityControlEl($body.get(0));
      expect(el, 'quality control labelled Jakość').to.not.eq(null);
      const options = qualityOptionTexts(el);
      expect(options, 'exactly two quality options').to.have.length(2);
      expect(options).to.include.members(['Wysoka', 'Bezstratna']);
    });
    expectSelectedQuality('Wysoka');

    selectQuality('Bezstratna');
    expectSelectedQuality('Bezstratna');

    cy.get('@media.all').should('have.length', 0);
    cy.get('#audio').should(($audio) => {
      expect($audio.attr('preload'), 'preload').to.eq('none');
      expect($audio.attr('src'), 'no src attribute').to.not.exist;
      expect($audio.prop('currentSrc'), 'currentSrc').to.eq('');
    });
  });

  it('quality: Bezstratna before first play plays FLAC with progress and seek, persists across reload, and an invalid stored value falls back to Wysoka and still plays', () => {
    cy.window().then((win) => {
      expect(audioCaps(win).flac, 'precondition: Electron canPlayType flac').to.not.eq('');
    });
    selectQuality('Bezstratna');
    cy.get('@media.all').should('have.length', 0);

    cy.get('[data-play-toggle]').click();
    expectCurrentSrcExt('Bezstratna', '01');

    // Risk 9 for FLAC (mirrors the Opus slider test's last part, without
    // duplicating its keyboard seek): real progress, a mid-file seek while
    // paused, then resume keeps the FLAC source and the seeked position.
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
    cy.get('[data-seek]').click('right');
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
    expectSelectedQuality('Bezstratna');

    // Corrupt whatever preference the app stored, without knowing its key:
    // a missing/invalid value must default to Wysoka, not break playback.
    cy.window().then((win) => {
      for (let i = win.localStorage.length - 1; i >= 0; i -= 1) {
        win.localStorage.setItem(win.localStorage.key(i), 'nieprawidłowa-wartość');
      }
    });
    cy.reload();
    expectSelectedQuality('Wysoka');

    cy.get('[data-play-toggle]').click();
    expectCurrentSrcExt('Wysoka', '01');
  });

  it('quality: changing while playing does not interrupt or restart the recording, shows as pending, applies from the next track, and resume keeps the loaded source', () => {
    cy.window().then((win) => {
      expect(audioCaps(win).flac, 'precondition: Electron canPlayType flac').to.not.eq('');
    });
    cy.get('[data-play-toggle]').click();
    expectCurrentSrcExt('Wysoka', '01');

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
    // Suggested pending copy from the brief; the loaded Opus must meanwhile
    // never be presented as the lossless current format.
    cy.contains(/Zmiana od następnego utworu/).should('be.visible');
    cy.get('[data-state-text]').should(($el) => {
      expect($el.text(), 'current-format text').to.not.match(/bezstratn/i);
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
    expectCurrentSrcExt('Bezstratna', '02');
    expectSelectedQuality('Bezstratna');
  });

  it('quality: FLAC startup failure falls back to MP3 of the same track, preference kept and MP3 not labelled lossless; total failure is recoverable', () => {
    cy.then(() => {
      failFlac = true;
    });
    selectQuality('Bezstratna');
    clickTrack(0);

    // Fallback target is MP3 (not Opus), same track, actually playing.
    expectPlayingAudio(/\/audio\/01\.mp3$/);
    expectSelectedQuality('Bezstratna');
    // Suggested fallback copy from the brief; MP3 must not read as lossless.
    cy.contains(/Tryb zgodności\s*·\s*MP3/).should('be.visible');
    cy.get('[data-state-text]').should(($el) => {
      expect($el.text(), 'current-format text').to.not.match(/bezstratn/i);
    });
    cy.get('@media.all').should((interceptions) => {
      const flacAttempts = interceptions.filter((i) => /\/01\.flac/.test(i.request.url));
      expect(flacAttempts.length, 'bounded FLAC attempts (exact once is unit-tested)').to.be.gte(1);
      expect(flacAttempts.length, 'bounded FLAC attempts').to.be.lte(3);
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
    expectSelectedQuality('Bezstratna');

    cy.then(() => {
      failSecondTrack = false;
    });
    cy.get('[data-retry]').click();
    expectPlayingAudio(/\/audio\/02\.(flac|mp3)$/);
  });

  it('quality: throwing localStorage does not prevent selecting a quality or playback', () => {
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
      expect($audio.prop('paused'), 'paused').to.eq(false);
      expect($audio.prop('currentSrc'), 'currentSrc').to.match(/\.(flac|mp3)$/);
    });
    cy.get('[data-retry]').should('not.be.visible');
  });
});
