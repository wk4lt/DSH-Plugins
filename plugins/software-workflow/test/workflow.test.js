import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeFlow, flowView, registerFlow } from '../workflow.js'

const flow = { name: 'Review' }
const step = { title: '检查', instruction: '核对', inputs: ['$task'], approval: false }
decodeFlow(
  flow,
  JSON.stringify({
    content: '审查',
    steps: [
      { ...step, output: 'design.md', approval: true },
      { ...step, inputs: ['design.md'] },
    ],
  }),
)

test('only valid ordered dependencies are accepted and duplicate titles remain distinct', () => {
  assert.deepEqual(
    flow.steps.map((s) => s.content),
    ['1. 检查', '2. 检查'],
  )
  for (const steps of [
    undefined,
    [],
    [null],
    [{ ...step, inputs: ['missing'] }],
    [{ ...step, approval: 'no' }],
  ]) {
    assert.throws(() => decodeFlow({}, JSON.stringify({ content: 'test', steps })), /损坏/)
  }
})

test('restored selections cannot hijack goal turns, existing tasks or rejected requests', () => {
  const db = new Map()
  const cache = { set: (scope, k, v) => db.set(scope + k, v), get: (scope, k) => db.get(scope + k) }
  const d = { flow, scope: 'project', sid: 'A', runId: 'run1' }
  const written = []
  const invoke = (kind, options = {}) => {
    let event, provider
    const ctx = {
      on: (name, f) => {
        event = f
      },
      systemPrompt: {
        context: (c) => {
          provider = c
        },
      },
    }
    const session = {
      append: (type, data) => {
        written.push(data.todos)
        event(session, { type, data })
      },
    }
    const agent = { session, id: 'A' }
    const control = registerFlow(ctx, cache, () => d, new Map())
    event(session, { type: 'turn/start' })
    control.assemble(
      agent,
      d,
      { sections: [], contexts: [provider] },
      { toolSet: { view: () => new Set(['todo_write']) } },
    )
    if (options.occupied) event(session, { type: 'todo/write', data: { todos: [] } })
    control.start(
      agent,
      { kind: options.reject ? 'reject' : 'enter', messages: [{ source: { kind } }] },
      { aborted: !!options.abort },
    )
    if (options.update) session.append('todo/write', { todos: options.update })
    const prompt = provider.text({ agent })
    event(session, { type: 'turn/end' })
    assert.equal(provider.text({ agent }), '')
    return prompt
  }
  for (const options of [{ occupied: true }, { reject: true }, { abort: true }])
    assert.equal(invoke('user', options), '')
  assert.equal(invoke('goal'), '')
  assert.equal(written.length, 0)
  assert.equal(flowView(cache, d).state, 'ready')
  const progress = flow.steps.map(({ content }, i) => ({ content, status: i ? 'in_progress' : 'completed' }))
  assert.match(invoke('user', { update: progress }), /design.md/)
  assert.equal(invoke('goal'), '')
  assert.match(invoke('user'), /completed/)
  assert.deepEqual(written.at(-1), progress)
  d.runId = 'new'
  assert.equal(flowView(cache, d).state, 'ready')
  invoke('user')
  assert.equal(written.at(-1)[0].status, 'in_progress')
})
