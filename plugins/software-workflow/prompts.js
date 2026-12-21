import { assert } from './cache.js'
import { inspect } from './context.js'
import { registerSkills } from './native-skills.js'
import { personaTemplate, personaVariable } from './presets.js'

import { registerFlow } from './workflow.js'
// DSH owns skill catalog assembly, loading and invocation.
export function registerPrompts(ctx, cache, active, debug, checkMcp) {
  const flow = registerFlow(ctx, cache, active, debug)
  const checks = new WeakMap()
  function record(d, agent, path, text, offset) {
    const actual = debug.get(d.key)?.actual
    if (actual && actual.agentId === agent.id)
      actual.reads = [{ path, text, offset }, ...actual.reads].slice(0, 4)
  }
  const skills = registerSkills(ctx, cache, active, record)
  // Record only plugin-owned text returned by DSH assembly callbacks.
  function emit(agent, channel) {
    const d = active(agent)
    if (!d) return ''
    const trace = debug.get(d.key)
    if (trace) {
      if (channel === 'section' || !trace.actual) {
        const previous = trace.actual
        trace.actual = {
          ...inspect(d),
          at: Date.now(),
          section: '',
          knowledge: '',
          workflow: '',
          agentId: agent.id,
          reads: previous?.reads || [],
        }
      }
      trace.actual[channel] = d[channel]
    }
    return d[channel]
  }
  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const result = await next()
    const a = context.agent
    if (!a || a.session.header.parentSession) return result
    const d = active(a)
    flow.assemble(a, d, result, context)
    await skills.validate(a, d)
    if (d?.agent) {
      const prefix = 'deployment:persona-prefix'
      const entries = result.sections.filter((x) => x.name === prefix)
      const other = result.sections.find(
        (x) => x.name !== prefix && x.text?.trim() && /(?:^|[:_-])(persona|role)(?:$|[:_-])/i.test(x.name),
      )
      assert(!other, 'Studio 检测到其他角色提供方：' + other?.name)
      assert(
        entries.length === 1 &&
          entries[0].text === personaTemplate &&
          entries[0].interpolate !== false &&
          result.variables[personaVariable] === d.section,
        'Studio 专家指令未能唯一装配',
      )
    }
    return result
  })
  // A complete section may be applied *after* the prompt waterfall. Inspect only
  // the latest active system message; never rewrite or persist the host history.
  ctx.on('llm/stream', (options, next) => {
    const a = !options.purpose && options.sessionId && ctx.agents.get(options.sessionId)
    if (a && !a.session.header.parentSession) {
      const d = active(a)
      checkMcp(a, d)
      if (d?.section) {
        const latest = options.messages.findLast((m) => m.role === 'system' && m.content.some((b) => b.text))
        const text = latest?.content.map((b) => b.text || '').join('') || ''
        const value = '\n\n' + text + '\n\n'
        const block = '\n\n' + d.section + '\n\n'
        const present = value.includes(block)
        const repeated = present && value.indexOf(block) !== value.lastIndexOf(block)
        checks.set(d, { at: Date.now(), matched: present && !repeated })
        assert(present, 'Studio 指令被其他完整提示词覆盖，已阻止请求。请检查预设。')
        assert(!repeated, 'Studio 专家指令重复，已阻止请求。请检查预设。')
      }
    }
    return next()
  })
  ctx.systemPrompt.variable(personaVariable, ({ agent }) => emit(agent, 'section'))
  ctx.systemPrompt.context({
    name: 'dsh-studio:knowledge',
    order: 90,
    interpolate: false,
    text: ({ agent }) => emit(agent, 'knowledge'),
  })
  ctx.on('agent/pre-step', async ({ agent, turn, step, signal }, next) => {
    if (!agent.session.header.parentSession) checkMcp(agent, active(agent, false))
    if (debug.size) {
      const d = active(agent)
      const actual = d && debug.get(d.key)?.actual
      if (actual && actual.agentId === agent.id) {
        if (step === 1) actual.reads = []
        actual.turn = turn
        actual.modelStep = step
      }
    }
    const decision = await next()
    if (step === 1) flow.start(agent, decision, signal)
    return decision
  })
  return { skills, checks }
}
