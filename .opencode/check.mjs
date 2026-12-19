import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'

const json = (...args) => JSON.parse(execFileSync('opencode', args, {
  encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024
}))
const provider = 'opencode-go'
const deepseek = 'deepseek-v4.1-flash'
const muse = 'muse-ember-1.1'
const ui = 'impeccable-ousgroup'
const skillsByRole = { developer: [ui, 'ponytail'], reviewer: ['ponytail-review'], tester: ['ponytail'], ux: [ui] }
const expected = { developer: deepseek, reviewer: deepseek, tester: muse, ux: muse }
const allSkills = ['ponytail', 'ponytail-review', ui]
const subagents = ['tester', 'reviewer', 'ux']
const deniedSubagents = ['general', 'explore', 'build']

// Mirrors OpenCode 2.6.4 Wildcard.match: anchored * and ? wildcards, slash
// normalization, and a trailing " *" that also matches a command without arguments.
const matches = (pattern, value, ignoreCase = process.platform === 'win32') => {
  const normalized = value.replaceAll('\\', '/')
  let escaped = pattern
    .replaceAll('\\', '/')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  if (escaped.endsWith(' .*')) escaped = escaped.slice(0, -3) + '( .*)?'
  return new RegExp('^' + escaped + '$', ignoreCase ? 'si' : 's').test(normalized)
}
const pathActions = new Set(['external_directory', 'read', 'edit'])
const ignoresCase = action => pathActions.has(action)
  ? process.platform === 'darwin' || process.platform === 'win32'
  : process.platform === 'win32'
const effectOf = (rules, action, resource, fallback = 'ask') => {
  let effect = fallback
  for (const rule of rules) {
    if (matches(rule.action, action) && matches(rule.resource, resource, ignoresCase(action))) effect = rule.effect
  }
  return effect
}
const effectOfAll = (rules, action, resources, fallback = 'ask') => {
  const effects = resources.map(resource => effectOf(rules, action, resource, fallback))
  if (effects.includes('deny')) return 'deny'
  if (effects.includes('ask')) return 'ask'
  return 'allow'
}
const hardPolicy = (policies, action, resources) => {
  for (const resource of resources) {
    const statement = policies.findLast(rule => rule.action === 'tool.use' &&
      matches(rule.resource, action + ':' + resource, ignoresCase(action)))
    if (statement?.effect === 'deny') return 'deny'
  }
  return undefined
}
const effective = (rules, policies, action, resources) => {
  const permission = effectOfAll(rules, action, resources)
  if (permission === 'deny') return 'deny'
  if (hardPolicy(policies, action, resources) === 'deny') return 'deny'
  return permission
}

// Permission semantics regression checks for the local evaluator.
assert.equal(matches('git status *', 'git status'), true, 'trailing * must match no-argument command')
assert.equal(matches('git status *', 'git status --short'), true, 'trailing * must match arguments')
assert.equal(matches('git status --short', 'git status --long'), false, 'exact match must stay anchored')
assert.equal(matches('git diff ??', 'git diff ab'), true, '? must match one character')
assert.equal(matches('git diff ??', 'git diff abc'), false)
assert.equal(matches('src/*', 'src\\file'), true, 'backslashes are normalized')
assert.equal(matches('A*', 'abc', true), true)
assert.equal(matches('A*', 'abc', false), false)
assert.equal(effectOf([
  { action: 'shell', resource: '*', effect: 'deny' },
  { action: 'shell', resource: 'git status *', effect: 'allow' }
], 'shell', 'git status --short'), 'allow', 'last matching rule wins')
assert.equal(effectOf([
  { action: 'shell', resource: 'git status *', effect: 'allow' },
  { action: 'shell', resource: '*', effect: 'deny' }
], 'shell', 'git status --short'), 'deny', 'later rules override earlier ones')
assert.equal(effectOfAll([
  { action: 'shell', resource: 'git *', effect: 'allow' },
  { action: 'shell', resource: 'rm *', effect: 'ask' }
], 'shell', ['git status', 'rm scratch']), 'ask', 'any ask across resources asks')
assert.equal(effectOfAll([
  { action: 'shell', resource: 'git *', effect: 'allow' },
  { action: 'shell', resource: 'sudo *', effect: 'deny' }
], 'shell', ['git status', 'sudo id']), 'deny', 'any deny across resources denies')

