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
const config = JSON.parse(readFileSync('opencode.jsonc', 'utf8'))
assert.equal(config.default_agent, 'developer')
assert.equal(config.model, provider + '/' + deepseek)
assert.equal(config.experimental.subagent_depth, 1)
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
  if (id !== 'developer') {
    for (const r of grants) assert.ok(['read', 'glob', 'shell', 'skill', 'edit'].includes(r.action), id)
    for (const cmd of targets('shell')) {
      if (['git status --short', 'git rev-parse HEAD'].includes(cmd)) continue
      assert.ok(id === 'reviewer' && /^git diff --no-ext-diff --no-textconv (?:--stat )?\?{40}\.\.HEAD --$/.test(cmd), id + ': ' + cmd)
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
for (const id of [deepseek, muse]) {
  const m = models.find(m => m.providerID === provider && m.id === id)
  assert.ok(m?.variants?.some(v => v.id === 'max'), id + ' missing max in catalog')
  assert.equal(m.settings?.reasoningEffort, 'max', id)
}
const skills = catalog('skill.list')
for (const id of ['ponytail', 'ponytail-review', 'impeccable-ousgroup']) {
  const matches = skills.filter(s => s.id === id)
  assert.equal(matches.length, 1, id)
  assert.equal(realpathSync(matches[0].path), realpathSync('.opencode/skills/' + id + '/SKILL.md'), id)
}
for (const name of ['mode-persuade', 'operate', 'craft-floor']) {
  assert.ok(readFileSync('.opencode/skills/' + ui + '/reference/' + name + '.md', 'utf8').trim(), name)
}
console.log('Verified role configuration, model catalog and skill paths. No inference or tool execution tested.')
