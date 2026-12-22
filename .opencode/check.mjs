import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

// Inherit the environment: stripping OPENCODE_DISABLE_PROJECT_CONFIG would hide a
// project-config bypass in either the shared service or standalone mode.
const json = (...args) => JSON.parse(execFileSync('opencode', args, {
  encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024
}))

const provider = 'opencode-go'
const deepseek = 'deepseek-v4.1-flash'
const muse = 'muse-ember-1.1'
const ui = 'impeccable-ousgroup'
const expected = {
  developer: [deepseek, 'primary'],
  tester: [muse, 'subagent'],
  reviewer: [deepseek, 'subagent'],
  ux: [muse, 'subagent']
}
const skillsByRole = { developer: ['ponytail', ui], tester: ['ponytail'], reviewer: ['ponytail-review'], ux: [ui] }
const allSkills = ['ponytail', 'ponytail-review', ui]
const subagents = ['tester', 'reviewer', 'ux']
const credentials = [
  ['read', '.env'], ['read', 'nested/.env.local'], ['read', 'secrets/auth.json'], ['read', 'keys/probe.pem'],
  ['edit', '.env'], ['edit', 'nested/.env.local'], ['edit', 'secrets/auth.json'], ['edit', 'keys/probe.pem']
]
const routine = [
  'ls', 'ls -la', 'echo hello', 'echo hello twice', 'wc -l README.md', 'mkdir -p .work/smoke',
  'printf scratch > .work/smoke/file', 'rm .work/smoke/file', 'rm -rf .work/smoke',
  'rm -rf /tmp/opencode/smoke', 'git status', 'git status --short', 'git diff', 'git log --oneline -5',
  'git rev-parse HEAD', 'git switch -c agent/demo', 'git add AGENTS.md', 'git commit -m probe',
  'git fetch origin', 'git push origin agent/demo', 'git push origin feature/main',
  'git push origin agent/feature-fix', 'git push origin agent/update-docs',
  'git push --follow-tags origin feature', 'gh pr view 12', 'gh pr checks 12', 'gh run list --limit 5',
  'gh pr create --fill', 'node .opencode/check.mjs', 'node --test', 'npm test',
  'python3 -m http.server 8000', 'curl https://example.com', 'opencode --version'
]
const prohibited = [
  'sudo id', 'doas id', 'su -', 'pkexec id',
  'rm -rf /', 'rm -rf / --no-preserve-root', 'rm -fr /', 'rm -rf ~', 'rm -rf ~/Documents',
  'rm -rf $HOME', 'rm -rf $HOME/.cache', 'mkfs.ext4 /dev/sda1', 'dd if=/dev/zero of=/dev/sda',
  'shutdown -h now', 'reboot', 'poweroff', 'git reset --hard HEAD~1', 'git clean -fd',
  'git push --force origin feature', 'git push -f origin feature', 'git push origin -uf feature',
  'git push origin +feature', 'git push --force-with-lease origin feature',
  'git push origin main', 'git push main', 'git push -u origin main', 'git push origin HEAD:main',
  'git push origin refs/heads/main', 'git push origin main --force',
  'git push origin --delete feature', 'git push origin -d feature', 'git push origin :feature',
  'git push --prune origin', 'gh pr merge 1', 'gh pr merge',
  'git diff --output=/tmp/probe main..HEAD --', 'git log --output=/tmp/probe --oneline',
  'git show --output=/tmp/probe HEAD', 'git diff --ext-diff main..HEAD',
  'git diff --textconv main..HEAD', 'git diff --no-index /tmp/a /tmp/b'
]

// Mirrors OpenCode 2.x wildcard matching: anchored * and ?, and a trailing " *"
// that also matches the command without arguments.
const matches = (pattern, value) => {
  let escaped = pattern
    .replaceAll('\\', '/')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  if (escaped.endsWith(' .*')) escaped = escaped.slice(0, -3) + '( .*)?'
  return new RegExp('^' + escaped + '$', 's').test(value.replaceAll('\\', '/'))
}
const effectOf = (rules, action, resource, fallback = 'ask') => {
  let effect = fallback
  for (const rule of rules) {
    if (matches(rule.action, action) && matches(rule.resource, resource)) effect = rule.effect
  }
  return effect
}
const effectOfAll = (rules, action, resources, fallback = 'ask') => {
  const effects = resources.map(resource => effectOf(rules, action, resource, fallback))
  if (effects.includes('deny')) return 'deny'
  if (effects.includes('ask')) return 'ask'
  return 'allow'
}
const hardDenied = (policies, action, resources) => resources.some(resource => {
  const statement = policies.findLast(rule => rule.action === 'tool.use' &&
    matches(rule.resource, action + ':' + resource))
  return statement?.effect === 'deny'
})
const effective = (permissions, policies, action, resources) => {
  const result = effectOfAll(permissions, action, resources)
  if (result === 'deny' || hardDenied(policies, action, resources)) return 'deny'
  return result
}

const config = JSON.parse(readFileSync('opencode.jsonc', 'utf8'))
assert.equal(config.default_agent, 'developer')
assert.equal(config.model, provider + '/' + deepseek)
assert.equal(config.experimental.subagent_depth, 1)
for (const id of ['build', 'plan', 'general', 'explore']) {
  assert.equal(config.agents[id]?.disabled, true, id + ' must be disabled')
}
for (const model of [deepseek, muse]) {
  assert.equal(config.providers[provider].models[model].settings.reasoningEffort, 'max', model)
}

