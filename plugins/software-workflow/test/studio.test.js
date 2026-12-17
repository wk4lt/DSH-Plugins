import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProjectConfigServer } from '../../../services/project-config-mcp/server.js'
import { Cache, scopeOf } from '../cache.js'
import { settings } from '../settings.js'
import { studio } from '../index.js'
import { Session, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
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
    adminToken: 'admin',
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
  const call = async (path, body, token = 'admin') => {
    const r = await fetch(srv.url + '/api/admin/projects' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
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
        session: Session.create(id, undefined, {
          version: SESSION_FORMAT_VERSION,
          id,
          createdAt: 1,
          cwd: env.home,
          isSeeded: false,
        }),
      },
    ]),
  )
  const prompts = {},
    calls = [],
    children = []
  let tool, when
  const ctx = {
    logger: console,
    agents: {
      get: (id) => parents.get(id),
      async create(opts) {
        const a = {
          id: opts.sessionId,
          followup(msg) {
            calls.push({ user: msg.content[0].text, system: prompts.section.text({ agent: a }), id: a.id })
          },
          async whenIdle() {},
          session: {
            snapshotEvents: () => [{ type: 'turn/end', data: { reason: { kind: 'completed' } } }],
            deriveMessages: () => [
              { role: 'assistant', content: [{ type: 'text', text: 'result-' + calls.length }] },
            ],
          },
        }
        children.push(opts)
        return { agent: a, dispose: async () => {} }
      },
    },
    systemPrompt: { section: (s) => (prompts.section = s), context: (s) => (prompts.context = s) },
    tools: {
      register: (t, c) => {
        tool = t
        when = c.when
      },
    },
  }
  const api = studio(ctx, env.cache, env.home, () => env.cfg)
  const op = async (action, sessionId = 'A', fields = {}) =>
    api.handle({
      action,
      sessionId,
      ...(action === 'view' ? {} : { version: (await api.handle({ action: 'view', sessionId })).version }),
      ...fields,
    })
  const select = async (ids, id = 'A') => op('select', id, { version: (await op('view', id)).version, ids })
  const settle = async () => {
    for (const c of api.runs.active.values()) await c.done
  }
  return { api, parents, prompts, calls, children, tool, when, op, select, settle, ctx }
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
  assert.match(r.prompts.section.text({ agent: a }), /cpp-code-review/)
  assert.doesNotMatch(r.prompts.section.text({ agent: b }), /cpp-code-review/)
  await assert.rejects(select(['req', 'qa']))
  await assert.rejects(select(['standard', 'review']))
  await assert.rejects(r.tool.execute({ id: 'review', path: '../secret' }, { agent: a }))
  await assert.rejects(r.tool.execute({ id: 'review' }, { agent: b }))
  assert.equal(e.objects.length, 3)
  await Promise.all([1, 2].map(() => r.tool.execute({ id: 'review' }, { agent: a })))
  assert.equal(e.objects.length, 4)
  e.assets[0].content = 'new version'
  await e.published(2)
  assert.equal((await op('view', 'A')).revision, 1)
  assert.equal((await op('project', 'B', { project: e.project })).revision, 2)
  assert.match(r.prompts.context.text({ agent: b }), /new version/)
  await e.stop()
  const next = runtime(e)
  assert.equal((await next.op('list')).offline, true)
  assert.doesNotMatch(next.prompts.context.text({ agent: a }), /new version/)
  assert.match(await next.tool.execute({ id: 'review' }, { agent: a }), /审查步骤/)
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
test('four isolated agents, approval restart and explicit-only handoff', async (t) => {
  const e = await setup(t)
  await e.published(1)
  const r = runtime(e)
  await r.op('project', 'A', { project: e.project })
  await r.select(['standard'])
  await r.op('start', 'A', { task: '用户原始需求' })
  await r.settle()
  const { run } = await r.op('view')
  assert.equal(run.status, 'waiting', run.error)
  assert.equal(r.calls.length, 2)
  assert.doesNotMatch(r.calls[1].user, /用户原始需求/)
  await assert.rejects(r.select(['qa']))
  const next = runtime(e)
  await next.op('approve', 'A', { runId: run.id, index: 1, text: '人工修订设计' })
  await next.settle()
  assert.equal((await next.op('view')).run.status, 'completed')
  assert.match(next.calls[0].user, /人工修订设计/)
  assert.doesNotMatch(next.calls[1].user, /人工修订设计/)
  assert.match(next.calls[1].user, /用户原始需求/)
  assert.equal(new Set([...next.calls, ...r.calls].map((c) => c.id)).size, 4)
  assert.equal(next.api.runs.children.size, 0)
})
test('retry failed step, cancel waiting', async (t) => {
  const e = await setup(t)
  await e.published(1)
  const r = runtime(e)
  await r.op('project', 'A', { project: e.project })
  await r.select(['standard'])
  const create = r.ctx.agents.create
  r.ctx.agents.create = () => {
    throw Error('no model')
  }
  await r.op('start', 'A', { task: 'hi' })
  await r.settle()
  const { run } = await r.op('view')
  assert.equal(run.status, 'failed')
  r.ctx.agents.create = create
  await r.op('retry', 'A', { runId: run.id, index: 0 })
  await r.settle()
  assert.equal((await r.op('view')).run.status, 'waiting')
  assert.equal((await r.op('cancel', 'A', { runId: run.id })).run.status, 'cancelled')
})

