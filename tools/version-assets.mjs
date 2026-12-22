// Stamp one content-derived release token onto the stylesheet reference, the
// module entry script and the transitive player.js import so a new HTML
// document never combines cached assets from two releases.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ROOT = resolve(fileURLToPath(new URL('../site', import.meta.url)));
const HASH_LENGTH = 12;
const PLAYER_IMPORT = /(from\s+['"]\.\/player\.js)(?:\?v=[0-9a-f]+)?(['"])/;
const STYLESHEET_REF = /(<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']styles\.css)(?:\?v=[^"']*)?(["'])/;
const APP_REF = /(<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']app\.js)(?:\?v=[^"']*)?(["'])/;

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, HASH_LENGTH);
}

export function syncAssetVersions(siteRoot = SITE_ROOT, { write = true } = {}) {
  const read = (name) => readFileSync(resolve(siteRoot, name), 'utf8');
  const player = read('player.js');
  const styles = read('styles.css');
  const appJs = read('app.js');
  if (!PLAYER_IMPORT.test(appJs)) {
    throw new Error("site/app.js must import './player.js' with a relative module specifier");
  }
  const unstampedApp = appJs.replace(PLAYER_IMPORT, '$1$2');
  const token = sha256(`${styles}\0${player}\0${unstampedApp}`);
  const nextApp = unstampedApp.replace(PLAYER_IMPORT, `$1?v=${token}$2`);
  const html = read('index.html');
  const nextHtml = html
    .replace(STYLESHEET_REF, `$1?v=${token}$2`)
    .replace(APP_REF, `$1?v=${token}$2`);
  if (!nextHtml.includes(`href="styles.css?v=${token}"`) || !nextHtml.includes(`src="app.js?v=${token}"`)) {
    throw new Error('site/index.html must reference styles.css and the module app.js');
  }
  const changed = [];
  if (nextApp !== appJs) {
    changed.push('app.js');
    if (write) writeFileSync(resolve(siteRoot, 'app.js'), nextApp);
  }
  if (nextHtml !== html) {
    changed.push('index.html');
    if (write) writeFileSync(resolve(siteRoot, 'index.html'), nextHtml);
  }
  return { token, changed };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const check = process.argv.includes('--check');
  try {
    const result = syncAssetVersions(undefined, { write: !check });
    if (check && result.changed.length > 0) {
      console.error(
        `Asset versions out of sync (${result.changed.join(', ')}): run npm run version:assets`,
      );
      process.exitCode = 1;
    } else if (result.changed.length > 0) {
      console.log(`Updated asset versions: ${result.changed.join(', ')} (v=${result.token})`);
    } else {
      console.log(`Asset versions in sync: v=${result.token}`);
    }
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  }
}
