// E2E on real MP3 files: no stubbing of play()/pause().
// The only network stub (404) concerns only the file-error test.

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
    expect($audio.prop('currentSrc'), 'currentSrc').to.include(srcPart);
  });
}

function expectPausedAudio(srcPart) {
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('paused'), 'paused').to.eq(true);
    expect($audio.prop('currentSrc'), 'currentSrc').to.include(srcPart);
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
    cy.intercept('GET', '**/*.mp3', (req) => {
      if (failSecondTrack && req.url.includes('/02.mp3')) {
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

  it('first keyboard play plays a real MP3; pause keeps position, resume continues', () => {
    cy.get('[data-play-toggle]').focus().type('{enter}');

    expectPlayingAudio('/ousgroup/audio/01.mp3');
    cy.get('@media.all').should('have.length.greaterThan', 0);
    expectControlName('[data-play-toggle]', 'Wstrzymaj');

    let atPause = 0;
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentTime'), 'currentTime progress').to.be.gt(0.3);
      atPause = $audio.prop('currentTime');
    });

    cy.get('[data-play-toggle]').click();
    expectPausedAudio('/ousgroup/audio/01.mp3');
    expectControlName('[data-play-toggle]', 'Wznów');

    cy.get('[data-play-toggle]').click();
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('paused'), 'paused').to.eq(false);
      expect($audio.prop('currentSrc'), 'currentSrc').to.include('/ousgroup/audio/01.mp3');
      expect($audio.prop('currentTime'), 'resumed position').to.be.gte(atPause - 0.35);
    });
  });

  it('row click plays the indicated track, clicking the current row pauses/resumes, prev/next switch tracks', () => {
    clickTrack(2);
    expectPlayingAudio('/ousgroup/audio/03.mp3');
    cy.get('[data-track-index="2"]').should('have.attr', 'aria-current', 'true');
    expectControlName('[data-play-toggle]', 'Wstrzymaj');

    clickTrack(2);
    expectPausedAudio('/ousgroup/audio/03.mp3');
    expectControlName('[data-play-toggle]', 'Wznów');

    clickTrack(2);
    expectPlayingAudio('/ousgroup/audio/03.mp3');

    cy.get('[data-next]').click();
    expectPlayingAudio('/ousgroup/audio/04.mp3');
    cy.get('[data-track-index="3"]').should('have.attr', 'aria-current', 'true');

    // Deterministically below the 3 s threshold, regardless of machine speed.
    cy.get('#audio').then(($audio) => {
      $audio.get(0).currentTime = 0.5;
    });
    cy.get('[data-prev]').click();
    expectPlayingAudio('/ousgroup/audio/03.mp3');
    cy.get('[data-track-index="2"]').should('have.attr', 'aria-current', 'true');
  });

  it('natural end advances to the next real track', () => {
    clickTrack(0);
    expectPlayingAudio('/ousgroup/audio/01.mp3');

    seekNearEnd();

    expectPlayingAudio('/ousgroup/audio/02.mp3');
    cy.get('[data-track-index="1"]').should('have.attr', 'aria-current', 'true');
    expectControlName('[data-play-toggle]', 'Wstrzymaj');
    // Re-check the same src: the transition must not add another skip.
    cy.get('#audio').should(($audio) => {
      expect($audio.prop('currentSrc')).to.include('/ousgroup/audio/02.mp3');
    });
  });

  it('after the last track the album ends; a row still plays the indicated track, and the main control replays the album from track 01', () => {
    clickTrack(9);
    expectPlayingAudio('/ousgroup/audio/10.mp3');
    cy.get('[data-next]').should('be.disabled');

    seekNearEnd();
    expectControlName('[data-play-toggle]', 'Odtwórz album ponownie');
    expectPausedAudio('/ousgroup/audio/10.mp3');
    cy.get('[data-track-index="9"]').should('have.attr', 'aria-current', 'true');

    clickTrack(2);
    expectPlayingAudio('/ousgroup/audio/03.mp3');
    cy.get('[data-track-index="2"]').should('have.attr', 'aria-current', 'true');

    clickTrack(9);
    expectPlayingAudio('/ousgroup/audio/10.mp3');
    seekNearEnd();
    expectControlName('[data-play-toggle]', 'Odtwórz album ponownie');

    cy.get('[data-play-toggle]').click();
    expectPlayingAudio('/ousgroup/audio/01.mp3');
    cy.get('[data-track-index="0"]').should('have.attr', 'aria-current', 'true');
    expectControlName('[data-play-toggle]', 'Wstrzymaj');
  });

  it('time slider works with keyboard and mouse once a finite duration is available', () => {
    clickTrack(0);
    expectPlayingAudio('/ousgroup/audio/01.mp3');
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
    expectPausedAudio('/ousgroup/audio/02.mp3');

    cy.then(() => {
      failSecondTrack = false;
    });
    cy.get('[data-retry]').click();
    expectPlayingAudio('/ousgroup/audio/02.mp3');

    cy.then(() => {
      failSecondTrack = true;
    });
    clickTrack(0);
    expectPlayingAudio('/ousgroup/audio/01.mp3');
    clickTrack(1);
    cy.get('[data-retry]').should('be.visible');

    clickTrack(0);
    expectPlayingAudio('/ousgroup/audio/01.mp3');
  });
});
