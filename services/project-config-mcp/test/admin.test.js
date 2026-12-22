import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createProjectConfigServer } from '../server.js'
import { passwordRecord, resetAdmin } from '../lib/admin.js'
import { login, fixturePassword } from './login.js'

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-login-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function start(dataDir, options = {}) {
  return createProjectConfigServer({ host: '127.0.0.1', port: 0, dataDir, ...options })
}
async function request(app, path, body, cookie = '', headers = {}) {
  const res = await fetch(app.url + '/api/admin/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, 'content-type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  await res.text()
  return res
}

test('anonymous access, old tokens and read tokens cannot manage assets, versions or MCP', async (t) => {
  const dir = directory(t)
  const app = await start(dir, { adminToken: 'old', readToken: 'reader', adminPassword: fixturePassword })
  t.after(() => app.close())
  const cookie = await login(app)
  assert.equal((await request(app, 'projects', { name: 'P' }, cookie)).status, 201)
  const id = '00000000-0000-0000-0000-000000000000'
  for (const headers of [{}, { authorization: 'Bearer old' }, { authorization: 'Bearer reader' }]) {
    for (const path of [
      'projects',
      'mcp-probes',
      'password',
      ...['assets', 'copy', 'publish', 'delete', 'annotate', 'rollback', 'restore', 'probe'].map(
        (op) => 'projects/' + id + '/' + op,
      ),
    ])
      assert.equal((await request(app, path, {}, '', headers)).status, 401)
    assert.equal((await request(app, 'projects', null, '', headers)).status, 401)
  }
  assert.equal(
    (await request(app, 'projects', {}, cookie, { origin: 'https://example.invalid' })).status,
    403,
  )
  assert.equal((await request(app, 'projects', {}, cookie, { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await request(app, 'logout', {}, cookie)).status, 200)
  assert.equal((await request(app, 'projects', null, cookie)).status, 401)
})
test('private installer seeds once, password changes invalidate sessions and persist across upgrades', async (t) => {
  const dir = directory(t)
  const seed = join(dir, 'initial-admin.json')
  writeFileSync(seed, JSON.stringify(await passwordRecord(fixturePassword)))
  let app = await start(dir, { adminSeed: seed })
  t.after(() => app.close())
  assert.equal((await fetch(app.url + '/initial-admin.json')).status, 404)
  assert.equal((await fetch(app.url + '/data/studio-admin.json')).status, 404)
  const loginBody = { username: 'admin', password: fixturePassword }
  const response = await request(app, 'login', loginBody)
  assert.equal(response.status, 200)
  const raw = response.headers.get('set-cookie')
  assert.match(raw, /HttpOnly/)
  assert.match(raw, /SameSite=Strict/)
  const cookie = raw.split(';')[0],
    other = await login(app)
  const newPassword = fixturePassword + '-new'
  assert.equal((await request(app, 'password', { password: 'wrong', newPassword }, cookie)).status, 400)
  assert.equal(
    (await request(app, 'password', { password: fixturePassword, newPassword: 'short' }, cookie)).status,
    400,
  )
  assert.equal(
    (await request(app, 'password', { password: fixturePassword, newPassword }, cookie)).status,
    200,
  )
  assert(!readFileSync(join(dir, 'studio-admin.json'), 'utf8').includes(fixturePassword))
  for (const c of [cookie, other]) assert.equal((await request(app, 'projects', null, c)).status, 401)
  const beforeRestart = await login(app, newPassword)
  await app.close()
  app = await start(dir, { adminSeed: seed, adminPassword: fixturePassword })
  assert.equal((await request(app, 'projects', null, beforeRestart)).status, 401)
  assert.equal((await request(app, 'login', loginBody)).status, 401)
  await login(app, newPassword)
})
test('locked source install supports local reset and failed login throttling', async (t) => {
  const dir = directory(t)
  const initial = await start(dir)
  assert.equal(initial.adminConfigured, false)
  assert.equal((await request(initial, 'login', { username: 'admin', password: 'anything' })).status, 403)
  await initial.close()
  const password = await resetAdmin(dir)
  const app = await start(dir)
  t.after(() => app.close())
  await login(app, password)
  for (let i = 0; i < 5; i++) {
    const result = await request(app, 'login', { username: 'other', password })
    assert.equal(result.status, 401)
    assert.equal(result.headers.get('set-cookie'), null)
  }
  assert.equal((await request(app, 'login', { username: 'admin', password })).status, 429)
})
