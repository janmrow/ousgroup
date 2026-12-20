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

// --- Quality control: the app has one native select. ------------------------
function selectQuality(label) {
  const value = label === 'Bezstratna' ? 'bezstratna' : 'wysoka';
  cy.get('[data-quality]').select(label).should('have.value', value);
}

function expectQuality(value) {
  cy.get('[data-quality]').should('have.value', value);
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
    cy.get('[data-quality]').should(($el) => {
      expect(accessibleName($el), 'quality control accessible name').to.eq('Jakość dźwięku');
    });
    cy.get('[data-quality] option').should('have.length', 2);
    cy.get('[data-quality] option').then(($options) => {
      expect($options.map((_, o) => o.textContent.trim()).get()).to.deep.eq(['Wysoka', 'Bezstratna']);
      expect($options.map((_, o) => o.value).get()).to.deep.eq(['wysoka', 'bezstratna']);
    });
    expectQuality('wysoka');
    cy.get('[data-quality-hint]').should('have.text', 'Bardzo dobra jakość · ok. 1,2 MB/min');

    cy.get('[data-quality]').select('Bezstratna').should('have.value', 'bezstratna');
    cy.get('[data-quality-hint]').should('have.text', 'Oryginalna jakość · ok. 6 MB/min');

    cy.get('@media.all').should('have.length', 0);
    cy.get('#audio').should(($audio) => {
      expect($audio.attr('preload'), 'preload').to.eq('none');
      expect($audio.attr('src'), 'no src attribute').to.not.exist;
      expect($audio.prop('currentSrc'), 'currentSrc').to.eq('');
    });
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
    // Exact hint names the loaded Opus, not the pending lossless quality.
    cy.get('[data-quality-hint]').should('have.text', 'Teraz: Opus · zmiana od następnego utworu');
    cy.get('[data-live]').should('have.text', 'Teraz: Opus. Jakość Bezstratna od następnego utworu.');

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

    // Reverting the select to the loaded preference clears pending: the hint
    // is the plain Wysoka one and the live region drops the pending text.
    selectQuality('Wysoka');
    cy.get('[data-quality-hint]').should('have.text', 'Bardzo dobra jakość · ok. 1,2 MB/min');
    cy.get('[data-live]').should('have.text', 'Odtwarzanie: Parabola Lotu.');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still playing after revert').to.eq(false);
      expect($audio.prop('currentSrc'), 'same source after revert').to.eq(srcAtSwitch);
      expect($audio.prop('currentTime'), 'position kept after revert').to.be.gte(timeAtSwitch - 0.35);
    });

    // Re-selecting Bezstratna restores the pending hint/announcement.
    selectQuality('Bezstratna');
    cy.get('[data-quality-hint]').should('have.text', 'Teraz: Opus · zmiana od następnego utworu');
    cy.get('[data-live]').should('have.text', 'Teraz: Opus. Jakość Bezstratna od następnego utworu.');
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'still playing after re-select').to.eq(false);
      expect($audio.prop('currentSrc'), 'same source after re-select').to.eq(srcAtSwitch);
      expect($audio.prop('currentTime'), 'position kept after re-select').to.be.gte(timeAtSwitch - 0.35);
    });

    cy.get('[data-next]').click();
    expectPlayingAudio(/\/audio\/02\.flac$/);
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'FLAC progression on next track').to.be.gt(0.3);
    });
    expectQuality('bezstratna');
    cy.get('[data-quality-hint]').should('have.text', 'Oryginalna jakość · ok. 6 MB/min');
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
    cy.get('[data-quality-hint]').should('have.text', 'Tryb zgodności · MP3');
    // Changing preference while MP3 is loaded shows MP3 as pending; switching
    // back restores compatibility mode and keeps the flow below on Bezstratna.
    selectQuality('Wysoka');
    cy.get('[data-quality-hint]').should('have.text', 'Teraz: MP3 · zmiana od następnego utworu');
    expectQuality('wysoka');
    selectQuality('Bezstratna');
    cy.get('[data-quality-hint]').should('have.text', 'Tryb zgodności · MP3');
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
