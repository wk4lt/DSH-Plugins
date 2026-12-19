import { assert } from './cache.js'

// These are the two rc.5 entry points whose executor semantics we exercise.
const pairs = new Map([
  ['standard', 'dsh-studio'],
  ['ptc', 'dsh-studio-ptc'],
])
const origins = new Map([...pairs].map(([k, v]) => [v, k]))
const copy = (value) => JSON.parse(JSON.stringify(value))
const persona = '@deepseek-ai/dsh-persona'
export const personaVariable = 'dsh_studio_persona'
export const personaTemplate = '{{' + personaVariable + '}}'
function sourceRows(ctx, id) {
  const rows = [...ctx.loader.entries()].filter(
    (e) => e.options.name === '@deepseek-ai/dsh-agent-preset' && !e.disabled && e.options.config?.id === id,
  )
  if (rows.length !== 1) return
  return rows[0].options.config.plugins
}

export async function registerStudio(ctx) {
  const sources = new Map()
  for (const [source, id] of pairs) {
    try {
      const original = sourceRows(ctx, source)
      if (!original) continue
      const plugins = copy(original)
      const roles = plugins.filter((x) => x.name === persona)
      assert(
        roles.length === 1 &&
          !roles[0].disabled &&
          !roles[0].config?.complete &&
          roles[0].config?.includeRuntimeContext !== false,
        '角色配置不兼容',
      )
      roles[0].config = { prefix: personaTemplate, suffix: '', complete: false, includeRuntimeContext: true }
      const remove = await ctx.agentPresets.register({
        id,
        name: 'Studio · ' + (source === 'ptc' ? 'PTC' : 'Native'),
        description: '由 Studio 专家选择器管理，请勿设为默认预设。',
        plugins,
      })
      ctx.effect(() => remove)
      sources.set(source, JSON.stringify(original))
    } catch (e) {
      ctx.logger.warn('Studio ' + source + ' 未能注册：' + e.message)
    }
  }
  return sources
}
export function controller(ctx, sources) {
  const presets = ctx.agentPresets
  const current = (a) => presets.composedPreset(a.ctx)
  const locked = (a) => {
    const b = ctx.agents.turnBoundaryOf(a.session)
    return b.openTurnStartSeq != null || b.lastTurn > 0
  }
  function describe(a, d) {
    const effective = current(a)
    const origin = origins.get(effective) || effective
    const target = d?.agent ? pairs.get(d.original || origin) : origin
    const available = sources.has(origin) && sources.get(origin) === JSON.stringify(sourceRows(ctx, origin))
    return {
      effective,
      origin,
      target,
      available,
      locked: locked(a),
      role: d?.agent?.name,
      consistent: !!effective && effective === target && presets.presetForSession(a.session) === effective,
      cwd: ctx.workingDirectory?.get(a.session) || a.session.header.cwd,
      initial: a.session.header.cwd,
      model: a.model.current(),
    }
  }
  function guard(a, d) {
    if (!d?.agent && !origins.has(current(a))) return
    const info = describe(a, d)
    assert(
      d?.agent && info.consistent && info.available && d.original === info.origin,
      'Studio 角色和当前预设不匹配。请在首轮前重新选择专家，或新建会话。',
    )
  }
  async function tools(a, includeResources = false) {
    const set = await ctx.tools.resolve({
      agent: a,
      modelSelection: a.model.current(),
      signal: new AbortController().signal,
    })
    try {
      return [...set.view(a).keys()].filter((x) => includeResources || x !== 'studio_read_resource').sort()
    } finally {
      set.dispose()
    }
  }
  async function commit(a, old, d, save, check) {
    const from = current(a)
    const origin = origins.get(from) || from
    const target = d?.agent ? pairs.get(origin) : origin
    if (d?.agent) {
      assert(
        target && describe(a, d).available,
        '当前预设不支持专家替换，或宿主配置已变化。请使用 standard / ptc 并重启 DSH 后重试。',
      )
      assert(d.agent.content.trim(), '专家指令不能为空')
      d.original = origin
    }
    const changing = old?.agent?.id !== d?.agent?.id || (old?.agent && old.version !== d?.version)
    if ((changing || target !== from) && locked(a))
      throw Error('首轮已开始。请新建会话更换专家，当前会话保持不变。')
    const before = target !== from || d?.skills?.length || d?.flow ? await tools(a) : []
    if (d?.flow) assert(before.includes('todo_write'), '当前预设未开放原生 todo_write 工具')
    if (d?.skills?.length) assert(before.includes('skill'), '当前策略未开放原生 skill 工具')
    if (target === from) {
      if (d?.agent) guard(a, d)
      check()
      return save()
    }
    check()
    assert(current(a) === from && presets.presetForSession(a.session) === from, '原预设已变化，请刷新 Studio')
    let switched = false
    try {
      await presets.select(a, target)
      switched = true
      assert(current(a) === target && presets.presetForSession(a.session) === target, '预设未生效')
      if (d?.agent) {
        guard(a, d)
        const after = await tools(a)
        const delta = [
          ...before.filter((t) => !after.includes(t)),
          ...after.filter((t) => !before.includes(t)),
        ]
        assert(!delta.length, '切换前后工具不一致：' + delta.join('、'))
      }
      check()
      assert(!locked(a) && current(a) === target, '会话状态已变化')
      save()
    } catch (e) {
      if (switched && current(a) === target) {
        try {
          await presets.select(a, from)
        } catch {
          throw Error('预设切换中断，未保存选择。请检查当前预设并新建会话。')
        }
      }
      throw e
    }
  }
  return { describe, guard, commit, tools }
}
