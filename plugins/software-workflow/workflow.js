import { assert } from './cache.js'

export function decodeFlow(asset, bytes) {
  const { content, steps } = JSON.parse(bytes)
  const valid = (x) => typeof x === 'string' && x.trim()
  const known = new Set(['$task'])
  assert(valid(content) && Array.isArray(steps) && steps.length, '流程正文或步骤损坏')
  asset.steps = steps.map((s, i) => {
    assert(
      valid(s?.title) &&
        valid(s.instruction) &&
        typeof s.approval === 'boolean' &&
        Array.isArray(s.inputs) &&
        s.inputs.every((item) => known.has(item)) &&
        (!s.output || (valid(s.output) && !known.has(s.output))),
      '流程步骤损坏',
    )
    if (s.output) known.add(s.output)
    return {
      content: i + 1 + '. ' + s.title.trim(),
      instruction: s.instruction,
      inputs: s.inputs,
      output: s.output || '',
      approval: s.approval,
    }
  })
  asset.content = content
}

function read(cache, d) {
  const progress = cache.get(d.scope, 'flow:' + d.sid)
  return progress?.runId === d.runId ? progress : undefined
}

export function flowView(cache, d) {
  if (!d?.flow) return
  const saved = read(cache, d)
  return {
    state: saved?.state || 'ready',
    steps: d.flow.steps.map(({ content, approval }, i) => ({
      content,
      approval,
      status: saved?.statuses[i] || 'pending',
    })),
  }
}

export function instructions(flow, statuses) {
  if (!flow) return ''
  return [
    '【工作流·' + flow.name + '】',
    flow.content,
    '由当前会话的同一位 Agent 按顺序执行。保留当前角色、工作目录、权限与工具，不自行切换专家或创建子任务会话。',
    '$task 指启动时用户的原始请求。按需使用前序产物。若用户暂停、取消或提出无关问题，优先处理用户的指示。',
    '以下为本轮开始时的待办快照，后续以最近一次成功的 todo_write 为准。每个步骤有实际结果后，调用 todo_write 提交完整列表，保留各项 content 和顺序，只更新 status。未做的步骤不可标为 completed。',
    'approval 为 true 时，先展示产物并停下请求确认。收到用户明确同意后才能标记该步完成并继续。遇到阻塞时说明原因，保留未完成状态。',
    JSON.stringify(
      flow.steps.map((s, i) => ({ ...s, status: statuses?.[i] || (i ? 'pending' : 'in_progress') })),
    ),
  ].join('\n')
}

// DSH clears the projection at turn/start. Track only status values for this
// session's exact list. Never copy arbitrary task text into the next prompt.
export function registerFlow(ctx, cache, active, debug) {
  const running = new WeakMap(),
    allowed = new WeakSet(),
    occupied = new WeakSet()
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start' || event.type === 'turn/end') {
      running.delete(session)
      occupied.delete(session)
      return
    }
    if (event.type !== 'todo/write') return
    occupied.add(session)
    const run = running.get(session)
    if (!run) return
    const { d } = run,
      todos = event.data?.todos
    const matches =
      Array.isArray(todos) &&
      todos.length === d.flow.steps.length &&
      todos.every(
        (t, i) =>
          t?.content === d.flow.steps[i].content &&
          ['pending', 'in_progress', 'completed'].includes(t.status),
      ) &&
      todos.filter((t) => t.status === 'in_progress').length <= 1
    if (matches) run.statuses = todos.map((t) => t.status)
    const state = !matches
      ? 'detached'
      : run.statuses.every((s) => s === 'completed')
        ? 'completed'
        : 'active'
    cache.set(d.scope, 'flow:' + d.sid, { runId: d.runId, statuses: run.statuses, state })
    if (!matches) running.delete(session)
  })
  // The host refreshes runtime context after pre-step admission. Only an
  // admitted user request can activate the workflow, never a preview or timer.
  ctx.systemPrompt.context({
    name: 'dsh-studio:workflow',
    order: 92,
    interpolate: false,
    text: ({ agent }) => {
      const run = agent && running.get(agent.session)
      if (!run || !allowed.has(agent)) return ''
      const actual = debug.get(run.d.key)?.actual
      if (actual && actual.agentId === agent.id) actual.workflow = run.text
      return run.text
    },
  })
  return {
    assemble(agent, d, result, context) {
      allowed.delete(agent)
      if (!d?.flow || result.sections.some((x) => x.name === 'plan:policy' && x.text?.trim())) return
      if (
        result.contexts.some((x) => x.name === 'dsh-studio:workflow') &&
        context.toolSet?.view(agent).has('todo_write')
      )
        allowed.add(agent)
    },
    start(agent, decision, signal) {
      const session = agent.session
      if (
        !allowed.has(agent) ||
        signal.aborted ||
        decision.kind !== 'enter' ||
        !decision.messages.some((m) => m.source?.kind === 'user') ||
        occupied.has(session)
      )
        return
      const d = active(agent)
      if (!d?.flow) return
      const saved = read(cache, d)
      if (saved && saved.state !== 'active') return
      const todos = d.flow.steps.map(({ content }, i) => ({
        content,
        status: saved?.statuses[i] || (i ? 'pending' : 'in_progress'),
      }))
      running.set(session, {
        d,
        statuses: todos.map((t) => t.status),
        text: instructions(d.flow, saved?.statuses),
      })
      session.append('todo/write', { todos })
    },
  }
}
