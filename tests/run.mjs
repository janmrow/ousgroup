import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServer } from '../tools/serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function run(command, args, env = {}) {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, ...env },
    });
    child.once('error', (error) => {
      console.error(error.message);
      resolveRun(1);
    });
    child.once('exit', (code, signal) => resolveRun(code ?? (signal ? 1 : 0)));
  });
}

async function waitForReady(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        await response.body?.cancel();
        return;
      }
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  throw new Error(`Server did not become ready at ${url}: ${lastError?.message ?? 'timeout'}`);
}

const unitDir = join(ROOT, 'tests', 'unit');
const unitFiles = readdirSync(unitDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join(unitDir, name));
const mobileDir = join(ROOT, 'tests', 'mobile');
const mobileFiles = readdirSync(mobileDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join(mobileDir, name));

let server = null;
let exitCode = 0;

try {
  server = await startServer({ port: 0 });
  await waitForReady(server.url);

  console.log(`\n[node:test] ${unitFiles.length} unit test file(s)`);
  const unitCode = unitFiles.length
    ? await run(process.execPath, ['--test', ...unitFiles])
    : 1;
  if (unitCode !== 0) {
    exitCode = unitCode;
    console.error(`Unit tests failed with exit code ${unitCode}`);
  }

  console.log('\n[Cypress] tests/e2e');
  const cypressBin = join(
    ROOT,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'cypress.cmd' : 'cypress',
  );
  const e2eCode = await run(
    cypressBin,
    ['run', '--browser', 'electron'],
    { CYPRESS_BASE_URL: server.origin },
  );
  if (e2eCode !== 0) {
    exitCode = e2eCode;
    console.error(`Cypress failed with exit code ${e2eCode}`);
  }

  if (mobileFiles.length) {
    console.log('\n[Playwright] mobile Chromium and WebKit bootstrap');
    const mobileCode = await run(process.execPath, ['--test', ...mobileFiles]);
    if (mobileCode !== 0) {
      exitCode = mobileCode;
      console.error(`Mobile browser tests failed with exit code ${mobileCode}`);
    }
  }
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  if (server) await server.close();
}

process.exit(exitCode);
