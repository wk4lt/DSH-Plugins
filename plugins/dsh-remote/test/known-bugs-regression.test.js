import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { test } from 'node:test'
import { checkRemoteSandbox, isInsideRemote } from '../lib/remote-sandbox.js'
import { createHost, machine } from './harness/plugin-host.js'
import { startFakeSsh } from './harness/fake-ssh.js'
import { mountClient } from './harness/render.js'

async function freePort() {
  const srv = net.createServer()
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const port = srv.address().port
  await new Promise((resolve) => srv.close(resolve))
  return port
}

async function mappedSession(host, { machineId, localPath, remotePath, sessionId = 'sess-1' }) {
  mkdirSync(localPath, { recursive: true })
  const saved = await host.call('/dsh-remote/mappings', {
    body: { action: 'save', machineId, localPath, remotePath },
  })
  assert.equal(saved.status, 200, saved.raw)
  const m = saved.json.mapping
  const opened = await host.call('/dsh-remote/mirror', {
    body: { machineId: m.machineId, path: m.remotePath, mappingId: m.id, mappingRevision: m.revision },
  })
  assert.equal(opened.status, 200, opened.raw)
  return {
    agent: {
      session: {
        id: sessionId,
        header: { cwd: localPath, createdAt: Date.now() + 1000 },
      },
    },
  }
}

test('BUG-009: isInsideRemote handles Windows drive roots, subdirectories, and UNC paths', () => {
  assert.equal(isInsideRemote('D:\\project\\src\\app.js', 'D:\\project'), true)
  assert.equal(isInsideRemote('d:/project/src/app.js', 'D:\\project'), true)
  assert.equal(isInsideRemote('D:\\project', 'D:\\project'), true)
  assert.equal(isInsideRemote('D:\\project2\\app.js', 'D:\\project'), false)
  assert.equal(isInsideRemote('D:\\project\\..\\outside.txt', 'D:\\project'), false)
  assert.equal(isInsideRemote('D:\\app.js', 'D:\\'), true)
  assert.equal(isInsideRemote('C:\\app.js', 'D:\\'), false)

  assert.equal(isInsideRemote('\\\\server\\share\\proj\\a.js', '\\\\server\\share\\proj'), true)
  assert.equal(isInsideRemote('\\\\SERVER\\Share\\proj\\a.js', '\\\\server\\share\\proj'), true)
  assert.equal(isInsideRemote('\\\\server\\share\\proj2\\a.js', '\\\\server\\share\\proj'), false)
  assert.equal(isInsideRemote('\\\\server\\share\\a.js', '\\\\server\\share'), true)
  assert.equal(isInsideRemote('\\\\server\\other\\a.js', '\\\\server\\share'), false)

  assert.equal(isInsideRemote('/project/src/a.js', '/project'), true)
  assert.equal(isInsideRemote('/project2/a.js', '/project'), false)
  assert.equal(isInsideRemote('/anything', '/'), true)

  const ok = checkRemoteSandbox({
    mode: 'workspace-write',
    operation: 'write',
    path: 'D:\\project\\src\\app.js',
    workspaceRoot: 'D:\\project',
  })
  assert.equal(ok.allowed, true)
  const denied = checkRemoteSandbox({
    mode: 'workspace-write',
    operation: 'write',
    path: 'D:\\other\\app.js',
    workspaceRoot: 'D:\\project',
  })
  assert.equal(denied.allowed, false)
})

test('BUG-006: sandboxPolicy resolution failure fails closed to read-only', { timeout: 10000 }, async (t) => {
  const ssh = await startFakeSsh({ fs: { '/project/existing.txt': 'ok' } })
  t.after(() => ssh.close())
  const host = await createHost({
    machines: [machine(ssh.machine({ id: 'm1', workspace: '/project' }))],
    currentId: 'm1',
    services: {
      sandboxPolicy: {
        resolve() {
          throw new Error('policy service crashed')
        },
      },
    },
  })
  t.after(() => host.dispose())

  const localDir = path.join(host.home, 'checkout-m1')
  const exec = await mappedSession(host, { machineId: 'm1', localPath: localDir, remotePath: '/project' })
  await assert.rejects(
    () => host.tool('rw_write_file').execute({ path: '/project/new.txt', content: 'blocked' }, exec),
    (err) => err && err.code === 'FS_SANDBOX_DENIED',
  )
  assert.equal(ssh.fs.has('/project/new.txt'), false)
})