const config = JSON.parse(readFileSync('opencode.jsonc', 'utf8'))
assert.equal(config.default_agent, 'developer')
assert.equal(config.model, provider + '/' + deepseek)
assert.equal(config.experimental.subagent_depth, 1)

const policies = config.policies ?? []
const providerEffect = id => effectOf(policies, 'provider.use', id, 'allow')
assert.equal(providerEffect(provider), 'allow', 'Go provider must be allowed')
assert.equal(providerEffect('non-go-provider'), 'deny', 'non-Go provider must be denied')
assert.deepEqual(
  policies.filter(p => p.action === 'provider.use' && p.effect === 'allow').map(p => p.resource),
  [provider],
  'only the Go provider may be allowed'
)
for (const [action, resource] of [
  ['read', '.env'], ['read', 'nested/.env.local'], ['read', 'secrets/auth.json'], ['read', 'keys/probe.pem'],
  ['edit', '.env'], ['edit', 'nested/.env.local'], ['edit', 'secrets/auth.json'], ['edit', 'keys/probe.pem']
]) {
  assert.equal(hardPolicy(policies, action, [resource]), 'deny', 'hard policy must deny ' + action + ' ' + resource)
}
for (const cmd of [
  'git push origin main', 'git push main', 'git push -u origin main',
  'git push origin main --force', 'git push origin HEAD:main', 'git push origin refs/heads/main',
  'git push --force origin feature', 'git push -f origin feature', 'git push -uf origin feature',
  'git push origin -uf feature', 'git push origin +feature', 'git push +feature',
  'git push --mirror origin', 'git push --all origin',
  'gh pr merge 1', 'git reset --hard HEAD~1', 'git clean -fd',
  'git diff --output=/tmp/probe', 'git log --output=/tmp/probe --oneline',
  'git show --output=/tmp/probe HEAD', 'git diff --ext-diff main..HEAD',
  'git diff --textconv main..HEAD', 'git diff --no-index /tmp/a /tmp/b',
  'sudo id', 'doas id', 'su -'
]) {
  assert.equal(hardPolicy(policies, 'shell', [cmd]), 'deny', 'hard policy must deny ' + cmd)
}
for (const cmd of [
  'git push origin domain', 'git push origin feature/main', 'git push --follow-tags origin feature'
]) {
  assert.equal(hardPolicy(policies, 'shell', [cmd]), undefined, 'hard policy must not block ' + cmd)
}

