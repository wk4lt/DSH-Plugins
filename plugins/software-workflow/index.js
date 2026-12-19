import { randomUUID } from 'node:crypto'
import { flowView } from './workflow.js'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { settings } from './settings.js'
import { Cache, assert, scopeOf, hash } from './cache.js'
import { prepare, restore, inspect } from './context.js'
import { controller, registerStudio } from './presets.js'
import { registerPrompts } from './prompts.js'
export const inject = [
  'agents',
  'skills',
  'systemPrompt',
  'tools',
  'agentPresets',
  'loader',
  'workingDirectory',
]
export const path = '/api/dsh-studio'

const selectionKey = (s) => hash(JSON.stringify([s.version, s.ids, s.excluded]))

export function studio(ctx, cache, getConfig, sources = new Map()) {
  const role = controller(ctx, sources)
  const bindings = new WeakMap(),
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
      excluded: saved?.excluded || [],
      original: saved?.original,
      runId: saved?.runId,
      key: scope + sid + version,
      workspace: cwd ? 'workspace' + hash(cwd) : null,
      initial: !saved,
      offline: saved?.offline,
    }
  }
  function state(s) {
    if (!s.manifest) return
    const d = bindings.get(s.parent)
    if (
      d?.cfg === s.cfg &&
      d.key === s.key &&
      d.runId === s.runId &&
      JSON.stringify([s.ids, s.excluded]) === JSON.stringify([d.ids, d.excluded])
    )
      return d
    let result = restore(cache, s)
    // Never replay an old unbound expert on top of a native role.
    if (result.agent && !s.original) {
      const ids = s.ids.filter((id) => id !== result.agent.id)
      result = { ...restore(cache, { ...s, ids }), legacy: true }
    }
    bindings.set(s.parent, result)
    return result
  }
  function active(agent, verify = true) {
    const cfg = getConfig()
    if (!agent || agent.session.header.parentSession) return
    if (!cfg) {
      if (verify) role.guard(agent)
      return
    }
    const s = session(agent, cfg)
    const d = state(s)
    if (verify) role.guard(agent, d)
    return d
  }
  const { checks, skills } = registerPrompts(ctx, cache, active, debug)
  // rc.5 caches the slash menu separately from the host registry. Its only
  // session-level refresh signal is the current preset announcement. Emit
  // after publishing the binding, without selecting a preset or logging a
  // session event. All connected clients then refetch through skills/list.
  function refreshMenu(agent) {
    const preset = ctx.agentPresets.composedPreset(agent.ctx)
    if (preset) ctx.emit('agent-preset/selected', agent.id, preset)
  }
  const menuEntries = (d) =>
    (d?.skills || []).map((a) => a.skill).filter((skill) => skill.invocation.userInvocable)
  const menuKey = (d) => JSON.stringify(menuEntries(d))

  // A cold skills/list uses the preset scope, without an agent identity.
  // Drop that snapshot once the restored conversation has a live agent.
  ctx.on('agent/created', ({ agent, source }) => {
    if (source !== 'resume' || agent.session.header.parentSession) return
    const cfg = getConfig()
    if (cfg && session(agent, cfg).ids.length) refreshMenu(agent)
  })

  function connectionChanged(previous) {
    skills.invalidate()
    const next = getConfig()
    if (previous?.url === next?.url && previous?.token === next?.token) return
    for (const agent of ctx.agents.list()) {
      if (agent.session.header.parentSession) continue
      if (bindings.get(agent)?.skills?.length || (next && session(agent, next).ids.length)) refreshMenu(agent)
    }
  }
  async function inherit(s, body, check) {
    const { parent, cfg } = s
    const previous = ctx.agents.get(body.source)
    assert(
      previous &&
        previous !== parent &&
        previous.session.header.cwd === parent.session.header.cwd &&
        !role.describe(parent).locked &&
        !s.ids.length,
      '新会话状态已变化',
    )
    const source = session(previous, cfg)
    assert(
      source.manifest &&
        source.version === body.version &&
        (!s.manifest || s.manifest.id === source.manifest.id),
      '项目已更新，请重新选择',
    )
    const mode = ctx.get('sandboxPolicy')?.overrideOf(previous.session)
    if (mode === 'read-only') ctx.get('permissionPresets')?.set(parent.session, 'read-only')
    const cwd = ctx.workingDirectory.get(previous.session)
    if (cwd !== ctx.workingDirectory.get(parent.session)) {
      await ctx.workingDirectory.set(parent, cwd, new AbortController().signal)
      check()
    }
    return source.manifest
  }

  // Resolve and validate first. Publish a new binding only after preset selection
  // and the cache transaction have both succeeded.
  async function change(s, body, auto, remembered) {
    const { parent, cfg, scope, sid, workspace } = s
    const { action } = body
    assert(!changes.has(scope + sid), '正在切换项目，请稍候')
    const check = () => {
      assert(getConfig() === cfg, '配置已更改')
      assert(parent.status === 'idle', '请等待当前任务结束')
      assert(auto || action === 'inherit' || (body.version || '') === s.version, '会话版本变化，请重新打开')
    }
    check()
    changes.add(scope + sid)
    try {
      let { manifest, offline } = s
      const ids = action === 'select' ? body.ids : []
      if (action === 'inherit') {
        manifest = await inherit(s, body, check)
      } else if (action !== 'select') {
        const project = auto ? remembered : body.project
        if (project) ({ value: manifest, offline } = await cache.metadata(cfg, project))
        else manifest = null
      } else assert(manifest, '请先选择项目')
      const version = manifest?.sha || ''
      const excluded = action === 'select' ? (body.excluded ?? s.excluded) : []
      const next = {
        ...s,
        original: undefined,
        excluded,
        manifest,
        offline,
        version,
        ids,
        key: scope + sid + version,
        initial: false,
      }
      const d = manifest ? await prepare(cache, next) : null
      check()
      await skills.validate(parent, d, true)
      check()
      const old = state(s)
      next.runId = d?.flow ? (old?.flow?.id === d.flow.id && s.runId ? s.runId : randomUUID()) : undefined
      if (d) d.runId = next.runId
      await role.commit(
        parent,
        old,
        d,
        () => {
          next.original = d?.original
          cache.bind(
            scope,
            sid,
            { manifest, offline, ids, excluded, runId: next.runId, original: next.original },
            d?.refs || [],
          )
        },
        check,
      )
      if (workspace && action === 'project') {
        if (body.remember && manifest) cache.set(scope, workspace, manifest.id)
        else if (remembered === s.manifest?.id) cache.set(scope, workspace, null)
      }
      if (s.key !== next.key) {
        const enabled = debug.delete(s.key)
        if (enabled) debug.set(next.key, {})
      }
      bindings.set(parent, d)
      skills.invalidate()
      if (menuKey(old) !== menuKey(d)) refreshMenu(parent)
      return next
    } finally {
      changes.delete(scope + sid)
    }
  }

  async function handle(body) {
    const cfg = getConfig()
    if (!cfg) return { disabled: true, assets: [], ids: [] }
    const { action, sessionId } = body
    assert(
      ['view', 'select', 'project', 'inherit', 'list', 'debug', 'prune', 'remember'].includes(action),
      '不支持的 Studio 操作',
    )
    const parent = ctx.agents.get(sessionId)
    assert(parent && !parent.session.header.parentSession, '当前会话尚未就绪')
    let s = session(parent, cfg)
    const { sid, scope, workspace } = s
    if (s.manifest && !s.original && s.ids.length) {
      const old = state(s)
      if (old?.legacy) s.ids = old.ids
    }
    if (['project', 'select'].includes(action) && body.selection)
      assert(body.selection === selectionKey(s), '选择已更新，请重新打开面板')
    const remembered = workspace && cache.get(scope, workspace)
    const auto = action === 'view' && s.initial && remembered && !changes.has(scope + sid)
    if (action === 'project' || action === 'select' || action === 'inherit' || auto) {
      s = await change(s, body, auto, remembered)
    }
    if (action === 'remember' && workspace && s.manifest) {
      assert(body.version === s.version, '项目已变化')
      cache.set(scope, workspace, body.remember ? s.manifest.id : null)
    }
    let list = cache.get(scope, 'latest')?.projects || [],
      offline = s.offline,
      warning
    if (action === 'list') {
      try {
        const meta = await cache.metadata(cfg)
        list = meta.value.projects
        offline = meta.offline
      } catch (e) {
        if (!s.manifest) throw e
        offline = true
        warning = e.message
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
    const d = state(s)
    let tools
    if (trace && !changes.has(scope + sid)) {
      try {
        tools = await role.tools(parent, true)
      } catch {
        tools = undefined
      }
    }
    const flow = flowView(cache, d)
    const meta = s.manifest
    return {
      warning: d?.legacy ? '旧版专家或流程未自动继承，原记录保留。请在新会话中选择专家。' : warning,
      projects: list,
      project: meta?.id || '',
      name: meta?.name,
      revision: meta?.revision,
      offline,
      remember: !!(workspace && meta && cache.get(scope, workspace) === meta.id),
      canRemember: !!workspace,
      flow,
      assets: d?.assets || [],
      excluded: s.excluded,
      required: [...(d?.agent?.contexts || []), ...(d?.agent?.skills || [])],
      preset: role.describe(parent, d),
      skillNames: (d?.skills || []).map((a) => a.skill.name),
      slashNames: menuEntries(d).map((skill) => skill.name),
      promptCheck: d?.agent ? checks.get(d) : undefined,
      sources: Object.fromEntries((d?.blocks || []).map((b) => [b.id, b.source])),
      ids: s.ids,
      version: s.version,
      selection: selectionKey(s),
      tools,
      linked: [...(d?.contexts || []), ...(d?.skills || [])].map((a) => a.id),
      debug: trace
        ? {
            preview: d ? inspect(d, flow) : null,
            actual: trace.actual,
            cache: cache.stats(scope, meta?.id),
          }
        : undefined,
    }
  }
  return { handle, debug, changes, connectionChanged }
}
export async function apply(ctx) {
  const sources = await registerStudio(ctx)
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const config = settings(home),
    cache = new Cache()
  const api = studio(ctx, cache, config.current, sources)
  async function handle(body) {
    if (['settings', 'save', 'test'].includes(body.action)) {
      if (body.action === 'save') {
        assert(!api.changes.size, '请先等待当前任务完成')
        api.debug.clear()
      }
      const previous = config.current()
      const response = await config.handle(body)
      if (body.action === 'save') api.connectionChanged(previous)
      return response
    }
    return api.handle(body)
  }
  ctx.effect(() => async () => {
    await Promise.allSettled(cache.pending.values())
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
