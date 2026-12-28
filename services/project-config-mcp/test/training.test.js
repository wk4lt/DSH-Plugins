import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createProjectConfigServer } from '../server.js'
import { login, fixturePassword } from './login.js'

test('training requires a paired node, version-checked manual release and isolated drafts', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'studio-train-'))
  const app = await createProjectConfigServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    adminPassword: fixturePassword,
  })
  t.after(async () => {
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const cookie = await login(app)
  async function send(route, b, code = 200, headers = { cookie }) {
    const r = await fetch(app.url + '/api/' + route, {
      method: b ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(b),
    })
    const v = await r.json()
    assert.equal(r.status, code, route + JSON.stringify(v))
    return v
  }
  const agent = {
    id: 'cpp',
    type: 'Agent',
    name: 'C++',
    folder: 'code',
    skills: [],
    contexts: [],
    content: 'base',
  }
  const p = await send('admin/projects', { name: 'test', assets: [agent] }, 201)
  const root = 'admin/projects/' + p.id,
    tr = 'admin/training/' + p.id
  await send(tr, undefined, 401, {})
  const pair = await send(tr + '/pair', { name: 'test node' })
  const api = (key, data, code) => send('training/node', data, code, { authorization: 'Bearer ' + key })
  const node = await api(pair.key, { action: 'pair' })
  await api(pair.key, { action: 'pair' }, 401)
  const poll = () =>
    api(node.key, {
      action: 'poll',
      model: 'mock',
      teacher: 'mock',
      maxSteps: 8,
      maxSeconds: 60,
      suites: [{ name: 'cpp', train: 2, val: 1, test: 1 }],
    })
  await poll()
  const create = async () => {
    const { revision, published } = await send(root)
    return (
      await send(tr + '/create', {
        name: 'demo',
        suite: 'cpp',
        agent: 'cpp',
        node: node.id,
        revision,
        published,
        steps: 8,
        seconds: 60,
        batch: 1,
        rounds: 1,
      })
    ).id
  }
  const report = {
    validation: [0, 1],
    selected: 1,
    test: [{ id: 'T', before: 0, after: 1 }],
    evaluations: 6,
    proposals: 1,
  }
  async function train(candidate) {
    const id = await create()
    const { job } = await poll()
    assert.equal(job.id, id)
    const sync = {
      id,
      action: 'sync',
      lease: job.lease,
      events: [{ seq: 1, kind: 'command', detail: 'token=hidden-test-value' }],
    }
    await api(node.key, { ...sync, lease: 'wrong' }, 403)
    await api(node.key, sync)
    await api(node.key, sync)
    await api(node.key, { id, action: 'finish', lease: job.lease, candidate, report })
    const d = await send(tr + '/' + id)
    assert.equal(d.events.length, 1)
    assert.equal(d.events[0].detail, 'token=***')
    return d
  }
  const publish = (d, code = 200, whole = d.whole) =>
    send(tr + '/' + d.id + '/publish', { label: 'training', confirm: d.id, whole }, code)
  const first = await train('approved')
  const summary = await send(tr + '?summary=1')
  assert.equal(summary.latest.id, first.id)
  assert.equal(summary.pending, 1)
  assert.equal(summary.latest.before, 0)
  assert.equal(summary.latest.after, 1)
  assert.equal(summary.latest.total, 1)
  for (const key of ['original', 'candidate', 'events', 'report']) assert.ok(!(key in summary.latest))
  assert.equal(first.whole, true)
  assert.equal((await send(root)).published, 0)
  await publish(first, 409, false)
  await send(tr + '/' + first.id + '/publish', { label: 'unconfirmed', whole: true }, 409)
  await publish(first)
  await publish(first, 409)
  assert.equal((await send(root + '/releases/1')).assets[0].content, 'approved')
  const stale = await train('too late')
  await send(root, { name: 'private edit', revision: 2 })
  await publish(stale, 409)
  await send(tr + '/' + stale.id + '/reject', {})
  const good = await train('release two')
  assert.equal(good.whole, false)
  await publish(good)
  const snapshot = await send(root + '/releases/2')
  assert.equal(snapshot.name, 'test')
  assert.equal(snapshot.assets[0].content, 'release two')
  assert.equal((await send(root)).name, 'private edit')
  const unchanged = await train('release two')
  assert.equal(unchanged.state, 'unchanged')
  await publish(unchanged, 409)
  const id = await create()
  const { job } = await poll()
  await send(tr + '/' + id + '/cancel', {})
  assert.ok((await api(node.key, { id, lease: job.lease, action: 'sync', events: [] })).stop)
  await api(node.key, { id, lease: job.lease, action: 'finish', candidate: 'cancelled', report })
  assert.equal((await send(tr + '/' + id)).state, 'cancelled')
  await send(tr + '/revoke', { node: node.id })
  await api(node.key, { action: 'poll' }, 401)
})
