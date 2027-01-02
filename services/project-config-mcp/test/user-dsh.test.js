import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProjectConfigServer } from '../server.js'
import { login, fixturePassword } from './login.js'

test('User-DSH 去中心化训练全链路：免后台密钥、网页题库管理、试跑+反思、留出晋级与发布', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'studio-user-dsh-'))
  const previousCfg = process.env.STUDIO_TRAINING_CONFIG
  const previousPy = process.env.STUDIO_PYTHON
  delete process.env.STUDIO_TRAINING_CONFIG
  if (process.platform === 'win32' && !process.env.STUDIO_PYTHON) {
    process.env.STUDIO_PYTHON = 'D:\\dsh\\resources\\runtime\\primary-runtime\\dependencies\\python\\python.exe'
  }
  const app = await createProjectConfigServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    adminPassword: fixturePassword,
  })
  t.after(async () => {
    await app.close()
    if (previousCfg === undefined) delete process.env.STUDIO_TRAINING_CONFIG
    else process.env.STUDIO_TRAINING_CONFIG = previousCfg
    if (previousPy === undefined) delete process.env.STUDIO_PYTHON
    else process.env.STUDIO_PYTHON = previousPy
    rmSync(dataDir, { recursive: true, force: true })
  })
  const cookie = await login(app)
  async function call(path, b, status = 200, key) {
    const r = await fetch(app.url + '/api/' + path, {
      method: b ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        ...(key ? { authorization: 'Bearer ' + key } : { cookie }),
      },
      body: b ? JSON.stringify(b) : undefined,
    })
    const v = await r.json()
    assert.equal(r.status, status, v.error || JSON.stringify(v))
    return v
  }

  // 1. Create project + Agent
  const proj = await call(
    'admin/projects',
    {
      name: 'SW 研发项目',
      assets: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          type: 'Agent',
          name: 'SW 设计专家',
          folder: '默认',
          content: '你是 SW 架构专家，读取用户目录并在临时目录输出设计文档。',
          contexts: [],
          skills: [],
        },
      ],
    },
    201,
  )
  const tr = 'admin/training/' + proj.id

  // 2. Add sample suite via web admin API
  const sample = await call(tr + '/suiteSample', {})
  assert.equal(sample.train, 1)
  assert.equal(sample.val, 1)
  assert.equal(sample.test, 1)

  // 3. Pair User-DSH node without any STUDIO_TRAINING_CONFIG or DSH_GEPA_KEY
  const pairRes = await call(tr + '/pair', { name: '张三的 DSH' })
  const paired = await call('training/node', { action: 'userDshPair' }, 200, pairRes.key)
  assert.equal(paired.project, proj.id)
  const nodePoll = (body) => call('training/node', body, 200, paired.key)
  await nodePoll({
    action: 'userDshPoll',
    model: 'deepseek-chat',
    teacher: 'deepseek-chat',
    machine: 'dev@10.0.0.8:22',
    maxSteps: 15,
    maxSeconds: 180,
  })
  const state1 = await call(tr)
  assert.equal(state1.nodes.length, 1)
  assert.equal(state1.nodes[0].online, true)
  assert.equal(state1.nodes[0].userDsh, true)
  assert.equal(state1.suites.length, 1)

  // 4. Create training job
  const created = await call(tr + '/create', {
    name: 'SW 设计规范训练',
    kind: 'Agent',
    agent: '11111111-1111-4111-8111-111111111111',
    node: paired.id,
    suite: sample.name,
    rounds: 1,
    batch: 1,
    steps: 10,
    seconds: 60,
    revision: proj.revision,
    published: 0,
  })

  // 5. Simulate User-DSH node polling, streaming events, and answering trial & reflect RPCs
  let finished = false
  for (let i = 0; i < 120; i++) {
    const res = await nodePoll({
      action: 'userDshPoll',
      model: 'deepseek-chat',
      machine: 'dev@10.0.0.8:22',
      maxSteps: 15,
      maxSeconds: 180,
    })
    if (res.rpc) {
      const rpc = res.rpc
      if (rpc.type === 'trial') {
        await nodePoll({
          action: 'userDshEvent',
          rpc: rpc.rpc,
          events: [{ kind: 'command', detail: 'rw_read_file · ~/SW/README.md' }],
        })
        const good = rpc.prompt.includes('明确给出文件路径')
        await nodePoll({
          action: 'userDshDone',
          rpc: rpc.rpc,
          result: {
            status: 'completed',
            score: good ? 0.92 : 0.45,
            steps: 3,
            seconds: 2,
            verify: { ran: true, rc: 0, output: 'ok' },
            rubric: {
              score: good ? 0.92 : 0.45,
              feedback: good ? '结构完整并引用真实文件路径' : '缺少文件路径引用',
            },
            response: '已完成输出',
            artifacts: [{ path: 'design.md', excerpt: '# 设计文档' }],
            trajectory: [{ tool: 'rw_read_file', summary: 'read ~/SW' }],
            model: 'deepseek-chat',
          },
        })
      } else if (rpc.type === 'reflect') {
        await nodePoll({
          action: 'userDshDone',
          rpc: rpc.rpc,
          result: {
            status: 'completed',
            text: '你是 SW 架构专家，读取用户目录及 ~/SW 并在临时目录输出设计文档。\n所有设计文档与风险报告必须明确给出文件路径、接口定义与验证步骤。',
            model: 'deepseek-chat',
          },
        })
      }
    }
    const detail = await call(tr + '/' + created.id + '?after=0')
    if (!['queued', 'running', 'stopping'].includes(detail.state)) {
      assert.equal(detail.state, 'review', `unexpected state: ${detail.state}, reason=${detail.reason}`)
      assert.ok(detail.report.after > detail.report.before)
      assert.ok(detail.events.some((e) => e.detail.includes('rw_read_file')))
      finished = true
      break
    }
    await new Promise((r) => setTimeout(r, 80))
  }
  assert.equal(finished, true, 'training job did not reach review in time')

  // 6. Publish reviewed candidate
  const pub = await call(tr + '/' + created.id + '/publish', {
    confirm: created.id,
    whole: true,
    label: '训练发布 v1',
    notes: '端到端验证通过',
  })
  assert.equal(pub.version, 1)

  // 7. Stop node cleanly
  await nodePoll({ action: 'userDshStop' })
  assert.equal((await call(tr)).nodes[0].online, false)
})
