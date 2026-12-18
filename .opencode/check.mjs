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
const baseShell = ['git rev-parse HEAD', 'git status --short']
const reviewerShell = [
  ...baseShell,
  'git rev-parse main',
  'git diff --no-ext-diff --no-textconv main..HEAD --',
  'git diff --no-ext-diff --no-textconv --stat main..HEAD --'
].sort()
const matches = (pattern, value) => new RegExp('^' + pattern
  .replace(/[.+^${}()|[\]\\]/g, '\\$&')
  .replaceAll('*', '.*')
  .replaceAll('?', '.') + '$').test(value)
const effectOf = (rules, action, resource, fallback = 'ask') => {
  let effect = fallback
  for (const rule of rules) {
    if (matches(rule.action, action) && matches(rule.resource, resource)) effect = rule.effect
  }
  return effect
}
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
const visible = output => output.filter(a => !a.hidden)
const agents = visible(json('debug', 'agents', '--standalone'))
assert.deepEqual(agents.map(a => a.id).sort(), Object.keys(expected).sort())
for (const { id, mode, model, permissions } of agents) {
  assert.equal(mode, id === 'developer' ? 'primary' : 'subagent', id)
  assert.deepEqual([model.providerID, model.id, model.variant], [provider, expected[id], 'max'], id)
  const start = permissions.findLastIndex(r => r.action === '*' && r.resource === '*' && r.effect === 'deny')
  assert.ok(start >= 0, id + ' is missing default deny')
  const grants = permissions.slice(start + 1).filter(r => r.effect !== 'deny')
  const targets = action => grants.filter(r => r.action === action).map(r => r.resource).sort()
  assert.deepEqual(targets('*'), [], id)
  assert.deepEqual(targets('skill'), skillsByRole[id], id)
  assert.deepEqual(targets('subagent'), id === 'developer' ? ['reviewer', 'tester', 'ux'] : [], id)
  assert.deepEqual(targets('edit'), id === 'developer' ? ['*'] : id === 'tester' ? ['tests/*'] : [], id)
  for (const cmd of baseShell) {
    assert.equal(effectOf(permissions, 'shell', cmd), 'allow', id + ' must keep ' + cmd)
  }
  for (const r of grants) {
    if (r.action === 'shell' && r.effect === 'allow') {
      assert.ok(!/[*?]/.test(r.resource), id + ' shell approval must be exact: ' + r.resource)
    }
    assert.ok(!(r.action === 'external_directory' && r.effect === 'allow'), id + ' must not auto-allow external directories')
  }
  if (id === 'developer') {
    for (const cmd of ['git add -- probe', 'git commit -m probe', 'git switch -c probe', 'git status --long']) {
      assert.equal(effectOf(permissions, 'shell', cmd), 'ask', 'developer requires approval for ' + cmd)
    }
    assert.equal(effectOf(permissions, 'shell', 'printf probe'), 'ask', 'developer general shell must require approval')
    assert.equal(effectOf(permissions, 'external_directory', '/tmp/opencode/probe'), 'ask', 'developer external directory must require approval')
  } else {
    for (const r of grants) assert.ok(['read', 'glob', 'shell', 'skill', 'edit'].includes(r.action), id)
    assert.deepEqual(targets('shell'), id === 'reviewer' ? reviewerShell : baseShell, id)
  }
  if (id === 'tester') {
    assert.equal(effectOf(permissions, 'edit', 'tests/nested/probe.mjs'), 'allow', 'tester must edit nested tests')
    assert.equal(effectOf(permissions, 'edit', 'opencode.jsonc'), 'deny', 'tester must not edit production config')
    assert.equal(effectOf(permissions, 'edit', 'AGENTS.md'), 'deny', 'tester must not edit root files')
  } else if (id !== 'developer') {
    assert.equal(effectOf(permissions, 'edit', 'tests/nested/probe.mjs'), 'deny', id + ' must be read-only')
    assert.equal(effectOf(permissions, 'edit', 'AGENTS.md'), 'deny', id + ' must be read-only')
  }
  if (id === 'reviewer') {
    for (const cmd of reviewerShell) {
      assert.equal(effectOf(permissions, 'shell', cmd), 'allow', 'reviewer inspection: ' + cmd)
    }
    assert.equal(effectOf(permissions, 'read', 'AGENTS.md'), 'allow', 'reviewer must read files')
    assert.equal(effectOf(permissions, 'glob', '**/*'), 'allow', 'reviewer must glob files')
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
console.log('Verified role configuration, permissions, provider policy, model catalog and skill paths. No inference or tool execution tested.')
