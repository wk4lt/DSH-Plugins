import assert from 'node:assert/strict'
import test from 'node:test'
import { prepare, restore } from '../context.js'
import { skillInfo, parseEntry } from '../native-skills.js'
import { controller, registerStudio } from '../presets.js'
const assets = [
  { type: 'Agent', id: 'alpha', name: 'Alpha', contexts: ['doc'], skills: ['help'], body: 'role' },
  { type: 'Agent', id: 'beta', name: 'Beta', body: 'other' },
  { type: 'Context', id: 'doc', name: 'Doc', auto: true, body: 'guide' },
  { type: 'Skill', id: 'help', name: 'Help', entry: 'SKILL.md', files: [{ path: 'SKILL.md' }] },
]
const manifest = { id: 'fixture', revision: 1 }
const bytes = (_, ref) =>
  Buffer.from(
    ref === manifest
      ? JSON.stringify({ version: 2, project: manifest.id, revision: 1, assets })
      : JSON.stringify({ content: ref }),
  )
const cache = { object: async (_, id, ref) => bytes(id, ref), bytes }
test('session opt-out survives restore', async () => {
  const s = { manifest, ids: [], excluded: ['doc'] }
  const a = await prepare(cache, s)
  assert.equal(a.knowledge, '')
  assert.equal(restore(cache, s).knowledge, '')
  assert.equal((await prepare(cache, { manifest, ids: [] })).contexts.length, 1)
})
test('explicit skills and agent references deduplicate, required references survive opt-out', async () => {
  const d = await prepare(cache, { manifest, ids: ['alpha', 'help'], excluded: ['doc'] })
  assert.equal(d.contexts.length, 1)
  assert.equal(d.skills.length, 1)
  assert.equal(d.blocks.find((x) => x.id === 'doc').source, 'Alpha 关联')
  assert.equal(d.blocks.find((x) => x.id === 'help').source, 'Alpha 关联、手动选择')
  assert(!d.section.includes('guide'))
})
test('refuse duplicate IDs, unknown defaults and multiple experts', async () => {
  for (const ids of [['alpha', 'beta'], ['alpha', 'alpha'], ['unknown']])
    await assert.rejects(prepare(cache, { manifest, ids }))
  await assert.rejects(prepare(cache, { manifest, ids: [], excluded: ['help'] }))
})
test('derive only supported presets without mutating disabled providers', async () => {
  const plugins = [
    { name: '@deepseek-ai/dsh-persona', config: { prefix: 'native' } },
    { name: 'shell', disabled: true },
  ]
  const entries = ['standard', 'custom'].map((id) => ({
    options: { name: '@deepseek-ai/dsh-agent-preset', config: { id, plugins } },
  }))
  const registered = []
  const ctx = {
    loader: { entries: () => entries },
    effect: () => {},
    agentPresets: { register: async (d) => registered.push(d) },
  }
  await registerStudio(ctx)
  assert.deepEqual(
    registered.map((x) => x.id),
    ['dsh-studio'],
  )
  assert.equal(registered[0].plugins[1].disabled, true)
  assert.equal(registered[0].plugins[0].config.prefix, '{{dsh_studio_persona}}')
  assert.equal(plugins[0].config.prefix, 'native')
})
test('unexpected tool gain or loss rolls back before committing choices', async () => {
  for (const after of [['read'], ['read', 'edit', 'bash']]) {
    let id = 'standard'
    const ctx = {
      loader: {
        entries: () => [
          { options: { name: '@deepseek-ai/dsh-agent-preset', config: { id: 'standard', plugins: [] } } },
        ],
      },
      agents: { turnBoundaryOf: () => ({ lastTurn: 0 }) },
      agentPresets: {
        composedPreset: () => id,
        presetForSession: () => id,
        select: async (a, value) => {
          id = value
        },
      },
      tools: {
        resolve: async () => ({
          view: () => new Map((id === 'standard' ? ['read', 'edit'] : after).map((k) => [k, {}])),
          dispose() {},
        }),
      },
    }
    const role = controller(ctx, new Map([['standard', '[]']]))
    const agent = { session: { header: {} }, model: { current() {} } }
    await assert.rejects(
      role.commit(
        agent,
        null,
        { agent: { id: 'alpha', content: 'role' } },
        () => assert.fail(),
        () => {},
      ),
      /工具不一致/,
    )
    assert.equal(id, 'standard')
  }
})
test('only the verbatim selected persona survives restore', async () => {
  const selection = { manifest, ids: ['alpha'] }
  const d = await prepare(cache, selection)
  assert.equal(d.section, 'role')
  assert.equal(d.section.split('role').length, 2)
  assert.equal(restore(cache, selection).section, d.section)
  assert(!d.knowledge.includes('Studio Agent'))
  assert.equal((await prepare(cache, { manifest, ids: ['help'] })).section, '')
})

