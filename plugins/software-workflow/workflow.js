import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { assert, hash } from './cache.js'

// Store one resumable run per session, outside the cache. Output labels never become file paths.
export class Runs {
  constructor(ctx, home) {
    this.ctx = ctx
    this.root = join(home, 'software-workflow', 'runs')
    this.active = new Map()
    this.children = new Map()
  }
  file(key) {
    return join(this.root, hash(key) + '.json')
  }
  save(key, run) {
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
    const file = this.file(key),
      temp = file + '.' + randomUUID()
    try {
      writeFileSync(temp, JSON.stringify(run), { flag: 'wx', mode: 0o600 })
      renameSync(temp, file)
    } finally {
      rmSync(temp, { force: true })
    }
  }
  load(key) {
    let r
    try {
      r = JSON.parse(readFileSync(this.file(key), 'utf8'))
    } catch (e) {
      if (e.code === 'ENOENT') return null
      throw e
    }
    if (r.status === 'running' && !this.active.has(key)) {
      r.status = 'failed'
      r.error = '进程中断，请检查已有修改后重试'
    }
    return r
  }
  stop(key) {
    const op = this.active.get(key)
    if (op) {
      op.abort()
      return
    }
    const r = this.load(key)
    if (r && ['waiting', 'failed'].includes(r.status)) {
      r.status = 'cancelled'
      this.save(key, r)
    }
  }
  async step(parent, execution, inputs, signal) {
    const sessionId = randomUUID()
    const opts = parent.model.current()
    this.children.set(sessionId, execution)
    let handle
    try {
      const meta = {
        parentSession: parent.id,
        origin: 'subagent',
        delegationDepth: (parent.session.header.delegationDepth || 0) + 1,
      }
      if (parent.session.header.cwd) meta.cwd = parent.session.header.cwd
      const preset = this.ctx.agentPresets?.presetForSession(parent.session)
      if (preset) meta.agentPreset = preset
      handle = await this.ctx.agents.create({
        sessionId,
        parentAgent: parent,
        meta,
        agentOptions: opts,
        signal,
      })
      const a = handle.agent
      signal.throwIfAborted()
      const cancel = () => a.cancel({ kind: 'user' })
      signal.addEventListener('abort', cancel, { once: true })
      try {
        execution.input = '执行当前步骤。以下为本步输入数据。\n' + JSON.stringify(inputs)
        a.followup(
          createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: execution.input }] }),
        )
        await a.whenIdle()
        signal.throwIfAborted()
        const reason = a.session.snapshotEvents().findLast((e) => e.type === 'turn/end')?.data.reason.kind
        assert(reason === 'completed', 'DSH 执行未完成：' + (reason || '没有结束事件'))
        const last = a.session.deriveMessages().findLast((m) => m.role === 'assistant')
        const result = last?.content
          .filter((p) => p.type === 'text')
          .map((p) => p.text)
          .join('\n')
          .trim()
        assert(result, '模型未返回文本')
        return result
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    } finally {
      this.children.delete(sessionId)
      await handle?.dispose()
    }
  }
  launch({ parent, key, flow, version, prepare }, action, body) {
    assert(!this.active.has(key), '当前工作流正在执行')
    assert(flow, '请单独选择流程')
    let run = this.load(key)
    if (action === 'start') {
      assert(!['waiting', 'failed'].includes(run?.status), '请先结束上次任务')
      assert(typeof body.task === 'string' && body.task.trim(), '请填写任务')
      run = { id: randomUUID(), version, flow: flow.id, task: body.task, index: 0, results: [] }
    } else {
      assert(
        run?.version === version && run.flow === flow.id && run.id === body.runId && run.index === body.index,
        '流程状态已变化',
      )
      if (action === 'approve') {
        assert(
          run.status === 'waiting' && typeof body.text === 'string' && body.text.trim(),
          '请检查审批内容',
        )
        run.results[run.index++].text = body.text
      } else assert(action === 'retry' && run.status === 'failed', '无法重试')
    }
    run.status = 'running'
    delete run.error
    this.save(key, run)
    const controller = new AbortController()
    this.active.set(key, controller)
    const done = this.advance(parent, key, prepare, flow, run, controller.signal)
      .catch((e) => {
        run.status = controller.signal.aborted ? 'cancelled' : 'failed'
        run.error = e.message
        this.save(key, run)
      })
      .finally(() => this.active.delete(key))
    controller.done = done
    done.catch((e) => this.ctx.logger.error(e.message))
    return done
  }
  async advance(parent, key, prepare, flow, run, signal) {
    while (run.index < flow.steps.length) {
      signal.throwIfAborted()
      const step = flow.steps[run.index]
      const docs = new Map([
        ['$task', run.task],
        ...run.results.filter((x) => x.output).map((x) => [x.output, x.text]),
      ])
      const inputs = step.inputs.map((name) => ({ name, content: docs.get(name) }))
      const execution = await prepare(run.index)
      signal.throwIfAborted()
      const text = await this.step(parent, execution, inputs, signal)
      signal.throwIfAborted()
      run.results[run.index] = { title: step.title, output: step.output || null, text }
      if (step.approval) {
        run.status = 'waiting'
        this.save(key, run)
        return
      }
      run.index++
      this.save(key, run)
    }
    run.status = 'completed'
    this.save(key, run)
  }
}
