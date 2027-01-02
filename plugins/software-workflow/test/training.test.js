import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compatibleRemoteVersion,
  safeStream,
  training,
  sanitizeTempBase,
  parseRubricJson,
  combineScore,
  buildWorkspaceGuardPrompt,
} from '../training.js'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const packet = (name, args = {}) =>
  'data: ' +
  JSON.stringify({
    choices: [
      {
        delta: {
          content: '',
          tool_calls: [{ id: 'call_12', function: { name, arguments: JSON.stringify(args) } }],
        },
      },
    ],
  }) +
  '\n\ndata: {}\n\ndata: [DONE]\n\n'

test('拒绝本机和未知工具，强制前台执行，保留调用 ID', () => {
  for (const tool of [
    'bash',
    'rw_local_read_file',
    'skill',
    'studio_read_resource',
    'rw_upload',
    'rw_download',
  ])
    assert.throws(() => safeStream(packet(tool), {}))
  const result = safeStream(
    packet('rw_exec', { command: 'bash public.sh', run_in_background: true, promoteOnTimeout: true }),
    { seconds: 30 },
  )
  const t = JSON.parse(result.split('\n')[0].slice(6)).choices[0].delta.tool_calls[0]
  assert.equal(t.id, 'call_12')
  assert.deepEqual(JSON.parse(t.function.arguments), {
    command: 'bash public.sh',
    run_in_background: false,
    promoteOnTimeout: false,
    timeoutMs: 30000,
  })
  assert.throws(() => safeStream(packet('rw_exec') + packet('bash'), {}))
  assert.ok(safeStream(packet('studio_read_resource'), { skill: {} }))
})

test('不向 UI 泄露私钥路径和配对凭据，重启不自动接单', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'studio-pair-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, 'remote-workspaces'),
    settings = join(home, 'software-workflow')
  mkdirSync(dir)
  mkdirSync(settings)
  const key = join(home, 'secret.key'),
    url = 'http://localhost:3900'
  writeFileSync(key, 'test')
  writeFileSync(
    join(dir, 'machines.json'),
    JSON.stringify({
      list: [{ id: 'dev', host: 'dev', port: 22, username: 'worker', privateKeyPath: key }],
    }),
  )
  writeFileSync(
    join(settings, 'training-node.json'),
    JSON.stringify({ url, machine: 'dev', key: 'secret-value', name: 'node', mode: 'userDsh' }),
  )
  const mockCtx = {
    get(name) {
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
      }
      return null
    },
  }
  const node = training(mockCtx, home, () => ({ url }), () => () => {})
  const s = await node.handle({ action: 'trainingStatus' })
  assert.equal(s.running, false)
  assert.equal(s.paired, 'node')
  assert.equal(s.model, 'deepseek / deepseek-chat')
  assert.deepEqual(s.machines, [{ id: 'dev', label: 'worker@dev:22' }])
  assert.ok(!JSON.stringify(s).includes('secret'))
  await assert.rejects(node.handle({ action: 'trainingStart', url, machine: 'dev' }))
  assert.equal((await node.handle({ action: 'trainingForget' })).paired, undefined)
})

test('训练节点兼容 0.1.20 及以上的 0.1.x Remote 版本并拒绝不兼容版本', () => {
  for (const ok of ['0.1.20', '0.1.21', '0.1.99']) assert.equal(compatibleRemoteVersion(ok), true)
  for (const bad of ['0.1.19', '0.2.0', '1.0.0', '0.1.20-alpha.1', '', null, undefined])
    assert.equal(compatibleRemoteVersion(bad), false)
})

test('临时目录根路径校验、Rubric 解析与混合打分计算正确', () => {
  assert.equal(sanitizeTempBase(''), '/tmp')
  assert.equal(sanitizeTempBase('~/dsh-train-tmp/'), '~/dsh-train-tmp')
  assert.equal(sanitizeTempBase('/var/tmp'), '/var/tmp')
  assert.throws(() => sanitizeTempBase('/tmp/../etc'))
  assert.throws(() => sanitizeTempBase('/tmp; rm -rf /'))

  const r1 = parseRubricJson('```json\n{"score": 0.85, "feedback": "接口清晰"}\n```')
  assert.deepEqual(r1, { score: 0.85, feedback: '接口清晰' })
  assert.throws(() => parseRubricJson('{"score": 1.5, "feedback": "bad"}'))

  assert.equal(combineScore({ rubric: { score: 0.8 } }), 0.8)
  assert.equal(combineScore({ verify: { ran: true, rc: 0 } }), 1)
  assert.equal(combineScore({ verify: { ran: true, rc: 1 } }), 0)
  assert.equal(combineScore({ verify: { ran: true, rc: 0 }, rubric: { score: 0.5 } }), 0.7)
  assert.equal(combineScore({ verify: { ran: true, rc: 1 }, rubric: { score: 0.5 } }), 0.3)
  assert.equal(
    combineScore({ verify: { ran: true, rc: 1 }, rubric: { score: 0.9 }, verifyGate: true }),
    0,
  )

  const guard = buildWorkspaceGuardPrompt('/home/alice', '/tmp/dsh-train-1', 'source ~/SW/env.sh')
  assert.match(guard, /\/home\/alice/)
  assert.match(guard, /\/tmp\/dsh-train-1/)
  assert.match(guard, /source ~\/SW\/env\.sh/)
})

test('严格 Cordis 上下文不触发未注入属性访问异常', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'studio-cordis-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const strictCtx = new Proxy(
    {
      get(name) {
        if (name === 'agentDefaultModel') {
          return { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }) }
        }
        return undefined
      },
    },
    {
      get(target, prop) {
        if (prop === 'agentDefaultModel' || prop === 'llm') {
          throw new Error(`cannot get property "${String(prop)}" without inject`)
        }
        return target[prop]
      },
    },
  )
  const node = training(strictCtx, home, () => ({ url: 'http://127.0.0.1:3900' }), () => () => {})
  const s = await node.handle({ action: 'trainingStatus' })
  assert.equal(s.model, 'deepseek-official / deepseek-flash')
})
