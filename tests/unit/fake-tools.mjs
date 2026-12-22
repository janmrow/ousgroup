// Installs the orchestration-only fake ffmpeg/ffprobe (tests/fixtures/fake-*.cjs)
// into a temp bin directory and runs a synchronous callback with that bin
// first on PATH. The importer is synchronous, so mutating process.env for the
// duration of the call is safe and restored afterwards (also on throw).
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = fileURLToPath(new URL('../fixtures', import.meta.url));

export function createFakeTools(dir, config) {
  const binDir = join(dir, 'fake-bin');
  mkdirSync(binDir, { recursive: true });
  for (const [fixture, name] of [
    ['fake-ffmpeg.cjs', 'ffmpeg'],
    ['fake-ffprobe.cjs', 'ffprobe'],
  ]) {
    const target = join(binDir, name);
    copyFileSync(join(FIXTURES, fixture), target);
    chmodSync(target, 0o755);
  }
  const configPath = join(dir, 'fake-config.json');
  const statePath = join(dir, 'fake-state.json');
  const logPath = join(dir, 'fake-log.jsonl');
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  writeFileSync(statePath, '{}\n');
  writeFileSync(logPath, '');
  return {
    binDir,
    configPath,
    statePath,
    logPath,
    readLog() {
      if (!existsSync(logPath)) return [];
      return readFileSync(logPath, 'utf8')
        .split('\n')
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line));
    },
  };
}

export function withFakeTools(tools, callback) {
  const keys = ['PATH', 'FAKE_TOOL_CONFIG', 'FAKE_TOOL_STATE', 'FAKE_TOOL_LOG'];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  process.env.PATH = `${tools.binDir}:${previous.get('PATH') ?? ''}`;
  process.env.FAKE_TOOL_CONFIG = tools.configPath;
  process.env.FAKE_TOOL_STATE = tools.statePath;
  process.env.FAKE_TOOL_LOG = tools.logPath;
  try {
    return callback();
  } finally {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

// Convenience views over the JSONL invocation log.
export function ffmpegInvocations(tools) {
  return tools.readLog().filter((entry) => entry.tool === 'ffmpeg');
}

export function encodeInvocations(tools) {
  return ffmpegInvocations(tools).filter((entry) => entry.args.includes('-c:a'));
}

export function argAfter(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
}

export function encodeGainDb(invocation) {
  const filter = argAfter(invocation.args, '-af') || '';
  const match = /volume=(-?[\d.]+)dB/.exec(filter);
  return match ? Number.parseFloat(match[1]) : null;
}

export function encodeInputBase(invocation) {
  const input = argAfter(invocation.args, '-i') || '';
  return input.split('/').pop();
}