test('DSH rc.5 native prompt, context and scoped tool visibility', async (t) => {
  const { Context } = await import('@deepseek-ai/cordis')
  const {
    default: SystemPrompt,
    renderPrompt,
    renderContextSnapshot,
  } = await import('@deepseek-ai/dsh-system-prompt')
  const { default: Tools, projectToolSchema } = await import('@deepseek-ai/dsh-tools')
  const host = new Context()
  await host.plugin(SystemPrompt, {})
  await host.plugin(Tools, {})
  host.tools.setExecutor({
    name: 'test',
    describe: (defs) => ({ schemas: defs.map((d) => projectToolSchema(d, true)) }),
  })
  const e = await setup(t)
  e.assets.find((a) => a.id === 'device').content += ' {{literal}}'
  await e.published(1)
  const r = runtime(e)
  await r.op('project', 'A', { project: e.project })
  await r.select(['dev-b', 'review'])
  studio(
    { agents: r.ctx.agents, systemPrompt: host.systemPrompt, tools: host.tools },
    e.cache,
    e.home,
    () => e.cfg,
  )
  for (const agent of r.parents.values()) {
    const signal = new AbortController().signal
    const toolSet = await host.tools.resolve({ agent, signal })
    const assembled = await host.systemPrompt.assemble({ agent, scope: agent, signal, toolSet })
    assert.equal(renderPrompt(assembled).includes('cpp-code-review'), agent.id === 'A')
    assert.equal(renderContextSnapshot(assembled).includes('{{literal}}'), agent.id === 'A')
    assert.equal(
      assembled.tools.some((x) => x.name === 'studio_read_skill'),
      agent.id === 'A',
    )
    if (agent.id === 'A') {
      const tool = toolSet.view(agent).get('studio_read_skill')
      assert.match(await tool.execute({ id: 'review' }, { agent, signal }), /审查步骤/)
    }
    toolSet.dispose()
  }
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
test('corrupt object rejected before selection changes, per-step reads and cache cleanup', async (t) => {
  const e = await setup(t),
    r = runtime(e)
  await e.published(1)
  await r.op('project', 'A', { project: e.project })
  await r.select(['standard'])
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
  assert.deepEqual((await r.op('view')).ids, ['standard'])
  writeFileSync(file, good)
  await r.op('debug', 'A', { enabled: true })
  await r.op('start', 'A', { task: '演示' })
  await r.settle()
  const v = await r.op('view')
  assert.equal(v.debug.actual.step, '方案设计')
  assert.equal(v.debug.history[0].step, '需求分析')
  assert.equal(e.objects.filter((sha) => sha === f.body.sha).length, 1)
  await r.op('cancel', 'A', { runId: v.run.id })
  e.cache.limit = 1
  await r.select([])
  assert.equal(e.cache.stats(e.scope).count, 2)
})