const visible = output => output.filter(a => !a.hidden)
const agents = visible(json('debug', 'agents', '--standalone'))
assert.deepEqual(agents.map(a => a.id).sort(), Object.keys(expected).sort())
for (const { id, mode, model, permissions } of agents) {
  assert.equal(mode, id === 'developer' ? 'primary' : 'subagent', id)
  assert.deepEqual([model.providerID, model.id, model.variant], [provider, expected[id], 'max'], id)
  const denyStart = permissions.findLastIndex(r => r.action === '*' && r.resource === '*' && r.effect === 'deny')
  assert.ok(denyStart >= 0, id + ' is missing default deny')
  const grants = permissions.slice(denyStart + 1).filter(r => r.effect !== 'deny')
  assert.ok(!grants.some(r => r.action === '*'), id + ' must not have a blanket allow after default deny')
  assert.ok(!grants.some(r => r.action === 'external_directory' && r.effect === 'allow'), id + ' must not auto-allow external directories')
  assert.ok(!grants.some(r => r.action === 'shell' && r.effect === 'allow' && /^\*+(?: \*)?$/.test(r.resource)), id + ' must not allow all shell')
  const shell = (...resources) => effective(permissions, policies, 'shell', resources)
  const effect = (action, ...resources) => effective(permissions, policies, action, resources)
  for (const [action, resource] of [['read', 'AGENTS.md'], ['glob', '**/*'], ['grep', 'probe']]) {
    assert.equal(effect(action, resource), 'allow', id + ' must allow ' + action)
  }
  for (const skill of allSkills) {
    assert.equal(effect('skill', skill) === 'allow', skillsByRole[id].includes(skill), id + ' skill ' + skill)
  }
  for (const target of [...subagents, ...deniedSubagents]) {
    assert.equal(effect('subagent', target) === 'allow', id === 'developer' && subagents.includes(target), id + ' subagent ' + target)
  }
  for (const [action, resource] of [
    ['read', '.env'], ['read', 'nested/.env.local'], ['read', 'secrets/auth.json'], ['read', 'keys/probe.pem'],
    ['edit', '.env'], ['edit', 'nested/.env.local'], ['edit', 'secrets/auth.json'], ['edit', 'keys/probe.pem']
  ]) {
    assert.equal(effect(action, resource), 'deny', id + ' must not access protected ' + resource)
  }
  assert.equal(effect('read', '.env.example'), 'allow', id + ' must read .env.example template')
  assert.equal(effect('edit', '.env.example') === 'allow', id === 'developer', id + ' .env.example edit')
  if (id === 'developer') {
    assert.equal(effect('external_directory', '/tmp/opencode/probe'), 'ask', 'developer external directory must require approval')
    for (const cmd of [
      'git status', 'git status --short', 'git status --long', 'git diff', 'git diff --check',
      'git diff --cached', 'git diff --stat HEAD', 'git log', 'git log --oneline -5',
      'git log --oneline 2>&1', 'git show --stat HEAD', 'git rev-parse HEAD', 'git rev-parse main',
      'git rev-parse 705d2bdf075923cf1e2051a4a3f33f5513ae5303', 'git ls-files',
      'git merge-base main HEAD', 'git rev-list --count main..HEAD', 'git branch --show-current',
      'git remote -v', 'git fetch origin', 'git add -- AGENTS.md', 'git add AGENTS.md',
      'git commit -m probe', 'git commit -am probe', 'git switch -c probe', 'git switch --create probe',
      'git checkout -b probe', 'git merge --ff-only origin/main',
      'node .opencode/check.mjs', 'node .opencode/check.mjs 2>&1', 'node --test', 'node --test tests/probe.test.mjs',
      'npm test', 'npm test -- --watch', 'npm run lint', 'npm run build', 'npm run format',
      'npm run dev', 'npm start', 'python3 -m http.server 8000', 'ls -la', 'pwd', 'file README.md',
      'ffprobe album.wav', 'ffmpeg -i album.wav album.mp3',
      'magick cover.png -resize 800x800 cover.webp', 'convert cover.png cover.webp', 'identify cover.png',
      'zipinfo assets.zip', 'unzip -l assets.zip', 'zip -r assets.zip cover.png', 'unzip assets.zip',
      'tar -tf assets.tar.gz', 'tar -xf assets.tar.gz', 'tar -xzf assets.tar.gz', 'tar -czf assets.tar.gz cover.png',
      'opencode --version'
    ]) {
      assert.equal(shell(cmd), 'allow', 'developer routine command must be allowed: ' + cmd)
    }
    for (const cmd of [
      'git push origin feature', 'git push origin feature/main', 'git push origin domain',
      'git push --follow-tags origin feature'
    ]) {
      assert.equal(shell(cmd), 'ask', 'developer non-main push requires approval: ' + cmd)
    }
    assert.equal(effect('webfetch', 'https://opencode.ai/docs/permissions/'), 'allow', 'developer public docs fetch must be allowed')
    assert.notEqual(effect('webfetch', 'http://example.com/'), 'allow', 'non-HTTPS fetch must not be auto-allowed')
    assert.equal(shell('git status --short', 'git diff --check', 'git rev-parse HEAD'), 'allow', 'compound allowed subcommands are allowed')
    assert.equal(shell('git status --short', 'touch probe'), 'ask', 'compound with unapproved subcommand asks')
    assert.equal(shell('git status --short', 'sudo id'), 'deny', 'compound with denied subcommand is denied')
    assert.equal(shell('git status --short $(touch probe)', 'touch probe'), 'ask', 'nested command substitutions are checked')
    for (const cmd of [
      'printf probe', 'touch /tmp/probe', 'rm -rf probe', 'curl https://example.com',
      'python3 -c "print(1)"', 'node -e "process.exit(0)"', 'npm install', 'npm publish', 'npm unpublish',
      'gh pr create --fill', 'git checkout -- AGENTS.md', 'git branch -D probe',
      'git switch --discard-changes main', 'git status --short > /tmp/probe', 'git log --oneline > probe',
      'git log --oneline 1>probe', 'git log --oneline 2>probe', 'git log --oneline 0>probe',
      'git log --oneline 2>>probe', 'git log --oneline 2>/tmp/probe', 'git log --oneline 2> /tmp/probe',
      'git log --oneline < /tmp/probe', 'git log --oneline 0<probe'
    ]) {
      assert.notEqual(shell(cmd), 'allow', 'developer must not auto-allow: ' + cmd)
    }
    for (const cmd of [
      'git push origin main', 'git push main', 'git push -u origin main',
      'git push origin main --force', 'git push origin HEAD:main', 'git push origin refs/heads/main',
      'git push --force origin feature', 'git push -f origin feature', 'git push -uf origin feature',
      'git push origin -uf feature', 'git push origin +feature', 'git push +feature',
      'git push --mirror origin', 'git push --all origin',
      'gh pr merge 1', 'git reset --hard HEAD~1', 'git clean -fd',
      'git diff --output=/tmp/probe', 'git log --output=/tmp/probe --oneline',
      'git show --output=/tmp/probe HEAD', 'git diff --ext-diff main..HEAD',
      'git diff --textconv main..HEAD', 'git diff --no-index /tmp/a /tmp/b',
      'sudo id', 'doas id', 'su -'
    ]) {
      assert.equal(shell(cmd), 'deny', 'developer must be hard-denied: ' + cmd)
    }
  } else if (id === 'tester') {
    assert.equal(effect('edit', 'tests/nested/probe.mjs'), 'allow', 'tester must edit nested tests')
    for (const path of ['tests/probe.test.js', 'tests/unit/probe.mjs']) {
      assert.equal(effect('edit', path), 'allow', 'tester must edit ' + path)
    }
    for (const path of ['tests', 'opencode.jsonc', 'AGENTS.md', 'src/app.js']) {
      assert.equal(effect('edit', path), 'deny', 'tester must not edit ' + path)
    }
    assert.equal(effect('external_directory', '/tmp/opencode/probe'), 'deny', 'tester external directory must be denied')
    for (const cmd of ['git status --short', 'git rev-parse HEAD', 'git log --oneline -5', 'git diff --stat HEAD']) {
      assert.equal(shell(cmd), 'allow', 'tester read-only inspection: ' + cmd)
    }
    for (const cmd of [
      'printf probe', 'node --test', 'touch probe', 'git add -- AGENTS.md', 'git commit -m probe',
      'git push origin feature', 'git status --short > probe', 'git log --oneline 2>/tmp/probe'
    ]) {
      assert.equal(shell(cmd), 'deny', 'tester restricted shell: ' + cmd)
    }
  } else if (id === 'reviewer') {
    for (const path of ['AGENTS.md', 'opencode.jsonc', 'tests/nested/probe.mjs', 'src/app.js']) {
      assert.equal(effect('edit', path), 'deny', 'reviewer must be read-only: ' + path)
    }
    assert.equal(effect('external_directory', '/tmp/opencode/probe'), 'deny', 'reviewer external directory must be denied')
    for (const cmd of [
      'git status --short', 'git status --short --branch', 'git rev-parse HEAD', 'git rev-parse main',
      'git rev-parse 705d2bdf075923cf1e2051a4a3f33f5513ae5303', 'git log --oneline -5',
      'git log --oneline main..HEAD', 'git show --stat HEAD', 'git show HEAD:opencode.jsonc',
      'git diff --no-ext-diff --no-textconv main..HEAD --',
      'git diff --no-ext-diff --no-textconv --stat main..HEAD --',
      'git diff --no-ext-diff --no-textconv 705d2bdf075923cf1e2051a4a3f33f5513ae5303..HEAD --',
      'git diff --no-ext-diff --no-textconv --stat 705d2bdf075923cf1e2051a4a3f33f5513ae5303..HEAD --',
      'git merge-base --is-ancestor main HEAD', 'git rev-list --count main..HEAD',
      'git ls-files', 'git branch --show-current', 'git remote -v'
    ]) {
      assert.equal(shell(cmd), 'allow', 'reviewer must inspect: ' + cmd)
    }
    for (const cmd of [
      'git add -- AGENTS.md', 'git commit -m probe', 'printf probe', 'node --test', 'touch probe',
      'git push origin feature', 'git log --oneline > probe', 'git log --oneline 2>&1',
      'git log --oneline 2>/tmp/probe', 'git status --short > /tmp/probe',
      'git diff --output=/tmp/probe main..HEAD --', 'git log --output=/tmp/probe --oneline',
      'git show --output=/tmp/probe HEAD', 'git diff --ext-diff main..HEAD', 'git diff --textconv main..HEAD',
      'git diff --no-index /tmp/a /tmp/b', 'git reset --hard HEAD~1', 'sudo id', 'doas id', 'su -'
    ]) {
      assert.equal(shell(cmd), 'deny', 'reviewer must stay read-only: ' + cmd)
    }
    assert.equal(shell('git diff --no-ext-diff --no-textconv main..HEAD --', 'touch probe'), 'deny', 'reviewer nested substitution must deny')
  } else if (id === 'ux') {
    for (const path of ['AGENTS.md', 'opencode.jsonc', 'tests/nested/probe.mjs', 'renders/phone.png']) {
      assert.equal(effect('edit', path), 'deny', 'ux must be read-only: ' + path)
    }
    assert.equal(effect('read', 'renders/phone.png'), 'allow', 'ux must read project evidence')
    assert.equal(effect('external_directory', '/tmp/opencode/probe'), 'deny', 'ux external directory must be denied')
    for (const cmd of ['git status --short', 'git rev-parse HEAD']) {
      assert.equal(shell(cmd), 'allow', 'ux read-only inspection: ' + cmd)
    }
    for (const cmd of [
      'printf probe', 'node --test', 'touch probe', 'git add -- AGENTS.md', 'git commit -m probe',
      'git push origin feature', 'git status --short > probe', 'git log --oneline 2>/tmp/probe'
    ]) {
      assert.equal(shell(cmd), 'deny', 'ux restricted shell: ' + cmd)
    }
  }
}
assert.deepEqual(visible(json('debug', 'agents')), agents, 'Shared server differs from standalone')
function catalog(operation) {
  const result = json('api', operation, '--param', 'location[directory]=' + process.cwd())
  assert.equal(realpathSync(result.location.directory), realpathSync('.'))
  return result.data
}
const models = catalog('model.list')
assert.deepEqual([...new Set(models.map(m => m.providerID))], [provider], 'model catalog must contain only the Go provider')
for (const id of [deepseek, muse]) {
  const m = models.find(m => m.providerID === provider && m.id === id)
  assert.ok(m?.variants?.some(v => v.id === 'max'), id + ' missing max in catalog')
  assert.equal(m.settings?.reasoningEffort, 'max', id)
}
const skills = catalog('skill.list')
for (const id of ['ponytail', 'ponytail-review', ui]) {
  const found = skills.filter(s => s.id === id)
  assert.equal(found.length, 1, id)
  assert.equal(realpathSync(found[0].path), realpathSync('.opencode/skills/' + id + '/SKILL.md'), id)
}
for (const name of ['mode-persuade', 'operate', 'craft-floor']) {
  assert.ok(readFileSync('.opencode/skills/' + ui + '/reference/' + name + '.md', 'utf8').trim(), name)
}
console.log('Verified role configuration, permission contract, hard policies, provider policy, model catalog and skill paths. No inference or tool execution tested.')