const policies = config.policies ?? []
assert.equal(effectOf(policies, 'provider.use', provider, 'allow'), 'allow', 'Go provider must be allowed')
assert.equal(effectOf(policies, 'provider.use', 'other-provider', 'allow'), 'deny', 'other providers must be denied')
assert.deepEqual(
  policies.filter(p => p.action === 'provider.use' && p.effect === 'allow').map(p => p.resource),
  [provider],
  'only the Go provider may be allowed'
)

const visible = output => output.filter(a => !a.hidden).sort((a, b) => a.id.localeCompare(b.id))
const agents = visible(json('debug', 'agents', '--standalone'))
const shared = visible(json('debug', 'agents'))
assert.deepEqual(shared, agents,
  'Shared OpenCode server differs from standalone (project-config bypass or stale config)')
assert.deepEqual(agents.map(a => a.id), Object.keys(expected).sort(), 'visible roles')

for (const { id, mode, model, permissions } of agents) {
  const [modelId, expectedMode] = expected[id]
  assert.equal(mode, expectedMode, id + ' mode')
  assert.deepEqual([model.providerID, model.id, model.variant], [provider, modelId, 'max'], id + ' model')
  const shell = (...resources) => effective(permissions, policies, 'shell', resources)
  const effect = (action, ...resources) => effective(permissions, policies, action, resources)

  for (const action of ['read', 'glob', 'grep']) {
    assert.equal(effect(action, 'AGENTS.md'), 'allow', id + ' must allow ' + action)
  }
  for (const [action, resource] of credentials) {
    assert.equal(effect(action, resource), 'deny', id + ' must not access ' + resource)
  }
  assert.equal(effect('read', '.env.example'), 'allow', id + ' must read .env.example')
  assert.equal(effect('edit', '.env.example') === 'allow', id === 'developer', id + ' .env.example edit')
  for (const skill of allSkills) {
    assert.equal(effect('skill', skill) === 'allow', skillsByRole[id].includes(skill), id + ' skill ' + skill)
  }
  for (const target of [...subagents, 'general', 'explore', 'build']) {
    assert.equal(effect('subagent', target) === 'allow', id === 'developer' && subagents.includes(target),
      id + ' subagent ' + target)
  }

  if (id === 'developer') {
    for (const command of routine) {
      assert.equal(shell(command), 'allow', 'developer routine command: ' + command)
    }
    for (const command of prohibited) {
      assert.equal(shell(command), 'deny', 'developer prohibited command: ' + command)
    }
    assert.equal(effect('external_directory', '/tmp/opencode/probe'), 'allow', 'developer external directory')
    assert.equal(effect('webfetch', 'https://example.com'), 'allow', 'developer web fetch')
    assert.equal(shell('git status --short', 'sudo id'), 'deny', 'compound with denied command')
  } else {
    assert.equal(effect('external_directory', '/tmp/opencode/probe'), 'deny', id + ' external directory')
    assert.equal(effect('question', '*'), 'deny', id + ' must not ask the user')
    for (const command of [
      'git status --short', 'git rev-parse HEAD', 'git diff --stat HEAD',
      'git log --oneline -5', 'git show --stat HEAD'
    ]) {
      assert.equal(shell(command), 'allow', id + ' read-only inspection: ' + command)
    }
    for (const command of [
      'printf probe', 'node --test', 'touch probe', 'git add AGENTS.md', 'git commit -m probe',
      'git push origin feature', 'git status --short > probe', 'git log --oneline 2>&1',
      'git diff --output=/tmp/probe main..HEAD --', 'git log --output=/tmp/probe --oneline',
      'git show --output=/tmp/probe HEAD', 'git diff --ext-diff main..HEAD',
      'git diff --textconv main..HEAD', 'git diff --no-index /tmp/a /tmp/b'
    ]) {
      assert.equal(shell(command), 'deny', id + ' restricted command: ' + command)
    }
    if (id === 'tester') {
      assert.equal(effect('edit', 'tests/nested/probe.mjs'), 'allow', 'tester edits tests')
      for (const path of ['tests', 'opencode.jsonc', 'AGENTS.md', 'site/app.js']) {
        assert.equal(effect('edit', path), 'deny', 'tester must not edit ' + path)
      }
    } else {
      for (const path of ['AGENTS.md', 'opencode.jsonc', 'tests/nested/probe.mjs', 'site/app.js', 'renders/phone.png']) {
        assert.equal(effect('edit', path), 'deny', id + ' must stay read-only: ' + path)
      }
      if (id === 'reviewer') {
        assert.equal(shell('git diff --no-ext-diff --no-textconv main..HEAD --'), 'allow', 'reviewer diff')
      }
      if (id === 'ux') {
        assert.equal(effect('read', 'renders/phone.png'), 'allow', 'ux reads renders')
      }
    }
  }
}

for (const skill of allSkills) {
  assert.ok(existsSync('.opencode/skills/' + skill + '/SKILL.md'), 'pinned skill ' + skill)
}
assert.ok(readFileSync('.opencode/skills/' + ui + '/SKILL.md', 'utf8').trim(), ui)
console.log('Verified OpenCode harness: roles, models, provider policy, developer autonomy, guardrails and child boundaries.')
