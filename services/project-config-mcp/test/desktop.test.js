import test from 'node:test'
import assert from 'node:assert/strict'
import { original, replaceBody, skillInput, skillBundleKey, verifyTarget } from '../lib/desktop.js'
import { pack, unpack, folderFiles } from '../lib/packages.js'
const prefix = '---\r\nname: demo\r\ndescription: 保留\r\n---\r\n'
const files = new Map([
  ['demo/SKILL.md', Buffer.from(prefix + '旧版')],
  ['demo/docs/example.md', Buffer.from('范例')],
  ['demo/bar.bin', Buffer.from([0, 20, 255])],
])
for (const kind of ['directory', 'zip', 'plain'])
  test('只更新正文并保留文件头及原始附件 ' + kind, () => {
    const asset = { type: 'Skill', id: 's', name: 'demo', content: prefix + '旧版' }
    if (kind !== 'plain') asset.paths = [...files.keys()]
    if (kind === 'directory') asset.directory = Array.from(files.values(), (x) => x.toString('base64'))
    if (kind === 'zip') asset.zip = pack(files)
    assert.equal(original(asset), '旧版')
    const digest = skillBundleKey(asset)
    assert.throws(() => replaceBody(asset, '---\nname: replaced\n---\n注入'))
    replaceBody(asset, '新版')
    assert.equal(asset.content, prefix + '新版')
    assert.equal(skillBundleKey(asset), digest)
    if (kind !== 'plain') {
      const pack = asset.zip ? unpack(asset.zip) : folderFiles(asset)
      assert.equal(pack.content, asset.content)
      assert.deepEqual(pack.files.get('demo/bar.bin'), files.get('demo/bar.bin'))
      assert.deepEqual(skillInput(asset).resources, [{ path: 'demo/docs/example.md', text: '范例' }])
    }
    asset.content = asset.content.replace('保留', '修改')
    assert.notEqual(skillBundleKey(asset), digest)
  })
test('执行环境必须逐项匹配', () => {
  const target = { host: '127.0.0.1', port: 2222, username: 'test', fingerprint: 'abcd' }
  verifyTarget(target, { target })
  for (const k in target)
    assert.throws(() => verifyTarget(target, { target: { ...target, [k]: 'unexpected' } }))
})
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProjectConfigServer } from '../server.js'
import { login, fixturePassword } from './login.js'
import { desktopConfig } from '../lib/desktop.js'
test('Studio 节点按项目绑定，拒绝伪造验收，不能重复配对，停止后离线', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'studio-node-'))
  const app = await createProjectConfigServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    adminPassword: fixturePassword,
  })
  const previous = process.env.STUDIO_TRAINING_CONFIG
  t.after(async () => {
    await app.close()
    if (previous === undefined) delete process.env.STUDIO_TRAINING_CONFIG
    else process.env.STUDIO_TRAINING_CONFIG = previous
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
      body: JSON.stringify(b),
    })
    const v = await r.json()
    assert.equal(r.status, status, v.error)
    return v
  }
  const { id } = await call('admin/projects', { name: 'test', assets: [] }, 201)
  const tr = 'admin/training/' + id
  const { key } = await call(tr + '/pair', { name: 'desktop' })
  const node = (key, action, target, status) => call('training/node', { action, target }, status, key)
  const cfg = (process.env.STUDIO_TRAINING_CONFIG = join(dataDir, 'config.json'))
  const machine = {
    host: '127.0.0.1',
    port: 22,
    username: 'test',
    hostKey: 'ssh-ed25519 YWJj',
    privateKeyPath: '/x',
  }
  writeFileSync(
    cfg,
    JSON.stringify({
      project: id,
      isolated_worker: true,
      worker: machine,
      judge: { ...machine, username: 'judge' },
      model: 'test',
      max_steps: 10,
      seconds: 60,
    }),
  )
  const { target } = desktopConfig(id)
  await node(key, 'desktopPair', { ...target, username: 'wrong' }, 409)
  const n = await node(key, 'desktopPair', target)
  await node(key, 'desktopPair', target, 401)
  await node(n.key, 'desktopPoll', target)
  assert.equal((await call(tr)).nodes[0].desktop, true)
  await node(n.key, 'finish', target, 409)
  await node(n.key, 'desktopStop', target)
  assert.equal((await call(tr)).nodes[0].online, false)
})
