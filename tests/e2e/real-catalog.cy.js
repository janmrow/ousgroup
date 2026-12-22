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
      cy.get(`[data-catalog-link][data-album-id="${id}"]`).click();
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
});
