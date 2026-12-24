import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectStore } from '../lib/studio.js'
import { folderFiles, pack } from '../lib/packages.js'
import { createProjectConfigServer } from '../server.js'
import { login, fixturePassword } from './login.js'

const encoded = (x) => Buffer.from(x).toString('base64')
const text = '\ufeff---\r\nname: review\r\ndescription: 审查\r\n---\r\n# 审查\r\n\r\n正文\r\n'
function skill(raw = text) {
  return {
    type: 'Skill', id: 'review', name: 'review', folder: 'POTB',
    content: raw.trim(),
    paths: ['审查/scripts/a.js', '审查/SKILL.md', '审查/references/v1/说明.md',
      '审查/references/v2/说明.md', '审查/assets/img.bin', '审查/empty.txt'],
    directory: [encoded('throw Error("do not run")'), encoded(raw), encoded('旧'), encoded('新'),
      encoded([0, 255, 5]), ''],
  }
}
function temp(t) {
  const path = mkdtempSync(join(tmpdir(), 'studio-folder-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

test('HTTP folder upload, publication, same-name attachments, copy, rollback and restore', async (t) => {
  const dataDir = temp(t)
  const app = await createProjectConfigServer({
    dataDir, host: '127.0.0.1', port: 0, adminPassword: fixturePassword, readToken: 'read',
  })
  t.after(() => app.close())
  const cookie = await login(app)
  async function post(path, body, status = 200) {
    const r = await fetch(app.url + '/api/admin/projects' + path, {
      method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await r.json()
    assert.equal(r.status, status, data.error)
    return data
  }
  const { id } = await post('', { name: 'Source' }, 201)
  const target = await post('', { name: 'Target' }, 201)
  const path = '/' + id + '/'
  const url = app.url + '/api/v2/projects' + path
  const get = (k) => fetch(url + k, { headers: { authorization: 'Bearer read' } })
  const a = skill()
  const agent = { id: 'agent', type: 'Agent', name: 'Agent', folder: 'POTB', contexts: [], skills: [a.id], content: 'read' }
  const assets = [a, agent]
  const db = await post(path + 'assets', { revision: 1, assets })
  assert.deepEqual(db.assets, assets)
  assert.equal((await get('manifest')).status, 404)
  const copy = await post('/' + target.id + '/copy', {
    revision: 1, from: id, sourceRevision: 2, asset: agent.id,
  })
  const copied = copy.assets.find((x) => x.type === 'Skill')
  assert.deepEqual({ ...copied, id: a.id }, a)
  assert.deepEqual(copy.assets[0].skills, [copied.id])
  await post(path + 'publish', { revision: 2, published: 0 })
  assert.equal((await fetch(url + 'manifest')).status, 401)
  const manifest = await (await get('manifest')).json()
  assert.ok(!('directories' in manifest))
  const cat = await (await get('objects/' + manifest.sha)).json()
  const publicSkill = cat.assets[0]
  assert.ok(!('zip' in publicSkill || 'directory' in publicSkill))
  assert.equal(publicSkill.entry, a.paths[1])
  assert.deepEqual(publicSkill.files.map((f) => f.path), a.paths)
  for (const [i, f] of publicSkill.files.entries()) {
    const bytes = await (await get('objects/' + f.sha)).arrayBuffer()
    assert.equal(encoded(bytes), a.directory[i])
  }
  await post(path + 'assets', { revision: 2, assets: [] })
  await post(path + 'publish', { revision: 3, published: 1 })
  await post(path + 'rollback', { revision: 3, published: 2, target: 1, edit: 0 })
  const restored = await post(path + 'restore', { revision: 3, published: 3, target: 3, edit: 0 })
  assert.deepEqual(restored.assets, assets)
})

test('folder rejects conflicting paths, missing or ambiguous entries and inconsistent payloads', (t) => {
  const store = projectStore(temp(t))
  const reject = (asset) => assert.throws(() => store.create({ name: 'Invalid', assets: [asset] }))
  for (const path of ['审查/../out', '审查/.', '审查//x', 'C:/x', '/tmp/x', '审查/a\\b', '审查/\0',
    'other/x', '审查/files/SKILL.md', '审查/SKILL.md', '审查/references', '审查/SKILL.md/x', null]) {
    const a = skill()
    a.paths[0] = path
    reject(a)
  }
  const a = skill()
  reject({ ...a, paths: a.paths.slice(1) })
  reject({ ...a, paths: a.paths.map((p) => p.replace('SKILL.md', 'notes.md')) })
  reject({ ...a, zip: 'YWJj' })
  reject({ ...a, content: 'different' })
  reject({ ...a, directory: a.directory.with(0, 'bad!') })
  reject({ ...a, directory: a.directory.with(1, encoded([255])) })
  reject({ ...a, directory: a.directory.with(1, encoded([0])) })
  reject(skill('x'.repeat(450001)))
  reject({ ...a, paths: Array.from({length: 2049}, (_, i) => i ? 'a/' + i : 'a/SKILL.md'),
    directory: [encoded(text), ...Array(2048).fill('')] })
  const chunk = encoded(Buffer.alloc(4 * 1024 * 1024))
  assert.throws(() => folderFiles({ ...a, directory: [chunk, encoded(text), chunk, chunk, chunk, ''] }), /16 MiB/)
  assert.deepEqual(store.list(true), [])
})

test('folder metadata follows the existing MCP publication rules', (t) => {
  const store = projectStore(temp(t))
  const a = skill(text.replace('name: review', 'name: review\r\nmetadata:\r\n  mcp: [code]'))
  const db = store.create({ name: 'P', assets: [a] })
  const project = store.project(db.id)
  assert.deepEqual(db.assets[0].mcpKeys, ['code'])
  assert.throws(() => project.publish(db, {}), /缺少 MCP/)
  db.assets.push({ id: 'm', type: 'MCP', key: 'code', name: 'Index', content: '', folder: 'A', url: 'https://example.org/mcp' })
  project.publish(db, {})
  assert.deepEqual(project.snapshot(project.find(1), true).assets[0], a)
})

test('ZIP and plain Skill restore in their original format alongside directory imports', (t) => {
  const store = projectStore(temp(t))
  const plain = { type: 'Skill', name: 'simple', id: 'simple', folder: 'A', content: 'hello' }
  const files = new Map([['SKILL.md', Buffer.from('hello')], ['lib/a', Buffer.from('x')]])
  const archive = { ...plain, id: 'archive', name: 'zip', paths: [...files.keys()], zip: pack(files) }
  const db = store.create({ name: 'P', assets: [plain, archive, skill()] })
  const p = store.project(db.id)
  p.publish(db, {})
  assert.deepEqual(p.snapshot(p.find(1), true).assets, db.assets)
})