test('BUG-004 & BUG-005: rw_push enforces read-only sandbox and rw_move validates resolved source and dest', { timeout: 10000 }, async (t) => {
  let mode = 'read-only'
  const ssh = await startFakeSsh({
    fs: {
      '/project/a.txt': 'hello',
      '/outside/keep.txt': 'keep',
    },
  })
  t.after(() => ssh.close())
  const host = await createHost({
    machines: [machine(ssh.machine({ id: 'm1', workspace: '/project' }))],
    currentId: 'm1',
    config: { archiveTransfer: false },
    services: {
      sandboxPolicy: {
        resolve() {
          return { mode }
        },
      },
    },
  })
  t.after(() => host.dispose())

  const localDir = path.join(host.home, 'checkout-m1')
  const exec = await mappedSession(host, { machineId: 'm1', localPath: localDir, remotePath: '/project' })
  writeFileSync(path.join(localDir, 'local-only.txt'), 'from-local')

  // BUG-004: read-only blocks rw_push write, allows dryRun preview.
  await assert.rejects(
    () => host.tool('rw_push').execute({ dryRun: false }, exec),
    (err) => err && err.code === 'FS_SANDBOX_DENIED',
  )
  assert.equal(ssh.fs.has('/project/local-only.txt'), false)

  const preview = await host.tool('rw_push').execute({ dryRun: true }, exec)
  assert.match(preview.text, /WOULD upload 1 file/)
  assert.equal(ssh.fs.has('/project/local-only.txt'), false)

  // BUG-005: workspace-write rejects destination outside workspace, allows resolved relative paths inside workspace.
  mode = 'workspace-write'
  await assert.rejects(
    () => host.tool('rw_move').execute({ path: '/project/a.txt', dest: '/outside/a.txt' }, exec),
    (err) => err && err.code === 'FS_SANDBOX_DENIED',
  )
  assert.equal(ssh.fs.has('/outside/a.txt'), false)

  const moved = await host.tool('rw_move').execute({ path: 'a.txt', dest: 'sub/b.txt' }, exec)
  assert.match(moved.text, /moved \/project\/a\.txt → \/project\/sub\/b\.txt/)
  assert.equal(ssh.fs.has('/project/sub/b.txt'), true)

  // workspace-write allows rw_push into the workspace.
  const pushed = await host.tool('rw_push').execute({ dryRun: false }, exec)
  assert.match(pushed.text, /Uploaded 1 file/)
  assert.equal(ssh.fs.has('/project/local-only.txt'), true)
})

test('BUG-003 & BUG-010: rw_download targets mapped checkout safely and rejects traversal names', { timeout: 10000 }, async (t) => {
  const ssh = await startFakeSsh({
    fs: {
      '/project/inside.txt': 'inside-data',
      '/project/..\\outside.txt': 'evil-data',
      '/project2/sibling.txt': 'sibling-data',
    },
  })
  t.after(() => ssh.close())
  const host = await createHost({
    machines: [machine(ssh.machine({ id: 'm1', workspace: '/project' }))],
    currentId: 'm1',
  })
  t.after(() => host.dispose())

  const parentDir = path.join(host.home, 'work')
  const localDir = path.join(parentDir, 'checkout')
  const exec = await mappedSession(host, { machineId: 'm1', localPath: localDir, remotePath: '/project' })

  // Normal file lands in the mapped checkout (BUG-010).
  const ok = await host.tool('rw_download').execute({ path: '/project/inside.txt' }, exec)
  assert.equal(ok.ok, true)
  assert.equal(readFileSync(path.join(localDir, 'inside.txt'), 'utf8'), 'inside-data')

  // Traversal filename on POSIX remote is rejected and never writes outside checkout (BUG-003).
  await assert.rejects(
    () => host.tool('rw_download').execute({ path: '/project/..\\outside.txt' }, exec),
    /invalid character/i,
  )
  assert.equal(existsSync(path.join(parentDir, 'outside.txt')), false)

  // Sibling prefix (/project2 vs /project) is not mis-sliced into `2/sibling.txt`.
  const sibling = await host.tool('rw_download').execute({ path: '/project2/sibling.txt' }, exec)
  assert.equal(sibling.ok, true)
  assert.equal(existsSync(path.join(localDir, '2', 'sibling.txt')), false)
  assert.equal(readFileSync(path.join(localDir, 'project2', 'sibling.txt'), 'utf8'), 'sibling-data')
})

