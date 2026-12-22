import { fixturePassword, login } from '../../../services/project-config-mcp/test/login.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProjectConfigServer } from '../../../services/project-config-mcp/server.js'
import { Cache, scopeOf } from '../cache.js'
import { settings } from '../settings.js'
import { studio } from '../index.js'
import { unpack } from '../../../services/project-config-mcp/lib/packages.js'
const zip = readFileSync(new URL('../../../examples/cpp-code-review.zip', import.meta.url), 'base64')
const skill = unpack(zip)
const pkg = {
  type: 'Skill',
  id: 'review',
  name: 'cpp-code-review',
  folder: '公共',
  content: skill.content,
  paths: [...skill.files.keys()],
  zip,
}
async function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'studio-'))
  const srv = await createProjectConfigServer({
    host: '127.0.0.1',
    port: 0,
    dataDir: home,
    adminPassword: fixturePassword,
    readToken: 'reader',
  })
  const cache = new Cache(join(home, 'cache'))
  let stopped = false
  const stop = async () => {
    if (!stopped) {
      stopped = true
      await srv.close()
    }
  }
  t.after(async () => {
    await stop()
    cache.db.close()
    rmSync(home, { recursive: true, force: true })
  })
  const cookie = await login(srv)
  const call = async (path, body) => {
    const r = await fetch(srv.url + '/api/admin/projects' + path, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    return { status: r.status, ...(await r.json()) }
  }
  const cfg = { url: srv.url, token: 'reader' },
    scope = scopeOf(cfg)
  const p = await call('', { name: '设备', summary: 'DO-NOT-INJECT' })
  const path = '/' + p.id
  const assets = (await call(path + '/sample')).assets
  assets[0].auto = true
  assets.push(pkg)
  const objects = []
  srv.server.on('request', (req) => {
    if (req.url.includes('/objects/')) objects.push(req.url.split('/').at(-1))
  })
  const published = async (revision) => {
    const saved = await call(path + '/assets', { revision, assets })
    assert.equal(saved.status, 200)
    const m = await call(path + '/publish', { revision: saved.revision })
    assert.equal(m.status, 200)
    return m
  }
  return { cfg, cache, scope, home, srv, call, assets, objects, published, stop, project: p.id }
}

