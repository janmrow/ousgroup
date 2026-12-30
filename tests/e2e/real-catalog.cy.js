// Real-catalog smoke: no stubbed responses. cy.intercept is used only as a
// pass-through request observer (req.continue()) for audio/artwork counts;
// every catalog, manifest, artwork and audio response is the real file
// served for site/.
//
// The catalog is enumerated dynamically from site/catalog.json (and each
// album.json) read through cy.readFile, so this spec needs no edit when a
// future release is imported: with one album it asserts the direct-album
// shortcut, with two or more it walks the real catalog page and opens every
// real album in order. Nothing here depends on the exact production album
// count, ids beyond the dynamic enumeration, or local paths.
//
// Back artwork is OPTIONAL per album: every toggle/back assertion below is
// conditional on that album's manifest actually carrying artwork.back.
// Albums without one must expose no artwork toggle (and no catalog back
// element) while remaining fully usable — cover reachable, playback and
// navigation intact — so a future release without a back needs no edit.

let realIds = [];
let realManifests = {};

function expectPlaying(urlPart) {
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('paused'), 'paused').to.eq(false);
    expect($audio.prop('currentSrc'), 'currentSrc').to.include(urlPart);
  });
}

function expectPaused(urlPart) {
  cy.get('#audio').should(($audio) => {
    expect($audio.prop('paused'), 'paused').to.eq(true);
    expect($audio.prop('currentSrc'), 'currentSrc').to.include(urlPart);
  });
}

function expectCanPlayAac() {
  cy.window().then((win) => {
    expect(
      win.document.createElement('audio').canPlayType('audio/mp4; codecs="mp4a.40.2"'),
      'precondition: browser can play canonical AAC',
    ).to.not.eq('');
  });
}

const albumPath = (id) => `/albums/${id}`;

// Only `nwp` (when present in the real catalog) has a scoped theme; every
// other/future album and the catalog itself use the default palette.
function expectDefaultTheme() {
  cy.get('html').should(($html) => {
    const el = $html.get(0);
    expect(el.hasAttribute('data-album-theme'), 'no scoped album theme').to.eq(false);
    expect(el.dataset.albumTheme, 'dataset.albumTheme unset').to.eq(undefined);
  });
  cy.get('meta[name="theme-color"]').should('have.attr', 'content', '#072125');
}

function expectAlbumTheme(id) {
  if (id !== 'nwp') {
    expectDefaultTheme();
    return;
  }
  cy.get('html').should(($html) => {
    const el = $html.get(0);
    expect(el.hasAttribute('data-album-theme'), 'nwp: scoped theme present').to.eq(true);
    expect(el.dataset.albumTheme, 'nwp: scoped theme').to.eq('nwp');
    expect(el.getAttribute('data-album-theme'), 'nwp: scoped theme attribute').to.eq('nwp');
  });
  cy.get('meta[name="theme-color"]').should('have.attr', 'content', '#1e1a12');
}

