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

test('full download counts more than 2000 files and descends past 8 levels', async (t) => {
  const local = temp(t)
  const file = (name) => ({ filename: name, attrs: { size: 4, isDirectory: () => false, isFile: () => true } })
  const sftp = {
    readdir: async (p) =>
      p.length < 25
        ? [{ filename: 'x', attrs: { isDirectory: () => true } }]
        : Array.from({ length: 2010 }, (_, i) => file(String(i))),
  }
  const result = await transferTree(sftp, '/r', local, { dryRun: true })
  assert.equal(result.files, 2010)
  assert.equal(result.bytes, 8040)
})

test('upload reports chunks and keeps going after a rejected file', async (t) => {
  const local = temp(t)
  for (const name of ['good', 'broken']) writeFileSync(path.join(local, name), 'abcd')
  const events = []
  const stats = await transferTree(
    {
      lstat: async () => ({ isFile: () => true }),
      fastPut: async (_, dest, step) => {
        if (dest === '/r/broken') throw new Error('permission denied')
        step(2)
        step(4)
      },
    },
    '/r',
    local,
    { upload: true, progress: (event) => events.push(event) },
  )
  assert.equal(stats.files, 1)
  assert.equal(stats.errors[0].reason, 'permission denied')
  assert(events.some((p) => p.bytes === 2 && p.totalBytes === 8))
  assert.equal(events.at(-1).done, 2)
  assert.equal(events.at(-1).failed, 1)
})

test('failed download preserves original file', async (t) => {
  const local = temp(t)
  mkdirSync(path.join(local, 'src'))
  writeFileSync(path.join(local, 'main'), 'original')
  const stats = await transferTree(
    {
      readdir: async () => [
        { filename: 'main', attrs: { size: 5, isDirectory: () => false, isFile: () => true } },
      ],
      fastGet: async (_, dest) => {
        writeFileSync(dest, 'bad')
        throw new Error('disconnected')
      },
    },
    '/r',
    local,
  )
  assert.equal(stats.errors.length, 1)
  assert.equal(readFileSync(path.join(local, 'main'), 'utf8'), 'original')
})

test('workspace chip recovers a dropped start acknowledgement and progress without repeating writes', async (t) => {
  let job,
    starts = 0,
    offline = false
  const response = (data) => ({ ok: true, status: 200, json: async () => data })
  const ui = mountClient({
    fetch: async (url, opts) => {
      if (url.endsWith('/bindings'))
        return response({ mirrors: [{ dir: '/local', host: 'dev', remotePath: '/r' }] })
      if (url.endsWith('/sync-workspace')) {
        starts++
        const body = JSON.parse(opts.body)
        assert.equal(body.background, true)
        job = {
          id: body.transferId,
          direction: body.direction,
          status: 'running',
          progress: {
            method: 'tar.gz',
            phase: 'transfer',
            done: 1,
            total: 2,
            bytes: 512,
            totalBytes: 1024,
            speed: 2048,
            current: 'src/main.c',
          },
        }
        throw new TypeError('Failed to fetch')
      }
      if (url.includes('/workspace-job')) {
        if (offline) throw new TypeError('Failed to fetch')
        if (opts.method === 'POST') {
          assert.equal(JSON.parse(opts.body).id, job.id)
          job = { ...job, status: 'cancelled', error: '已取消' }
        }
        return response({ job })
      }
      return response({})
    },
  })
  t.after(() => ui.dispose())
  const render = () =>
    ui.settleComponent(ui.component('conversation.session.header.utilities'), {
      sessionId: 's',
      useSessions: () => '/local',
    })
  const show = async () => {
    ui.button(await render(), /dev/).el.props.onClick()
    await ui.tick()
    return ui.components(await render())[0]
  }
  let dialog = await show()
  await ui.button(dialog.props.footer, /全量下载/).el.props.onClick()
  assert.match(job.id, /^[0-9a-f]{32}$/)
  assert.match(ui.text(await render()), /50%/)
  assert.match(ui.text(await render()), /src\/main.c/)
  assert.match(ui.text(await render()), /2\.0 KiB\/s/)
  offline = true
  await ui.fireIntervals()
  assert.match(ui.text(await render()), /重新查询/)
  dialog.props.close()
  offline = false
  dialog = await show()
  assert.match(ui.text(await render()), /tar.gz/)
  job = { ...job, status: 'done', result: { ok: true, files: 2, bytes: 1024, method: 'tar.gz', skippedSpecial: 2 } }
  await ui.fireIntervals()
  assert.match(ui.text(await render()), /已完成/)
  assert.match(ui.text(await render()), /已跳过 2 个链接或特殊文件/)
  assert(!ui.intervals().includes(600))
  assert.equal(starts, 1)
  await ui.button(ui.components(await render())[0].props.footer, /全量上传/).el.props.onClick()
  await ui.button(ui.components(await render())[0].props.footer, /取消传输/).el.props.onClick()
  assert.match(ui.text(await render()), /已取消/)
})