function runtime(env) {
  const parents = new Map(
    ['A', 'B'].map((id) => [
      id,
      {
        id,
        status: 'idle',
        model: { current: () => undefined },
        ctx: { preset: 'standard' },
        session: { header: { id, createdAt: 1, cwd: env.home } },
      },
    ]),
  )
  const prompts = {},
    notifications = []
  let provider
  const ctx = {
    on() {},
    emit(...args) {
      notifications.push(args)
    },
    agents: { get: (id) => parents.get(id), turnBoundaryOf: () => ({ lastTurn: 0 }) },
    agentPresets: {
      composedPreset: (c) => c.preset,
      presetForSession: (s) => parents.get(s.header.id).ctx.preset,
      select: async (a, id) => {
        a.ctx.preset = id
      },
    },
    loader: {
      entries: () => [
        { options: { name: '@deepseek-ai/dsh-agent-preset', config: { id: 'standard', plugins: [] } } },
      ],
    },
    workingDirectory: { get: (s) => s.header.cwd },
    systemPrompt: {
      variable: (name, text) => {
        prompts.section = { text }
      },
      context: (c) => {
        prompts[c.name.endsWith('workflow') ? 'workflow' : 'context'] = c
      },
    },
    skills: {
      registerProvider: (create) => {
        provider = create({ signal: new AbortController().signal, invalidate() {} })
      },
      snapshot: async ({ scope }) => ({ complete: true, skills: await provider.list({ scope }) }),
    },
    tools: {
      register() {},
      get: () => true,
      resolve: async () => ({
        view: () =>
          new Map([
            ['skill', {}],
            ['todo_write', {}],
          ]),
        dispose() {},
      }),
    },
  }
  const api = studio(ctx, env.cache, () => env.cfg, new Map([['standard', '[]']]))
  const read = async (id) => {
    const scope = parents.get(id)
    const candidate = (await provider.list({ scope })).find((c) => c.name === 'cpp-code-review')
    assert(candidate)
    return (await provider.get(candidate, { scope })).content
  }
  const op = async (action, sessionId = 'A', fields = {}) =>
    api.handle({
      action,
      sessionId,
      ...(action === 'view' ? {} : { version: (await api.handle({ action: 'view', sessionId })).version }),
      ...fields,
    })
  const select = async (ids, id = 'A') => op('select', id, { version: (await op('view', id)).version, ids })
  return { parents, prompts, op, select, read, provider, notifications }
}
test('parallel sessions share files, keep separate choices and pin old versions offline', async (t) => {
  const e = await setup(t),
    r = runtime(e),
    { op, select } = r
  await e.published(1)
  await op('list')
  assert.equal(e.objects.length, 0)
  await Promise.all(['A', 'B'].map((id) => op('project', id, { project: e.project })))
  assert.equal(e.objects.length, 2)
  await select(['review'], 'A')
  assert.equal(e.objects.length, 2)
  await select(['req'], 'B')
  assert.equal(e.objects.length, 3)
  const a = r.parents.get('A'),
    b = r.parents.get('B')
  assert.equal(r.prompts.section.text({ agent: a }), '')
  assert.deepEqual((await op('view', 'A')).skillNames, ['cpp-code-review'])
  assert.deepEqual((await op('view', 'B')).skillNames, ['criteria'])
  assert.equal(await r.provider.get((await r.provider.list({ scope: a }))[0], { scope: b }), undefined)
  await assert.rejects(select(['req', 'qa']))
  await assert.rejects(select(['standard', 'design']))
  assert.equal(e.objects.length, 3)
  await Promise.all([r.read('A'), r.read('A')])
  assert.equal(e.objects.length, 4)
  e.assets[0].content = 'new version'
  await e.published(2)
  assert.equal((await op('view', 'A')).revision, 1)
  assert.equal((await op('project', 'B', { project: e.project })).revision, 2)
  assert.match(r.prompts.context.text({ agent: b }), /new version/)
  await e.stop()
  const next = runtime(e)
  assert.equal((await next.op('list')).offline, true)
  assert.doesNotMatch(next.prompts.context.text({ agent: next.parents.get('A') }), /new version/)
  assert.match(await next.read('A'), /审查步骤/)
  await assert.rejects(next.select(['dev-c']))
  assert.deepEqual((await next.op('view')).ids, ['review'])
  await next.op('project', 'A', { project: '' })
  e.cache.prune(true)
  assert.equal(e.cache.stats(e.scope).count, 2)
})
test('preview, actual assembly, default deduplication and workspace preference', async (t) => {
  const e = await setup(t),
    r = runtime(e)
  await e.published(1)
  await r.op('project', 'A', { project: e.project, remember: true })
  await r.select(['dev-b', 'product-a', 'device'])
  const second = await r.op('view', 'B')
  assert.equal(second.project, e.project)
  assert.deepEqual(second.ids, [])
  const { debug } = await r.op('debug', 'A', { enabled: true })
  assert.equal(debug.actual, undefined)
  assert.equal(debug.preview.blocks.filter((a) => a.type === 'Context').length, 2)
  const agent = r.parents.get('A')
  const section = r.prompts.section.text({ agent }),
    knowledge = r.prompts.context.text({ agent })
  const actual = (await r.op('view')).debug.actual
  assert.deepEqual([actual.section, actual.knowledge], [section, knowledge])
  assert.doesNotMatch(JSON.stringify(actual), /DO-NOT-INJECT|Bearer/)
  await r.select([])
  assert.equal((await r.op('view')).debug.actual.section, section)
  assert.equal((await r.op('debug', 'A', { enabled: false })).debug, undefined)
  assert.equal((await r.op('debug', 'A', { enabled: true })).debug.actual, undefined)
})
test('settings redact saved token, test without switching, clear it on origin change', async (t) => {
  const e = await setup(t),
    s = settings(e.home)
  const options = { enabled: true, ...e.cfg }
  const saved = await s.handle({ ...options, action: 'save' })
  assert.equal(saved.saved, true)
  assert.equal(saved.token, undefined)
  assert.equal((await s.handle({ ...options, token: '', action: 'test' })).count, 0)
  await assert.rejects(s.handle({ action: 'save', url: 'file:///tmp/test' }))
  assert.equal(settings(e.home).current().token, e.cfg.token)
  await s.handle({ action: 'save', url: 'http://example.com', enabled: true })
  assert.equal(s.current().token, '')
})
test('corrupt object rejected before selection changes, cache cleanup', async (t) => {
  const e = await setup(t),
    r = runtime(e)
  await e.published(1)
  await r.op('project', 'A', { project: e.project })
  await r.select(['req'])
  assert.equal(e.objects.length, 3)
  const db = e.cache.db
  const f = JSON.parse(
    Buffer.from(db.prepare('SELECT bytes FROM blobs WHERE sha=?').get(e.objects[0]).bytes),
  ).assets.find((a) => a.id === 'qa')
  const file = join(e.home, 'projects-v2', e.project, 'objects', f.body.sha)
  const { writeFileSync } = await import('node:fs')
  const good = readFileSync(file)
  writeFileSync(file, Buffer.alloc(good.length))
  await assert.rejects(r.select(['qa']), /校验/)
  assert.deepEqual((await r.op('view')).ids, ['req'])
  writeFileSync(file, good)
  await r.select(['qa'])
  e.cache.limit = 1
  await r.select([])
  assert.equal(e.cache.stats(e.scope).count, 2)
})