test('BUG-002: RemoteFileTab disables Edit for truncated previews and allows Edit for complete files', async (t) => {
  let truncated = true
  const ui = mountClient({
    fetch: async (url) => {
      if (String(url).startsWith('/dsh-remote/read')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            content: 'preview-body',
            truncated,
            binary: false,
            image: false,
            mtime: 100,
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    },
  })
  t.after(() => ui.dispose())

  const NativeFile = ui.body('dsh-remote/file')
  const props = {
    sessionId: 'sess-1',
    useTabInfo: () => ({ tab: { navigation: { address: 'dsh-resource://dsh-remote/sess-1/project/big.log' } } }),
  }

  let tree = await ui.settleComponent(NativeFile, props)
  const editBtnTruncated = ui.button(tree, /^编辑$/)
  assert.equal(editBtnTruncated.disabled, true)
  // Even if onClick were invoked directly, startEdit refuses to enter edit mode.
  editBtnTruncated.el.props.onClick()
  tree = await ui.settleComponent(NativeFile, props)
  assert.equal(ui.elements(tree).some((el) => el.type === 'textarea'), false)

  // Non-truncated file remains editable.
  truncated = false
  ui.resetState()
  tree = await ui.settleComponent(NativeFile, props)
  const editBtnFull = ui.button(tree, /^编辑$/)
  assert.equal(editBtnFull.disabled, false)
  editBtnFull.el.props.onClick()
  tree = await ui.settleComponent(NativeFile, props)
  assert.equal(ui.elements(tree).some((el) => el.type === 'textarea'), true)
})

test('BUG-007: rw_forward uses the session-bound host instead of the global active host', { timeout: 15000 }, async (t) => {
  const hostA = await startFakeSsh({ fs: { '/proj-a/a.txt': 'a' } })
  t.after(() => hostA.close())
  const hostB = await startFakeSsh({ fs: { '/proj-b/b.txt': 'b' } })
  t.after(() => hostB.close())

  // Local echo server reached through SSH direct-tcpip.
  const echo = net.createServer((sock) => sock.pipe(sock))
  await new Promise((resolve) => echo.listen(0, '127.0.0.1', resolve))
  const targetPort = echo.address().port
  t.after(() => new Promise((resolve) => echo.close(resolve)))

  const host = await createHost({
    machines: [
      machine(hostA.machine({ id: 'machine-a', workspace: '/proj-a' })),
      machine(hostB.machine({ id: 'machine-b', workspace: '/proj-b' })),
    ],
    currentId: 'machine-b',
  })
  t.after(() => host.dispose())

  // Session is mapped to machine-a while the global active machine is machine-b.
  const localDirA = path.join(host.home, 'checkout-a')
  const execA = await mappedSession(host, { machineId: 'machine-a', localPath: localDirA, remotePath: '/proj-a', sessionId: 'sess-a' })
  const listenPort = await freePort()

  const bBefore = hostB.connections
  const res = await host.tool('rw_forward').execute({
    listenPort,
    targetHost: '127.0.0.1',
    targetPort,
    direction: 'local',
  }, execA)
  assert.match(res.text, /local forward active/)

  // Forward connected to hostA (not hostB) and recorded machine-a as owner.
  assert.equal(hostA.connections > 0, true)
  assert.equal(hostB.connections, bBefore)

  const list = (await host.call('/dsh-remote/forwards', { method: 'GET' })).json.forwards
  const created = list.find((f) => f.listenPort === listenPort)
  assert.ok(created, 'forward should be listed')
  assert.equal(created.machineId, 'machine-a')
  assert.equal(created.active, true)

  // Prove real bytes traverse the tunnel through hostA.
  const echoed = await new Promise((resolve, reject) => {
    const client = net.connect(listenPort, '127.0.0.1', () => client.write('ping-host-a'))
    client.once('data', (chunk) => { client.destroy(); resolve(chunk.toString('utf8')) })
    client.once('error', reject)
  })
  assert.equal(echoed, 'ping-host-a')

  // Removing from Session A removes machine-a's forward.
  const removed = await host.tool('rw_forward').execute({ listenPort, remove: true }, execA)
  assert.match(removed.text, /removed local forward/)
  const afterList = (await host.call('/dsh-remote/forwards', { method: 'GET' })).json.forwards
  assert.equal(afterList.some((f) => f.listenPort === listenPort && f.machineId === 'machine-a'), false)
})

test('Training bridge binds temp dir as writable while keeping /home/<user> read-only even if global sandbox is off', async (t) => {
  const ssh = await startFakeSsh({
    fs: {
      '/home/alice/SW/core.h': '#pragma once\nint sw_init();\n',
      '/tmp/dsh-train-abc/': null,
    },
  })
  t.after(() => ssh.close())

  const host = await createHost({
    machines: [machine(ssh.machine({ id: 'dev-1', username: 'alice', workspace: '/home/alice' }))],
    currentId: 'dev-1',
    config: { remoteSandbox: 'off' },
  })
  t.after(() => host.dispose())

  const bridge = host.ctx[Symbol.for('@wk4lt/dsh-remote/bridge')]
  assert.ok(bridge, 'dsh-remote should register training bridge')
  assert.equal(bridge.listMachines()[0].id, 'dev-1')

  const unbind = bridge.bindSession('train-sess-1', {
    machineId: 'dev-1',
    remotePath: '/tmp/dsh-train-abc',
    sandboxMode: 'workspace-write',
  })
  t.after(() => unbind())

  const trainExec = {
    agent: {
      id: 'train-sess-1',
      session: { id: 'train-sess-1', header: { cwd: host.home, createdAt: Date.now() } },
    },
  }

  // Reading /home/alice/SW/core.h is ALLOWED.
  const readRes = await host.tool('rw_read_file').execute({ path: '/home/alice/SW/core.h' }, trainExec)
  assert.match(readRes.text, /sw_init/)

  // Writing into /home/alice/SW is BLOCKED by workspace-write even though global remoteSandbox is 'off'.
  await assert.rejects(
    host.tool('rw_write_file').execute({ path: '/home/alice/SW/hack.h', content: 'oops' }, trainExec),
    /sandbox:.*workspace-write/,
  )

  // Writing into /tmp/dsh-train-abc/design.md is ALLOWED.
  const writeRes = await host.tool('rw_write_file').execute(
    { path: '/tmp/dsh-train-abc/design.md', content: '# Design' },
    trainExec,
  )
  assert.match(writeRes.text, /design\.md/)
})
