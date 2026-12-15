import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { transferTree } from '../lib/sync.js'
import { mountClient } from './harness/render.js'

function temp(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-transfer-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test('full download counts more than 2000 files and descends past 8 levels', async t => {
  const local = temp(t)
  const file = name => ({ filename: name, attrs: { size: 4, isDirectory: () => false, isFile: () => true } })
  const sftp = {
    readdir: async p => p.length < 25 ? [{ filename: 'x', attrs: { isDirectory: () => true } }]
      : Array.from({ length: 2010 }, (_, i) => file(String(i))),
  }
  const result = await transferTree(sftp, '/r', local, { dryRun: true })
  assert.equal(result.files, 2010)
  assert.equal(result.bytes, 8040)
})

test('upload reports chunks and keeps going after a rejected file', async t => {
  const local = temp(t)
  for (const name of ['good', 'broken']) writeFileSync(path.join(local, name), 'abcd')
  const events = []
  const stats = await transferTree({
    lstat: async () => ({ isFile: () => true }),
    fastPut: async (_, dest, step) => {
      if (dest === '/r/broken') throw new Error('permission denied')
      step(2)
      step(4)
    },
  }, '/r', local, { upload: true, progress: event => events.push(event) })
  assert.equal(stats.files, 1)
  assert.equal(stats.errors[0].reason, 'permission denied')
  assert(events.some(p => p.bytes === 2 && p.totalBytes === 8))
  assert.equal(events.at(-1).done, 2)
  assert.equal(events.at(-1).failed, 1)
})

test('failed download preserves original file', async t => {
  const local = temp(t)
  mkdirSync(path.join(local, 'src'))
  writeFileSync(path.join(local, 'main'), 'original')
  const stats = await transferTree({
    readdir: async () => [{ filename: 'main', attrs: { size: 5, isDirectory: () => false, isFile: () => true } }],
    fastGet: async (_, dest) => { writeFileSync(dest, 'bad'); throw new Error('disconnected') },
  }, '/r', local)
  assert.equal(stats.errors.length, 1)
  assert.equal(readFileSync(path.join(local, 'main'), 'utf8'), 'original')
})

test('workspace chip renders real byte progress and stops polling on completion', async t => {
  let finish, id
  const response = data => ({ ok: true, status: 200, json: async () => data })
  const ui = mountClient({ fetch: async (url, opts) => {
    if (url.endsWith('/bindings')) return response({ mirrors: [{ dir: '/local', host: 'dev', remotePath: '/r' }] })
    if (url.endsWith('/sync-workspace')) {
      id = JSON.parse(opts.body).transferId
      return new Promise(resolve => { finish = () => resolve(response({ ok: true, files: 2, bytes: 1024 })) })
    }
    if (url.endsWith('transfer-progress?id=' + id)) return response({
      progress: { phase: 'transfer', done: 1, total: 2, bytes: 512, totalBytes: 1024, speed: 2048, current: 'src/main.c' },
    })
    return response({})
  } })
  t.after(() => ui.dispose())
  const render = () => ui.settleComponent(ui.component('conversation.session.header.utilities'), { sessionId: 's', useSessions: () => '/local' })
  ui.button(await render(), /dev/).el.props.onClick()
  const dialog = ui.components(await render())[0]
  const pending = ui.button(dialog.props.footer, /全量下载/).el.props.onClick()
  assert.match(id, /^[0-9a-f]{32}$/)
  await ui.fireIntervals()
  const tree = await render()
  assert.match(ui.text(tree), /50%/)
  assert.match(ui.text(tree), /src\/main.c/)
  assert.match(ui.text(tree), /2.0 KiB\/s/)
  finish()
  await pending
  assert.match(ui.text(await render()), /已完成/)
  assert(!ui.intervals().includes(350))
})
