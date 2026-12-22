import { fixturePassword, login } from './login.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProjectConfigServer } from '../server.js'
import { data, validate } from '../lib/assets.js'
import { digest, unpack } from '../lib/packages.js'
import { migrate } from '../migrate.js'
const zip = readFileSync(new URL('../../../examples/cpp-code-review.zip', import.meta.url))
const pkg = unpack(zip.toString('base64'))
const skill = {
  id: 'review',
  name: 'review',
  folder: 'cpp',
  type: 'Skill',
  paths: [...pkg.files.keys()],
  content: pkg.content,
  zip: zip.toString('base64'),
}
async function setup(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'studio-'))
  const s = await createProjectConfigServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    adminPassword: fixturePassword,
    readToken: 'read',
  })
  t.after(async () => {
    await s.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const cookie = await login(s)
  async function req(path, body, token = 'admin', expected = 200) {
    const response = await fetch(s.url + '/api/' + path, {
      headers: {
        ...(token === 'admin' ? { cookie } : { authorization: 'Bearer ' + token }),
        'content-type': 'application/json',
      },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    })
    const b = Buffer.from(await response.arrayBuffer())
    assert.equal(response.status, expected, b.toString().slice(0, 120))
    return JSON.parse(b)
  }
  const admin = (path, body, status) => req('admin/projects' + path, body, 'admin', status)
  const read = (path, status) => req('v2/projects' + path, null, 'read', status)
  return { admin, read, req, dataDir }
}
test('isolated drafts, tokens, stale writes and immutable publications', async (t) => {
  const { req, admin, read } = await setup(t)
  await req('admin/projects', null, 'read', 401)
  await req('v2/projects', null, 'invalid', 401)
  const p = await admin('', { name: 'P' }, 201),
    path = '/' + p.id
  assert.deepEqual(p.assets, [])
  assert.deepEqual((await read('')).projects, [])
  await admin(path + '/assets', { revision: 1, assets: [...data, skill] })
  await admin(path + '/publish', { revision: 1 }, 409)
  const v = await admin(path + '/publish', { revision: 2 })
  assert.equal((await admin(path + '/publish', { revision: 2 })).revision, 1)
  const cat = await read(path + '/objects/' + v.sha)
  assert.equal(cat.assets.find((a) => a.id === 'review').files.length, skill.paths.length)
  assert.ok(!JSON.stringify(cat).includes('base64') && !JSON.stringify(cat).includes(data[0].content))
  await admin(path + '/assets', { revision: 2, assets: [] })
  assert.equal((await read(path + '/manifest')).revision, 1)
  assert.equal((await admin(path + '/publish', { revision: 3 })).revision, 2)
  assert.equal((await read(path + '/objects/' + v.sha)).revision, 1)
  assert.equal((await admin(path + '/releases')).releases.length, 2)
  const other = await admin('', { name: 'Q' }, 201)
  await admin('/' + other.id + '/publish', { revision: 1 })
  await read('/' + other.id + '/objects/' + v.sha, 404)
})
test('copy traverses dependencies once and reassigns every identifier', async (t) => {
  const { admin } = await setup(t)
  const a = await admin('', { name: 'A', assets: data }, 201),
    b = await admin('', { name: 'B' }, 201)
  const body = { from: a.id, revision: 1, sourceRevision: 1, asset: 'design' }
  await admin('/' + b.id + '/copy', { ...body, sourceRevision: 0 }, 409)
  const result = await admin('/' + b.id + '/copy', body)
  assert.equal(validate(result.assets).length, 7)
  assert.ok(result.assets.every((x) => !x.auto && !data.some((a) => a.id === x.id)))
  assert.equal((await admin('/' + a.id)).assets.length, data.length)
})
test('migration is draft-only and repeatable. Old archives are verified', async (t) => {
  const { admin, read, dataDir } = await setup(t)
  const original = JSON.stringify({
    projects: [
      { name: 'old', matchers: { localPaths: ['UNWANTED'] }, docs: [{ title: 'build', content: 'compile' }] },
    ],
  })
  writeFileSync(join(dataDir, 'projects.json'), original)
  const dir = join(dataDir, 'studio')
  mkdirSync(join(dir, 'archives'), { recursive: true })
  const { zip: _, ...meta } = skill
  writeFileSync(join(dir, 'archives', digest(zip)), zip)
  writeFileSync(join(dir, 'draft.json'), JSON.stringify({ assets: [{ ...meta, archive: digest(zip) }] }))
  await migrate(dataDir)
  assert.ok((await migrate(dataDir)).every((x) => x.startsWith('跳过')))
  assert.deepEqual((await read('')).projects, [])
  const drafts = await Promise.all((await admin('')).projects.map((p) => admin('/' + p.id)))
  assert.equal(drafts.length, 2)
  assert.equal(drafts.find((p) => p.name === 'old').assets[0].auto, false)
  assert.ok(!JSON.stringify(drafts).includes('UNWANTED'))
  assert.equal(drafts.find((p) => p.name !== 'old').assets[0].zip, skill.zip)
  assert.equal(readFileSync(join(dataDir, 'projects.json'), 'utf8'), original)
})
test('reject invalid ZIP, inconsistent preview, bad refs and malformed projects', async (t) => {
  const { admin } = await setup(t)
  const invalid = Buffer.from(zip)
  invalid[0] = 0
  assert.throws(() => unpack(invalid.toString('base64')))
  await admin('', { name: 'bad', assets: [{ ...skill, content: 'fake' }] }, 400)
  await admin('', { name: 'bad', assets: data.filter((a) => a.id !== 'device') }, 400)
  await admin('', { name: '   ' }, 400)
})

test('admin annotations are private, immutable revisions and stale writes are protected', async (t) => {
  const { admin, read, req } = await setup(t)
  const { id } = await admin('', { name: 'Demo', assets: [skill] }, 201)
  const path = '/' + id + '/'
  const m = await admin(path + 'publish', { revision: 1, label: 'Initial', notes: 'Private' })
  const command = { revision: 1, published: 1, target: 1, edit: 0 }
  await req('admin/projects' + path + 'releases/1', null, 'read', 401)
  await read(path + 'releases/1', 404)
  await read(path + 'objects/1', 404)
  await admin(path + 'delete', command, 409)
  await admin(path + 'rollback', command, 409)
  await admin(path + 'annotate', { ...command, label: 'x'.repeat(121) }, 400)
  await admin(path + 'annotate', { ...command, label: 'A', notes: 'Admin only', sha: 'oops', assets: [] })
  await admin(path + 'annotate', command, 409)
  assert.deepEqual(await read(path + 'manifest'), m)
  assert(!('notes' in m))
  const [r] = (await admin(path + 'releases')).releases
  assert.equal(r.label, 'A')
  assert.equal(r.notes, 'Admin only')
  assert(!('archives' in r))
  const detail = await admin(path + 'releases/1')
  assert.equal(detail.assets[0].content, skill.content)
  assert(!('zip' in detail.assets[0]))
  assert.equal(detail.assets[0].files.length, skill.paths.length)
  await admin(path + 'assets', { revision: 1, assets: [] })
  await admin(path + 'publish', { revision: 2, published: 1 })
  await admin(path + 'delete', { ...command, revision: 2, edit: 1 }, 409)
  await admin(path + 'restore', { ...command, published: 2, edit: 1 }, 409)
  await admin(path + 'delete', { ...command, published: 2, revision: 2 }, 409)
  await admin(path + 'delete', { ...command, published: 2, revision: 2, target: '../1' }, 404)
})

test('rollback republishes verified history without touching draft, restore keeps the original ZIP', async (t) => {
  const { admin, read, dataDir } = await setup(t)
  const { id } = await admin('', { name: 'A', summary: 'first', assets: [...data, skill] }, 201)
  const path = '/' + id + '/'
  const v1 = await admin(path + 'publish', { revision: 1 })
  await admin('/' + id, { revision: 1, name: 'B' })
  await admin(path + 'assets', { revision: 2, assets: [] })
  await admin(path + 'publish', { revision: 3 })
  await admin('/' + id, { revision: 3, name: 'WIP' })
  const command = { target: 1, revision: 4, published: 2, edit: 0 }
  const v3 = await admin(path + 'rollback', command)
  assert.equal(v3.revision, 3)
  assert.equal(v3.name, 'A')
  assert.equal(v3.draft, null)
  assert.deepEqual(
    (await read(path + 'objects/' + v3.sha)).assets,
    (await read(path + 'objects/' + v1.sha)).assets,
  )
  assert.equal((await admin('/' + id)).name, 'WIP')
  await admin(path + 'publish', { revision: 4, published: 2 }, 409)
  await admin(path + 'delete', { ...command, published: 3 })
  await admin(path + 'releases/1', null, 404)
  const restored = await admin(path + 'restore', { ...command, target: 3, published: 3 })
  assert.equal(restored.revision, 5)
  assert.equal(restored.name, 'A')
  assert.equal(restored.summary, 'first')
  assert.deepEqual(restored.assets.at(-1), skill)
  assert.deepEqual(
    restored.assets.find((a) => a.id === 'design'),
    data.find((a) => a.id === 'design'),
  )
  assert.equal((await read(path + 'manifest')).revision, 3)
  await admin(path + 'assets', { revision: 5, assets: [] })
  const latest = await admin(path + 'publish', { revision: 6, published: 3 })
  assert.equal(latest.revision, 4)
  const archive = join(dataDir, 'projects-v2', id, 'archives', digest(zip))
  assert.deepEqual(readFileSync(archive), zip)
  await admin(path + 'delete', { target: 3, revision: 6, published: 4, edit: 0 })
  assert.throws(() => readFileSync(archive), { code: 'ENOENT' })
  assert.deepEqual(
    (await admin(path + 'releases')).releases.map((r) => r.revision),
    [4, 2],
  )
})

test('legacy unpacked ZIP restores all files, corrupt objects leave draft and latest unchanged', async (t) => {
  const { admin, read, dataDir } = await setup(t)
  const { id } = await admin('', { name: 'A', assets: [skill] }, 201)
  const path = '/' + id + '/',
    dir = join(dataDir, 'projects-v2', id)
  const v1 = await admin(path + 'publish', { revision: 1 })
  writeFileSync(join(dir, 'v1.json'), JSON.stringify(v1))
  await admin(path + 'assets', { revision: 1, assets: [] })
  const v2 = await admin(path + 'publish', { revision: 2 })
  const cmd = { target: 1, revision: 2, published: 2, edit: 0 }
  const restored = await admin(path + 'restore', cmd)
  assert.deepEqual(unpack(restored.assets[0].zip).files, pkg.files)
  const ref = (await read(path + 'objects/' + v1.sha)).assets[0].files.at(-1)
  writeFileSync(join(dir, 'objects', ref.sha), 'corrupt')
  for (const op of ['restore', 'rollback']) await admin(path + op, { ...cmd, revision: 3 }, 400)
  assert.equal((await admin('/' + id)).revision, 3)
  assert.deepEqual(await read(path + 'manifest'), v2)
})

const mcp = {
  id: 'server',
  name: 'Code',
  type: 'MCP',
  content: '',
  folder: 'test',
  key: 'code',
  url: 'https://example.org/mcp',
}
const guide = {
  id: 'search',
  name: 'search',
  type: 'Skill',
  folder: 'test',
  content: '---\nname: search\ndescription: Search code.\nmetadata:\n  mcp: [code, code]\n---\nFind symbols.',
}
const expert = {
  id: 'dev',
  type: 'Agent',
  name: 'Developer',
  folder: 'test',
  content: 'review code',
  skills: ['search'],
  contexts: [],
  mcps: ['server'],
}
test('MCP settings are versioned, validate logical dependencies and never accept embedded secrets or commands', async (t) => {
  const { admin, read } = await setup(t)
  const project = await admin('', { name: 'P', assets: [guide] }, 201)
  const path = '/' + project.id + '/'
  assert.deepEqual(project.assets[0].mcpKeys, ['code'])
  await admin(path + 'publish', { revision: 1 }, 400)
  for (const bad of [
    { url: 'file:///tmp/a' },
    { url: 'https://a:b@host/mcp' },
    { url: 'https://host/mcp?token=secret' },
    { headers: {} },
    { command: 'bad' },
    { key: 'bad key' },
  ]) {
    await admin(path + 'assets', { revision: 1, assets: [{ ...mcp, ...bad }] }, 400)
  }
  await admin(path + 'assets', { revision: 1, assets: [mcp, { ...mcp, id: 'second' }] }, 400)
  await admin(path + 'assets', { revision: 1, assets: [guide, expert] }, 400)
  await admin(path + 'assets', { revision: 1, assets: [guide, expert, mcp] })
  const v = await admin(path + 'publish', { revision: 2 })
  const db = await read(path + 'objects/' + v.sha)
  assert.deepEqual(db.assets[0].mcpKeys, ['code'])
  assert.deepEqual(db.assets[1].mcps, ['server'])
  assert.equal(db.assets[2].url, mcp.url)
  await admin(path + 'assets', { revision: 2, assets: [{ ...mcp, url: 'https://example.com/mcp' }] })
  await admin(path + 'publish', { revision: 3 })
  const restore = await admin(path + 'restore', { target: 1, published: 2, edit: 0, revision: 3 })
  assert.equal(restore.assets[2].url, mcp.url)
  assert.deepEqual(restore.assets[1].mcps, ['server'])
})
test('project copies use the target project endpoint for the same logical name', async (t) => {
  const { admin } = await setup(t)
  const from = await admin('', { name: 'A', assets: [mcp, guide, expert] }, 201)
  const to = await admin('', { name: 'B' }, 201)
  const path = '/' + to.id + '/'
  const copy = { from: from.id, asset: 'dev', sourceRevision: 1, revision: 1 }
  await admin(path + 'copy', copy, 400)
  await admin(path + 'assets', {
    revision: 1,
    assets: [{ ...mcp, id: 'dest', url: 'https://b.example.org/mcp' }],
  })
  const copied = await admin(path + 'copy', { ...copy, revision: 2 })
  assert.deepEqual(copied.assets.find((x) => x.type === 'Agent').mcps, ['dest'])
  assert(!JSON.stringify(copied).includes(mcp.url))
  await admin(path + 'publish', { revision: 3 })
})
test('admin probe contacts only configured endpoints, never executes tools or forwards Studio keys', async (t) => {
  const { admin, req } = await setup(t)
  const { endpoint } = await import('../../../plugins/software-workflow/test/rc5/mcp.mjs')
  const { server, url, requests } = await endpoint('probe')
  const previous = process.env.STUDIO_MCP_PROBE_URLS
  t.after(() => {
    server.close()
    if (previous === undefined) delete process.env.STUDIO_MCP_PROBE_URLS
    else process.env.STUDIO_MCP_PROBE_URLS = previous
  })
  const p = await admin('', { name: 'test' }, 201)
  const path = '/' + p.id + '/probe'
  process.env.STUDIO_MCP_PROBE_URLS = url + '/other'
  assert.deepEqual(await admin(path, { url }), { needsApproval: true, url })
  assert.equal(requests.length, 0)
  process.env.STUDIO_MCP_PROBE_URLS = url
  assert.deepEqual(await req('admin/mcp-probes'), { addresses: [{ url, fixed: true }] })
  await req('admin/mcp-probes', { action: 'revoke', url }, 'admin', 409)
  await req('admin/projects' + path, { url }, 'read', 401)
  assert.deepEqual(
    (await admin(path, { url })).tools.map((t) => t.name),
    ['code_catalog', 'code_explore', 'code_search'],
  )
  assert.deepEqual(
    requests.map((r) => r.method),
    ['initialize', 'notifications/initialized', 'tools/list'],
  )
  assert(!requests.some((r) => r.auth))
})

test('web permissions are admin-only, persisted independently, precise and revocable', async (t) => {
  const { admin, req, dataDir } = await setup(t)
  const { endpoint } = await import('../../../plugins/software-workflow/test/rc5/mcp.mjs')
  const { server, url, requests } = await endpoint('targets')
  t.after(() => server.close())
  const p = await admin('', { name: 'A', assets: [{ ...mcp, url }] }, 201)
  const project = '/' + p.id
  const path = project + '/probe'
  const api = 'admin/mcp-probes'
  const change = { action: 'allow', url }
  await req(api, null, 'read', 401)
  await req(api, change, 'read', 401)
  await req('v2/mcp-probes', null, 'read', 404)
  await req(api, { ...change, url: url + '?key=demo' }, 'admin', 400)
  await req(api, { ...change, url: 'file:///demo' }, 'admin', 400)
  await req(api, { ...change, url: 'http://example.org:100000/mcp' }, 'admin', 400)
  await req(api, { ...change, url: 'https://user:pass@example.org/mcp' }, 'admin', 400)
  assert.deepEqual(await req(api), { addresses: [] })
  assert.deepEqual(await admin(path, { url }), { needsApproval: true, url })
  assert.equal(requests.length, 0)
  const list = { addresses: [{ url, fixed: false }] }
  assert.deepEqual(await req(api, change), list)
  assert.deepEqual(await req(api, change), list)
  assert.equal((await admin(path, { url: url + '/other' })).needsApproval, true)
  assert.equal(requests.length, 0)
  assert.equal((await admin(path, { url })).tools.length, 3)
  assert.equal((await admin(project)).revision, 1)
  const restarted = await createProjectConfigServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    readToken: 'read',
  })
  try {
    const r = await fetch(restarted.url + '/api/' + api, { headers: { cookie: await login(restarted) } })
    assert.deepEqual(await r.json(), list)
  } finally {
    await restarted.close()
  }
  assert.deepEqual(await req(api, { action: 'revoke', url }), { addresses: [] })
  assert.equal((await admin(path, { url })).needsApproval, true)
  assert.equal(requests.length, 3)
})

test('no server probing on unauthenticated installations, no browser fallback', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'studio-noauth-'))
  const app = await createProjectConfigServer({ host: '127.0.0.1', port: 0, dataDir })
  t.after(async () => {
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const post = (path, b) =>
    fetch(app.url + '/api/admin/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(b),
    })
  for (const path of ['projects', 'mcp-probes', 'projects/00000000-0000-0000-0000-000000000000/probe']) {
    const r = await post(path, { url: 'http://127.0.0.1:1/mcp', action: 'allow' })
    assert.equal(r.status, 401)
  }
})