test('a pinned session can lazily fetch the entry and attachment after deleting its version', async (t) => {
  const e = await setup(t),
    r = runtime(e)
  const m = await e.published(1)
  await r.op('project', 'A', { project: e.project })
  await r.select(['review'])
  const catalog = JSON.parse(e.cache.bytes(e.scope, m))
  const f = catalog.assets.find((a) => a.id === 'review').files.find((f) => f.path.endsWith('checklist.md'))
  assert(!e.cache.has(e.scope, f.sha))
  e.assets.pop()
  await e.published(2)
  const del = await e.call('/' + e.project + '/delete', { target: 1, revision: 3, published: 2, edit: 0 })
  assert.equal(del.status, 200)
  assert.match(await r.read('A'), /审查步骤/)
  assert.deepEqual(await e.cache.object(e.cfg, e.project, f, f.path), skill.files.get(f.path))
})

test('selected workflow survives offline restore and only its own body is fetched', async (t) => {
  const e = await setup(t),
    r = runtime(e)
  await e.published(1)
  await r.op('project', 'A', { project: e.project })
  const count = e.objects.length
  const selected = await r.select(['standard', 'review'])
  assert.equal(selected.flow.steps.length, 4)
  assert.equal(e.objects.length, count + 1)
  assert.deepEqual(selected.skillNames, ['cpp-code-review'])
  await e.stop()
  const restored = runtime(e)
  const view = await restored.op('debug', 'A', { enabled: true })
  assert.deepEqual(view.ids, selected.ids)
  assert.deepEqual(view.flow, selected.flow)
  assert.match(view.debug.preview.workflow, /requirements.md/)
  assert.equal(restored.prompts.workflow.text({ agent: restored.parents.get('A') }), '')
})

test('committed selections refresh only the affected slash menu, including expert dependencies', async (t) => {
  const e = await setup(t),
    r = runtime(e)
  await e.published(1)
  await r.op('project', 'A', { project: e.project })
  await r.select(['review'])
  await r.select(['review', 'device'])
  await assert.rejects(r.select(['missing']))
  assert.deepEqual(r.notifications, [['agent-preset/selected', 'A', 'standard']])
  const chosen = await r.select(['req'])
  assert.deepEqual(chosen.slashNames, ['criteria'])
  assert.deepEqual(r.notifications.at(-1), ['agent-preset/selected', 'A', 'dsh-studio'])
  await r.op('project', 'A', { project: '' })
  assert.deepEqual(r.notifications.at(-1), ['agent-preset/selected', 'A', 'standard'])
  assert.equal(r.notifications.length, 3)
})
