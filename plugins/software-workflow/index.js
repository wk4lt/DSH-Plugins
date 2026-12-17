import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { settings } from './settings.js'
import { Cache, assert, scopeOf, hash } from './cache.js'
import { prepare, restore, inspect, readSkill } from './context.js'
import { Runs } from './workflow.js'
export const inject = ['agents', 'systemPrompt', 'tools', 'agentPresets']
export const path = '/api/dsh-studio'

export function studio(ctx, cache, home, getConfig) {
  const runs = new Runs(ctx, home),
    bindings = new WeakMap(),
    changes = new Set(),
    debug = new Map()
  function session(parent, cfg) {
    const scope = scopeOf(cfg),
      { cwd, createdAt } = parent.session.header
    const sid = hash(JSON.stringify([parent.id, cwd || '', createdAt]))
    const saved = cache.get(scope, 'session' + sid)
    const manifest = saved?.manifest,
      version = manifest?.sha || ''
    return {
      cfg,
      scope,
      sid,
      parent,
      manifest,
      version,
      ids: saved?.ids || [],
      key: scope + sid + version,
      workspace: cwd ? 'workspace' + hash(cwd) : null,
      initial: !saved,
      offline: saved?.offline,
    }
  }
  function state(s) {
    if (!s.manifest) return
    const d = bindings.get(s.parent)
    if (d?.cfg === s.cfg && d.key === s.key && JSON.stringify(s.ids) === JSON.stringify(d.ids)) return d
    const result = restore(cache, s)
    bindings.set(s.parent, result)
    return result
  }
  function active(agent) {
    const child = runs.children.get(agent?.id)
    if (child) return child
    const cfg = getConfig()
    if (!agent || !cfg || agent.session.header.parentSession) return
    const d = state(session(agent, cfg))
    return d?.flow ? null : d
  }
  // Record only plugin-owned text returned by DSH's two assembly callbacks.
  function emit(agent, channel) {
    const d = active(agent)
    if (!d) return ''
    const trace = debug.get(d.key)
    if (trace) {
      if (channel === 'section' || !trace.actual) {
        const previous = trace.actual
        const sameAgent = previous?.agentId === agent.id
        if (previous?.step && !sameAgent) {
          trace.steps = [previous, ...(trace.steps || [])].slice(0, 3)
        }
        trace.actual = {
          ...inspect(d),
          at: Date.now(),
          section: '',
          knowledge: '',
          agentId: agent.id,
          reads: sameAgent ? previous.reads : [],
        }
      }
      trace.actual[channel] = d[channel]
    }
    return d[channel]
  }
  ctx.systemPrompt.section({
    name: 'dsh-studio:agent',
    order: 90,
    interpolate: false,
    text: ({ agent }) => emit(agent, 'section'),
  })
  ctx.systemPrompt.context({
    name: 'dsh-studio:knowledge',
    order: 90,
    interpolate: false,
    text: ({ agent }) => emit(agent, 'knowledge'),
  })
  ctx.on?.('agent/pre-step', async ({ agent, turn, step }, next) => {
    if (debug.size) {
      const d = active(agent)
      const actual = d && debug.get(d.key)?.actual
      if (actual?.agentId === agent.id) {
        if (step === 1) actual.reads = []
        actual.turn = turn
        actual.modelStep = step
      }
    }
    return next()
  })
  ctx.tools.register(
    defineTool({
      name: 'studio_read_skill',
      description:
        'Read a mounted Skill as text. Omit path to list files and read SKILL.md. Use exact paths and optional nextOffset for more text.',
      parameters: {
        id: { type: 'string', required: true },
        path: { type: 'string' },
        offset: { type: 'integer' },
      },
      output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
      execute: async (args, exec) => {
        const d = active(exec.agent)
        const output = await readSkill(cache, d, args)
        const actual = debug.get(d.key)?.actual
        if (actual?.agentId === exec.agent.id) {
          const { path, text } = JSON.parse(output)
          actual.reads = [{ path, text, offset: args.offset || 0 }, ...actual.reads].slice(0, 4)
        }
        return output
      },
    }),
    { when: ({ agent }) => !!active(agent)?.skills.length },
  )
  async function handle(body) {
    const cfg = getConfig()
    if (!cfg) return { disabled: true, assets: [], ids: [] }
    const { action, sessionId } = body
    const parent = ctx.agents.get(sessionId)
    assert(parent, '当前会话尚未就绪')
    let s = session(parent, cfg)
    const { sid, scope, workspace } = s
    const remembered = workspace && cache.get(scope, workspace)
    const auto = action === 'view' && s.initial && remembered && !changes.has(scope + sid)
    if (action === 'project' || action === 'select' || auto) {
      assert(!changes.has(scope + sid), '正在切换项目，请稍候')
      const check = () => {
        assert(getConfig() === cfg, '配置已更改')
        assert(parent.status === 'idle' && !runs.active.has(s.key), '请等待当前任务结束')
        assert(!['waiting', 'failed', 'running'].includes(runs.load(s.key)?.status), '请先结束当前工作流')
        assert(auto || (body.version || '') === s.version, '会话版本变化，请重新打开')
      }
      check()
      changes.add(scope + sid)
      try {
        let { manifest, offline } = s
        const ids = action === 'select' ? body.ids : []
        if (action !== 'select') {
          const project = auto ? remembered : body.project
          if (project) ({ value: manifest, offline } = await cache.metadata(cfg, project))
          else manifest = null
        } else assert(manifest, '请先选择项目')
        const version = manifest?.sha || ''
        const next = { ...s, manifest, offline, version, ids, key: scope + sid + version, initial: false }
        const d = manifest ? await prepare(cache, next) : null
        check()
        cache.bind(scope, sid, { manifest, offline, ids }, d?.refs || [])
        if (workspace && action === 'project') {
          if (body.remember && manifest) cache.set(scope, workspace, manifest.id)
          else if (remembered === s.manifest?.id) cache.set(scope, workspace, null)
        }
        if (s.key !== next.key) {
          const enabled = debug.delete(s.key)
          if (enabled) debug.set(next.key, {})
        }
        s = next
        bindings.set(parent, d)
      } finally {
        changes.delete(scope + sid)
      }
    }
    if (action === 'remember' && workspace && s.manifest) {
      assert(body.version === s.version, '项目已变化')
      cache.set(scope, workspace, body.remember ? s.manifest.id : null)
    }
    let list = cache.get(scope, 'latest')?.projects || [],
      offline = s.offline
    if (action === 'list') {
      try {
        const meta = await cache.metadata(cfg)
        list = meta.value.projects
        offline = meta.offline
      } catch (e) {
        if (!s.manifest) throw e
        return { ...(await handle({ action: 'local', sessionId })), warning: e.message }
      }
    }
    if (action === 'debug') {
      if (body.enabled) {
        if (debug.size >= 20) debug.delete(debug.keys().next().value)
        debug.set(s.key, {})
      } else debug.delete(s.key)
    }
    const trace = debug.get(s.key)
    if (action === 'prune') {
      assert(trace, '请打开开发者模式')
      cache.prune(true)
    }
    const d = state(s),
      flow = d?.flow
    if (['start', 'retry', 'approve', 'cancel'].includes(action)) {
      assert(flow && body.version === s.version && !changes.has(scope + sid), '流程已变化')
      if (action === 'cancel') {
        assert(runs.load(s.key)?.id === body.runId, '任务已变化')
        runs.stop(s.key)
      } else {
        assert(parent.status === 'idle', '请等待会话空闲')
        if (action === 'start' && trace) {
          delete trace.actual
          delete trace.steps
        }
        runs.launch({ ...s, flow, prepare: (i) => prepare(cache, s, i) }, action, body)
      }
    }
    const run = flow ? runs.load(s.key) : null
    const current = run?.flow === flow?.id ? run : null
    const idx = current?.index || 0
    const meta = s.manifest
    return {
      projects: list,
      project: meta?.id || '',
      name: meta?.name,
      revision: meta?.revision,
      offline,
      remember: !!(workspace && meta && cache.get(scope, workspace) === meta.id),
      canRemember: !!workspace,
      assets: d?.assets || [],
      ids: s.ids,
      version: s.version,
      run: current,
      count: flow?.steps.length,
      step: flow?.steps[idx]?.title,
      linked: [...(d?.contexts || []), ...(d?.skills || [])].map((a) => a.id),
      debug: trace
        ? {
            preview: d && !flow ? inspect(d) : null,
            actual: trace.actual,
            history: trace.steps,
            steps: flow?.steps.map(({ title, agent, inputs, instruction, output }) => ({
              title,
              agent: d.assets.find((a) => a.id === agent)?.name,
              inputs,
              instruction,
              output,
            })),
            cache: cache.stats(scope, meta?.id),
          }
        : undefined,
    }
  }
  return { handle, runs, debug, changes }
}
export function apply(ctx) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const config = settings(home),
    cache = new Cache()
  const api = studio(ctx, cache, home, config.current)
  async function handle(body) {
    if (['settings', 'save', 'test'].includes(body.action)) {
      if (body.action === 'save') {
        assert(!api.runs.active.size && !api.changes.size, '请先等待当前任务完成')
        api.debug.clear()
      }
      return config.handle(body)
    }
    return api.handle(body)
  }
  ctx.effect(() => async () => {
    const active = [...api.runs.active.values()]
    for (const op of active) op.abort()
    await Promise.allSettled([...active.map((op) => op.done), ...cache.pending.values()])
    cache.db.close()
  })
  ctx.inject(['connection'], (scope) =>
    scope.effect(() =>
      scope.connection.fetch.register({
        path,
        methods: ['POST'],
        requestBody: 'buffered',
        async fetch(request) {
          try {
            assert(request.headers.get('content-type')?.split(';')[0] === 'application/json', '需要 JSON')
            const raw = await request.text()
            assert(raw.length <= 1024 * 1024, '请求过大')
            return Response.json(await handle(JSON.parse(raw)), { headers: { 'Cache-Control': 'no-store' } })
          } catch (e) {
            return Response.json({ error: e.message }, { status: 400 })
          }
        },
      }),
    ),
  )
}