describe('real catalog smoke (unstubbed)', () => {
  before(() => {
    cy.readFile('site/catalog.json').then((catalog) => {
      realIds = catalog.albums;
      const loadNext = (index) => {
        if (index >= realIds.length) return;
        cy.readFile(`site/albums/${realIds[index]}/album.json`).then((manifest) => {
          realManifests[realIds[index]] = manifest;
          loadNext(index + 1);
        });
      };
      loadNext(0);
    });
  });

  beforeEach(() => {
    // Pass-through observers only: responses are never replaced.
    cy.intercept('GET', '**/albums/**/audio/*.m4a', (req) => req.continue()).as('realAudio');
    cy.intercept('GET', '**/albums/**/artwork/*.webp', (req) => req.continue()).as('realArtwork');
  });

  it('walks the real catalog (or the single-album shortcut) and plays track 01 of every real album on its canonical M4A', () => {
    expectCanPlayAac();

    if (realIds.length < 2) {
      // Single-release shortcut: direct album view, no catalog/back link.
      const [onlyId] = realIds;
      const manifest = realManifests[onlyId];
      cy.visit('/ousgroup/');
      cy.get('[data-album-view]').should('be.visible');
      cy.get('[data-catalog-view]').should('be.hidden');
      cy.get('[data-back-link]').should('be.hidden');
      cy.get('[data-artist]').should('have.text', manifest.artist);
      cy.get('[data-album-title]').should('have.text', manifest.title);
      cy.get('@realAudio.all').should('have.length', 0);
      cy.get('[data-play-toggle]').click();
      expectPlaying(`${albumPath(onlyId)}/audio/01.m4a`);
      cy.get('#audio').should(($audio) => {
        expect($audio.prop('currentTime'), 'real track 01 progresses').to.be.gt(0.3);
      });
      cy.get('[data-play-toggle]').click();
      expectPaused(`${albumPath(onlyId)}/audio/01.m4a`);
      return;
    }

    cy.visit('/ousgroup/');
    cy.get('[data-catalog-view]').should('be.visible');
    cy.get('[data-album-view]').should('be.hidden');
    cy.get('[data-player]').should('be.hidden');
    cy.title().should('eq', 'OusGroup');
    expectDefaultTheme();
    cy.get('[data-catalog-view] h1').should('contain.text', 'OusGroup');
    cy.get('[data-catalog-view]').should(($view) => {
      const headings = [...$view.get(0).querySelectorAll('h1, h2, h3')].map((el) =>
        el.textContent.replace(/\s+/g, ' ').trim(),
      );
      expect(headings, 'catalog headings').to.include('Dyskografia');
    });

    // Order, destinations, captions and loaded front covers follow
    // catalog.json + each validated album.json exactly.
    cy.get('[data-catalog-link]').should('have.length', realIds.length);
    cy.get('[data-catalog-link]').should(($links) => {
      expect(
        $links.map((_, el) => el.getAttribute('data-album-id')).get(),
        'catalog order',
      ).to.deep.eq(realIds);
      $links.each((index, el) => {
        const id = realIds[index];
        const manifest = realManifests[id];
        const text = el.textContent.replace(/\s+/g, ' ');
        expect(el.getAttribute('href'), `${id}: href`).to.eq(`?album=${id}`);
        expect(text, `${id}: artist caption`).to.include(manifest.artist);
        expect(text, `${id}: title caption`).to.include(manifest.title);
        expect(text, `${id}: track-count caption`).to.include(String(manifest.tracks.length)).and.match(/utwór|utwory|utworów/);
        expect(text, `${id}: open affordance caption`).to.include('Otwórz album');
        if (manifest.releaseDate) {
          expect(text, `${id}: year caption`).to.include(manifest.releaseDate.slice(0, 4));
        }
        expect(
          el.querySelector('.catalog-year')?.textContent,
          `${id}: year caption is explicit (year or neutral dash)`,
        ).to.eq(manifest.releaseDate ? manifest.releaseDate.slice(0, 4) : '—');
      });
    });

    for (const id of realIds) {
      const manifest = realManifests[id];
      const cover = manifest.artwork.cover;
      const allowedFrontFiles = [cover.src, ...(cover.variants ?? []).map((variant) => variant.src)].map(
        (src) => src.split('/').pop(),
      );
      const backFile = manifest.artwork.back?.src.split('/').pop();
      cy.get(`[data-catalog-link][data-album-id="${id}"] [data-catalog-cover]`).should(
        ($img) => {
          const el = $img.get(0);
          // Loaded check only: with srcset w descriptors + sizes,
          // naturalWidth is density-corrected to the slot width, not the
          // intrinsic manifest width, so it must not be compared to it.
          expect(el.complete, `${id}: front cover complete`).to.eq(true);
          expect(el.naturalWidth, `${id}: front cover loaded`).to.be.gt(0);
          expect(el.naturalHeight, `${id}: front cover loaded (height)`).to.be.gt(0);
          // currentSrc is the browser-selected responsive variant (e.g.
          // cover-640.webp), not necessarily the main cover.webp.
          expect(el.currentSrc, `${id}: front cover variant/main`).to.match(
            new RegExp(`/albums/${id}/artwork/cover(?:-\\d+)?\\.webp$`),
          );
          const currentFile = el.currentSrc.split('/').pop().split('?')[0].split('#')[0];
          expect(allowedFrontFiles, `${id}: currentSrc is a manifest front cover`).to.include(currentFile);
          if (backFile) {
            expect(el.currentSrc, `${id}: currentSrc is not the back cover`).to.not.include(backFile);
            expect(el.getAttribute('src') ?? '', `${id}: src is not the back cover`).to.not.include(backFile);
          }
          // Reserved dimensions are the manifest content attributes; the
          // width/height IDL properties reflect rendered CSS size when visible.
          expect(el.getAttribute('width'), `${id}: manifest width attribute`).to.eq(String(cover.width));
          expect(el.getAttribute('height'), `${id}: manifest height attribute`).to.eq(String(cover.height));
          const srcset = el.getAttribute('srcset') ?? '';
          if (backFile) {
            expect(srcset, `${id}: srcset has no back cover`).to.not.include(backFile);
          }
          const variants = cover.variants ?? [];
          if (variants.length > 0) {
            for (const variant of variants) {
              expect(srcset, `${id}: srcset has ${variant.src}`).to.include(variant.src.split('/').pop());
              expect(srcset, `${id}: srcset width`).to.include(`${variant.width}w`);
            }
            expect(el.getAttribute('sizes'), `${id}: sizes present`).to.be.a('string').and.not.empty;
          }
        },
      );
    }

    // Catalog back artwork is present but unloaded on entry (no src, front
    // side) exactly for albums whose manifest carries a back; albums
    // without one get no back element.
    for (const id of realIds) {
      const back = realManifests[id].artwork.back;
      const link = `[data-catalog-link][data-album-id="${id}"]`;
      if (back) {
        cy.get(`${link} [data-catalog-back]`).should(($img) => {
          expect($img.attr('src'), `${id}: catalog back has no src before hover/toggle`).to.not.exist;
          expect($img.prop('naturalWidth'), `${id}: catalog back not loaded on entry`).to.eq(0);
        });
        cy.get(`${link} .catalog-cover`).should('have.attr', 'data-artwork-side', 'front');
      } else {
        cy.get(`${link} [data-catalog-back]`).should('not.exist');
      }
    }

    // Only front-cover artwork may load on the catalog: never a back cover.
    cy.get('@realArtwork.all').should((interceptions) => {
      for (const interception of interceptions) {
        for (const id of realIds) {
          const back = realManifests[id].artwork.back?.src;
          if (back) {
            expect(
              interception.request.url,
              `${id}: no back-art download on the catalog`,
            ).to.not.include(back.split('/').pop());
          }
        }
      }
    });
    // Browsing the catalog fetched no audio at all.
    cy.get('@realAudio.all').should('have.length', 0);

    // Open every real album in catalog order: idle on entry (no audio for
    // that album requested yet), explicit play progresses on its own
    // canonical track 01 M4A, pause, then return via the back link.
    for (const id of realIds) {
      const manifest = realManifests[id];
      // DOM click avoids Cypress's synthetic mouse hover, which on a
      // hover-capable pointer legitimately previews the catalog back cover.
      cy.get(`[data-catalog-link][data-album-id="${id}"]`).then(($link) => {
        $link.get(0).click();
      });
      cy.get('[data-album-view]').should('be.visible');
      cy.get('[data-artist]').should('have.text', manifest.artist);
      cy.get('[data-album-title]').should('have.text', manifest.title);
      cy.location().should((loc) => {
        expect(loc.search).to.eq(`?album=${id}`);
      });
      // Scoped theme only for nwp when present; any other album (and the
      // catalog above) uses the default, with no leak from a prior album.
      expectAlbumTheme(id);
      cy.get('@realAudio.all').should((interceptions) => {
        for (const interception of interceptions) {
          expect(
            interception.request.url,
            `${id}: opening the album fetched no audio for it yet`,
          ).to.not.include(`${albumPath(id)}/audio/`);
        }
      });
      cy.get('#audio').should(($audio) => {
        expect($audio.prop('paused'), `${id}: idle on entry`).to.eq(true);
        expect($audio.prop('src'), `${id}: no source on entry`).to.eq('');
      });

      // Direct album entry must not download the back; the toggle (only
      // when the manifest has one) loads it on demand at manifest size,
      // flips side/label, and returns to front.
      const manifestBack = manifest.artwork.back;
      if (manifestBack) {
        cy.get('@realArtwork.all').should((interceptions) => {
          for (const interception of interceptions) {
            expect(
              interception.request.url,
              `${id}: no back download on album entry before toggle`,
            ).to.not.include(`/${id}/${manifestBack.src}`);
          }
        });
        cy.get('[data-cover-stage]').should('have.attr', 'data-artwork-side', 'front');
        cy.get('[data-artwork-toggle]')
          .should('be.visible')
          .and('have.attr', 'aria-label', 'Obróć na tylną okładkę');
        cy.get('[data-cover-back]').should(($img) => {
          expect($img.attr('src'), `${id}: album back has no src before toggle`).to.not.exist;
        });
        cy.get('[data-artwork-toggle]').click();
        cy.get('[data-cover-stage]').should('have.attr', 'data-artwork-side', 'back');
        cy.get('[data-artwork-toggle]').should('have.attr', 'aria-label', 'Obróć na przednią okładkę');
        cy.get('[data-cover-back]').should(($img) => {
          const el = $img.get(0);
          expect(el.complete, `${id}: back complete after toggle`).to.eq(true);
          expect(el.naturalWidth, `${id}: back natural width matches manifest`).to.eq(manifestBack.width);
          expect(el.naturalHeight, `${id}: back natural height matches manifest`).to.eq(manifestBack.height);
          expect(el.ownerDocument.defaultView.getComputedStyle(el).objectFit, `${id}: back object-fit`).to.eq('contain');
        });
        cy.get('[data-artwork-toggle]').click();
        cy.get('[data-cover-stage]').should('have.attr', 'data-artwork-side', 'front');
        cy.get('[data-artwork-toggle]').should('have.attr', 'aria-label', 'Obróć na tylną okładkę');
      } else {
        // No back in the manifest: no toggle is exposed and the stage
        // stays front; the play/pause assertions below prove the album
        // remains fully usable.
        cy.get('[data-artwork-toggle]').should('not.be.visible');
        cy.get('[data-cover-stage]').should('have.attr', 'data-artwork-side', 'front');
        cy.get('[data-cover]').should('be.visible');
      }

      cy.get('[data-play-toggle]').click();
      expectPlaying(`${albumPath(id)}/audio/01.m4a`);
      cy.get('#audio').should(($audio) => {
        expect($audio.prop('currentTime'), `${id}: real track 01 progresses`).to.be.gt(0.3);
      });
      cy.get('[data-play-toggle]').click();
      expectPaused(`${albumPath(id)}/audio/01.m4a`);

      cy.get('[data-back-link]').click();
      cy.get('[data-catalog-view]').should('be.visible');
      // Returning to the catalog resets any scoped album theme.
      expectDefaultTheme();
      cy.get('[data-player]').should('be.hidden');
      cy.get('#audio').should(($audio) => {
        expect($audio.prop('paused'), `${id}: silent back on the catalog`).to.eq(true);
        expect($audio.prop('src'), `${id}: source cleared on the catalog`).to.eq('');
      });
    }
  });

  it('keeps complete real album covers above the transport with manifest proportions on desktop and 320px phone', () => {
    for (const viewport of [
      { width: 1280, height: 720 },
      { width: 320, height: 568 },
    ]) {
      cy.viewport(viewport.width, viewport.height);
      for (const id of realIds) {
        const manifest = realManifests[id];
        cy.visit(`/ousgroup/?album=${id}`);
        cy.get('[data-album-view]').should('be.visible');
        cy.get('[data-cover]').should('be.visible');
        cy.get('[data-cover]').should(($img) => {
          expect($img.prop('complete'), `${id}: cover complete`).to.eq(true);
          expect($img.prop('naturalWidth'), `${id}: cover loaded`).to.be.gt(0);
        });
        cy.window().should((win) => {
          const img = win.document.querySelector('[data-cover]').getBoundingClientRect();
          const figure = win.document.querySelector('[data-cover-figure]').getBoundingClientRect();
          const transport = win.document.querySelector('[data-player]').getBoundingClientRect();
          expect(
            transport.top - figure.bottom,
            `${id} at ${viewport.width}x${viewport.height}: complete cover clears transport`,
          ).to.be.gte(8);
          const manifestRatio = manifest.artwork.cover.width / manifest.artwork.cover.height;
          expect(
            img.width / img.height,
            `${id} at ${viewport.width}x${viewport.height}: rendered aspect matches manifest`,
          ).to.be.closeTo(manifestRatio, 0.02);
        });
        cy.get('#audio').should(($audio) => {
          expect($audio.prop('paused'), `${id}: idle on direct entry`).to.eq(true);
          expect($audio.prop('src'), `${id}: no audio source on direct entry`).to.eq('');
        });
      }
    }
  });

  it('short landscape viewports keep a meaningful main cover at natural proportions, fully reachable by scrolling above the transport, and resizing back to portrait restores it', () => {
    // Height-driven .cover max-width previously collapsed here (0px wide
    // at 1024x360, ~38-51px at 568x320/915x412 in Chromium) while the
    // 1280x720 and 320x568 checks above stayed green. 120px is a practical
    // floor: well clear of the collapsed sizes, well under the available
    // column width; fully-above-transport after scrolling bounds the top
    // end at these heights without requiring the whole intro above the fold.
    const MIN_COVER_WIDTH = 120;
    for (const id of realIds) {
      const manifest = realManifests[id];
      const manifestRatio = manifest.artwork.cover.width / manifest.artwork.cover.height;

      const expectCoverReachable = (viewportLabel) => {
        cy.get('[data-cover]').scrollIntoView();
        cy.window().should((win) => {
          const doc = win.document;
          const img = doc.querySelector('[data-cover]').getBoundingClientRect();
          const transport = doc.querySelector('[data-player]').getBoundingClientRect();
          expect(img.width, `${id} ${viewportLabel}: meaningful rendered cover width`).to.be.gte(MIN_COVER_WIDTH);
          expect(img.width, `${id} ${viewportLabel}: cover bounded by available width`).to.be.lte(
            win.innerWidth - 16,
          );
          expect(img.height, `${id} ${viewportLabel}: cover height`).to.be.gt(0);
          expect(
            img.width / img.height,
            `${id} ${viewportLabel}: rendered aspect matches manifest`,
          ).to.be.closeTo(manifestRatio, 0.02);
          expect(img.top, `${id} ${viewportLabel}: full artwork reachable (top)`).to.be.gte(-1);
          expect(
            img.bottom,
            `${id} ${viewportLabel}: full artwork reachable above the transport`,
          ).to.be.lte(transport.top + 1);
          expect(doc.documentElement.scrollWidth, `${id} ${viewportLabel}: no horizontal overflow`).to.be.lte(
            win.innerWidth + 1,
          );
        });
      };

      // UX blocker: a multi-line title must not push .album-meta under the
      // fixed transport at scroll 0 in short landscape (bisected glyphs at
      // 1024x360). Checked before any cover scrolling, at both heights.
      const expectAlbumMetaClearAtScrollTop = (viewportLabel) => {
        cy.scrollTo('top');
        cy.window().should((win) => {
          const doc = win.document;
          const meta = doc.querySelector('[data-album-meta]').getBoundingClientRect();
          const transport = doc.querySelector('[data-player]').getBoundingClientRect();
          expect(win.scrollY, `${id} ${viewportLabel}: album meta checked at scroll top`).to.be.lte(1);
          expect(meta.height, `${id} ${viewportLabel}: album meta height`).to.be.gt(0);
          expect(meta.top, `${id} ${viewportLabel}: album meta top inside viewport`).to.be.gte(0);
          expect(meta.bottom, `${id} ${viewportLabel}: album meta fully above transport`).to.be.lte(
            transport.top - 4,
          );
          const stage = doc.querySelector('[data-cover-stage]').getBoundingClientRect();
          expect(stage.top, `${id} ${viewportLabel}: cover stage top inside viewport`).to.be.gte(0);
          expect(
            stage.bottom,
            `${id} ${viewportLabel}: complete cover stage clear above transport at scroll top`,
          ).to.be.lte(transport.top - 4);
          // Back artwork is optional: only albums whose manifest has one
          // expose a toggle (44px+, fully clear of the transport here).
          // Albums without a back must not expose it at all, while the
          // stage/cover checks around this block prove full usability.
          const toggle = doc.querySelector('[data-artwork-toggle]');
          if (manifest.artwork.back) {
            expect(toggle.hidden, `${id} ${viewportLabel}: artwork toggle available`).to.eq(false);
            const toggleRect = toggle.getBoundingClientRect();
            expect(toggleRect.width, `${id} ${viewportLabel}: artwork toggle touch width`).to.be.gte(44);
            expect(toggleRect.height, `${id} ${viewportLabel}: artwork toggle touch height`).to.be.gte(44);
            expect(toggleRect.top, `${id} ${viewportLabel}: artwork toggle top inside viewport`).to.be.gte(0);
            expect(
              toggleRect.bottom,
              `${id} ${viewportLabel}: artwork toggle clear above transport at scroll top`,
            ).to.be.lte(transport.top - 4);
            expect(toggleRect.left, `${id} ${viewportLabel}: artwork toggle inside viewport`).to.be.gte(0);
            expect(toggleRect.right, `${id} ${viewportLabel}: artwork toggle inside viewport (right)`).to.be.lte(
              win.innerWidth + 1,
            );
          } else {
            expect(!toggle || toggle.hidden, `${id} ${viewportLabel}: no artwork toggle without back artwork`).to.eq(true);
            expect(
              doc.querySelector('[data-cover-stage]').dataset.artworkSide,
              `${id} ${viewportLabel}: stage stays front without back artwork`,
            ).to.eq('front');
          }
        });
      };

      cy.viewport(568, 320);
      cy.visit(`/ousgroup/?album=${id}`);
      cy.get('[data-album-view]').should('be.visible');
      cy.get('[data-cover]').should('be.visible');
      cy.get('[data-cover]').should(($img) => {
        expect($img.prop('complete'), `${id} 568x320: cover complete`).to.eq(true);
        expect($img.prop('naturalWidth'), `${id} 568x320: cover loaded`).to.be.gt(0);
      });
      expectAlbumMetaClearAtScrollTop('568x320');
      expectCoverReachable('568x320');

      // Past the intro: first track row and transport controls are
      // reachable by natural scrolling at this height (touch-sized play).
      cy.get('[data-track-index="0"]').scrollIntoView();
      cy.window().should((win) => {
        const doc = win.document;
        const row = doc.querySelector('[data-track-index="0"]').getBoundingClientRect();
        const transport = doc.querySelector('[data-player]').getBoundingClientRect();
        const play = doc.querySelector('[data-play-toggle]').getBoundingClientRect();
        expect(row.top, `${id} 568x320: first track reachable (top)`).to.be.gte(-1);
        expect(row.bottom, `${id} 568x320: first track reachable above transport`).to.be.lte(transport.top + 1);
        expect(play.width, `${id} 568x320: play toggle touch width`).to.be.gte(40);
        expect(play.height, `${id} 568x320: play toggle touch height`).to.be.gte(40);
        expect(play.top, `${id} 568x320: play toggle inside viewport`).to.be.gte(-1);
        expect(play.bottom, `${id} 568x320: play toggle inside viewport (bottom)`).to.be.lte(win.innerHeight + 1);
      });

      // Wider short landscape hits the desktop/sticky-intro sizing path.
      cy.viewport(1024, 360);
      expectAlbumMetaClearAtScrollTop('1024x360');
      expectCoverReachable('1024x360');

      // Rotate/resize back to portrait on the same document: the tall
      // layout's sizing returns (no reload, cover still loaded).
      cy.viewport(320, 568);
      cy.get('[data-cover]').should(($img) => {
        expect($img.prop('complete'), `${id} back at 320x568: cover still complete`).to.eq(true);
        expect($img.prop('naturalWidth'), `${id} back at 320x568: cover still loaded`).to.be.gt(0);
      });
      cy.window().should((win) => {
        const doc = win.document;
        const img = doc.querySelector('[data-cover]').getBoundingClientRect();
        expect(img.width, `${id} back at 320x568: cover width restored`).to.be.gte(MIN_COVER_WIDTH);
        expect(img.width / img.height, `${id} back at 320x568: aspect restored`).to.be.closeTo(
          manifestRatio,
          0.02,
        );
        expect(img.left, `${id} back at 320x568: cover inside viewport`).to.be.gte(0);
        expect(img.right, `${id} back at 320x568: cover inside viewport (right)`).to.be.lte(win.innerWidth + 1);
        expect(doc.documentElement.scrollWidth, `${id} back at 320x568: no horizontal overflow`).to.be.lte(
          win.innerWidth + 1,
        );
      });
    }
  });
});