test('native names and folded descriptions never include generated IDs or duplicate titles', () => {
  const a = {
    id: 'skill-a89eb6135ea13f1642ceda383d197cb4',
    name: 'executing-plans',
    description: 'executing-plans · Use when executing plans.',
  }
  assert.deepEqual(skillInfo(a), {
    name: 'executing-plans',
    description: 'Use when executing plans.',
    invocation: { userInvocable: true, modelInvocable: true },
  })
  const h =
    'name: "executing-plans"\ndescription: >-\n  Use when\n  executing plans.\ndisable-model-invocation: true'
  const info = skillInfo({ ...a, name: '计划', frontmatter: h })
  assert.equal(info.name, 'executing-plans')
  assert.equal(info.description, 'Use when executing plans.')
  assert(!info.invocation.modelInvocable)
  assert.equal(skillInfo({ ...a, name: '计划', entry: 'my-plan/SKILL.md' }).name, 'my-plan')
  assert.throws(() => skillInfo({ ...a, name: '计划' }), /SKILL.md/)
  assert.throws(() => skillInfo({ ...a, frontmatter: 'name: INVALID' }), /SKILL.md/)
})
test('frontmatter stays separate and invocation restrictions fail closed', async () => {
  const raw = '---\nname: foo\ndisable-model-invocation: true\nuser-invocable: false\n---\nBODY'
  const parsed = await parseEntry(raw)
  assert.deepEqual(parsed.invocation, { modelInvocable: false, userInvocable: false })
  assert.equal(parsed.content, 'BODY')
  await assert.rejects(parseEntry(raw.replace('true', 'maybe')))
  await assert.rejects(parseEntry(raw.replace('disable-model-invocation', 'modelInvocable')))
  await assert.rejects(parseEntry('---\nunclosed'))
})
test('an old workflow binding is inert and cannot be selected', async () => {
  const db = {
    ...manifest,
    project: manifest.id,
    version: 2,
    assets: [...assets, { id: 'old', type: 'Workflow' }],
  }
  const stored = { bytes: (_, ref) => (ref === manifest ? Buffer.from(JSON.stringify(db)) : bytes(_, ref)) }
  const previous = { manifest, ids: ['old'] }
  const d = restore(stored, previous)
  assert(d.legacy)
  assert.equal(d.section, '')
  assert.deepEqual(d.ids, [])
  assert.deepEqual(previous.ids, ['old'])
  await assert.rejects(prepare({ ...stored, object: (_, id, ref) => stored.bytes(_, ref) }, previous))
})

test('local MCP credentials use exact endpoint identity, never appear in settings and can be cleared', async (t) => {
  const { settings, mcpHeaders } = await import('../settings.js')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const home = mkdtempSync(join(tmpdir(), 'studio-cred-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const { handle } = settings(home)
  const action = 'mcpCredential',
    url = 'https://example.test/a/mcp'
  assert.deepEqual(await handle({ action, url, token: 'secret' }), { saved: true })
  assert.deepEqual(mcpHeaders(url, home), { Authorization: 'Bearer secret' })
  assert.deepEqual(mcpHeaders('https://example.test/b/mcp', home), {})
  assert.deepEqual(mcpHeaders('http://example.test/a/mcp', home), {})
  assert(!JSON.stringify(await handle({ action: 'settings' })).includes('secret'))
  await assert.rejects(handle({ action, url: url + '?t=x', token: 'secret' }))
  await assert.rejects(handle({ action, url, token: 'ok\r\ninjected' }))
  await handle({ action, url, clear: true })
  assert.deepEqual(mcpHeaders(url, home), {})
})
