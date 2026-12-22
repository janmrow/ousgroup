// Asset version consistency: one content-derived release token covers the
// stylesheet reference, module entry and transitive player.js import so a new
// HTML document cannot pair with cached assets from another release.
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { syncAssetVersions } from '../../tools/version-assets.mjs';

const SITE_ROOT = resolve(fileURLToPath(new URL('../../site', import.meta.url)));

test('index.html, app.js and player import carry one matching relative release token and the inline bootstrap fallback', async () => {
  const result = syncAssetVersions(SITE_ROOT, { write: false });
  assert.deepEqual(result.changed, [], 'run npm run version:assets after changing app/player/styles');
  assert.match(result.token, /^[0-9a-f]{12}$/);
  const html = await readFile(join(SITE_ROOT, 'index.html'), 'utf8');
  const app = await readFile(join(SITE_ROOT, 'app.js'), 'utf8');
  assert.ok(html.includes(`href="styles.css?v=${result.token}"`), 'stylesheet is release-versioned');
  assert.ok(html.includes(`src="app.js?v=${result.token}"`), 'module entry is release-versioned');
  assert.ok(
    app.includes(`from './player.js?v=${result.token}'`),
    'transitive player.js import is release-versioned',
  );
  assert.match(html, /window\.OusGroupBootstrap = \{/, 'inline bootstrap fallback present');
  assert.ok(
    html.indexOf('window.OusGroupBootstrap') < html.indexOf('type="module"'),
    'fallback is installed before the module entry can fail',
  );
  assert.ok(
    html.indexOf('window.OusGroupBootstrap') < html.indexOf('href="styles.css'),
    'fallback is installed before the stylesheet so a stalled styles.css cannot block it',
  );
  const srOnlyRule = /<style>[\s\S]*?\.sr-only[\s\S]*?position:\s*absolute/.exec(html);
  assert.ok(srOnlyRule, 'inline .sr-only rule present in index.html');
  assert.ok(
    srOnlyRule.index < html.indexOf('href="styles.css'),
    'inline .sr-only rule appears before the stylesheet link',
  );
  assert.match(html, /<link[^>]*href="styles\.css\?v=[0-9a-f]+"/, 'relative stylesheet URL');
  assert.match(html, /<script[^>]*src="app\.js\?v=[0-9a-f]+"/, 'relative module URL');
});

test('asset version tool detects changed content and stamps a temp site copy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ousgroup-version-assets-'));
  try {
    for (const file of ['index.html', 'app.js', 'player.js', 'styles.css']) {
      await copyFile(join(SITE_ROOT, file), join(dir, file));
    }
    const original = syncAssetVersions(dir, { write: false });
    assert.deepEqual(original.changed, []);
    await writeFile(join(dir, 'app.js'), `${await readFile(join(dir, 'app.js'), 'utf8')}\n// changed\n`);
    const drift = syncAssetVersions(dir, { write: false });
    assert.deepEqual(drift.changed, ['app.js', 'index.html']);
    assert.notEqual(drift.token, original.token, 'changed assets get a new release token');
    syncAssetVersions(dir, { write: true });
    const stamped = syncAssetVersions(dir, { write: false });
    assert.deepEqual(stamped.changed, []);
    assert.equal(stamped.token, drift.token);
    const html = await readFile(join(dir, 'index.html'), 'utf8');
    assert.ok(html.includes(`src="app.js?v=${drift.token}"`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
