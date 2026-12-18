import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  existsSync,
  symlinkSync,
  rmSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SshPool } from '../lib/pool.js'
import { SystemOpenSshPool } from '../lib/openssh.js'
import { shq } from '../lib/paths.js'
import { transferWorkspace } from '../lib/archive-transfer.js'
import { TransferJobs } from '../lib/transfer-jobs.js'
import { binaryChannel } from '../lib/binary-channel.js'
import { compileIgnore, DEFAULT_IGNORE } from '../lib/ignore.js'
import { startFakeSsh } from './harness/fake-ssh.js'

const python =
  process.platform !== 'win32' && spawnSync('python3', ['-I', '-c', 'import tarfile,gzip']).status === 0
const helper = readFileSync(new URL('../lib/transfer-agent.py', import.meta.url), 'utf8')
const opts = {
  maxFileBytes: 8 * 1024 * 1024,
  idleMs: 10000,
  isIgnored: compileIgnore([...DEFAULT_IGNORE, 'private/', 'secret.*']),
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-archive-')),
    remote = join(root, "repo '中文"),
    local = join(root, 'checkout')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(local)
  mkdirSync(remote)
  return { root, remote, local }
}
function subprocess(remote) {
  return {
    platform: 'posix',
    detect: async () => {},
    exec: async () => ({ code: 0, stdout: '12345' }),
    openTransfer() {
      const child = spawn('python3', ['-I', '-c', helper, remote])
      return binaryChannel(child, child.stdin, child.stdout, child.stderr, () => child.kill())
    },
  }
}
for (const Backend of [SshPool, SystemOpenSshPool]) {
  test(
    Backend.name + ' streams real SSH bytes, overwrites both ways, preserves extra files and filters',
    {
      skip: !python || (Backend === SystemOpenSshPool && !!spawnSync('ssh', ['-V']).error),
      timeout: 30000,
    },
    async (t) => {
      const { root, remote, local } = fixture(t)
      let streams = 0
      const password = randomUUID()
      const ssh = await startFakeSsh({
        users: { test: { password } },
        onExec(cmd) {
          if (cmd.startsWith('python3 -I -c ') && cmd.endsWith("print(12345)'")) return { stdout: '12345\n' }
        },
        onBinaryExec(command, channel) {
          // Only launch the known helper and only for this test's private temporary tree.
          if (command !== 'python3 -I -c ' + shq(helper) + ' ' + shq(remote)) return false
          streams++
          const child = spawn('python3', ['-I', '-c', helper, remote])
          channel.pipe(child.stdin)
          child.stdin.on('error', () => {})
          child.stdout.pipe(channel, { end: false })
          child.stderr.pipe(channel.stderr, { end: false })
          child.on('close', (code) => {
            channel.exit(code ?? 1)
            channel.end()
          })
          channel.on('close', () => child.kill())
          return true
        },
      })
      t.after(() => ssh.close())
      writeFileSync(join(root, 'ssh_config'), '')
      const pool = new Backend(
        {
          host: '127.0.0.1',
          username: 'test',
          port: ssh.port,
          password,
          commandTimeoutMs: 6000,
          connectTimeoutMs: 5000,
          hostKeyMode: 'accept-new',
          maxOutputChars: 10000,
        },
        { knownHostsFile: join(root, 'known'), sshConfigFile: join(root, 'ssh_config') },
      )
      t.after(() => pool.close())
      const binary = randomBytes(3 * 1024 * 1024 + 3)
      const file = '子目录 ' + '长'.repeat(45)
      mkdirSync(join(local, file))
      mkdirSync(join(local, 'empty'))
      writeFileSync(join(local, file, '新 文件.bin'), binary)
      writeFileSync(join(local, 'a'), 'first')
      writeFileSync(join(local, 'zero'), '')
      writeFileSync(join(remote, 'a'), 'earlier')
      writeFileSync(join(remote, 'remote-only'), 'x')
      writeFileSync(join(local, 'secret.mine'), 'hidden')
      const push = await transferWorkspace(pool, remote, local, { ...opts, upload: true })
      assert.equal(push.method, 'tar.gz')
      assert.equal(push.files, 3)
      assert.deepEqual(readFileSync(join(remote, file, '新 文件.bin')), binary)
      assert.ok(existsSync(join(remote, 'empty')))
      assert.ok(!existsSync(join(remote, 'secret.mine')))
      assert.equal(readFileSync(join(remote, 'a'), 'utf8'), 'first')
      writeFileSync(join(remote, 'a'), 'second')
      writeFileSync(join(local, 'local-only'), 'keep')
      writeFileSync(join(local, file, '新 文件.bin'), 'replace me')
      mkdirSync(join(remote, 'private'))
      writeFileSync(join(remote, 'private', 'notes'), 'hidden')
      symlinkSync('a', join(remote, 'link-to-a'))
      const pull = await transferWorkspace(pool, remote, local, { ...opts, upload: false })
      assert.equal(pull.files, 4)
      assert.equal(pull.skippedSpecial, 1)
      assert.ok(!existsSync(join(local, 'link-to-a')))
      assert.deepEqual(readFileSync(join(local, file, '新 文件.bin')), binary)
      assert.equal(readFileSync(join(local, 'local-only'), 'utf8'), 'keep')
      assert.equal(readFileSync(join(local, 'a'), 'utf8'), 'second')
      assert.ok(!existsSync(join(local, 'private')))
      assert.equal(streams, 2)
      pool.close()
    },
  )
}
test(
  'receiver rejects symlink targets in either direction, never retries via SFTP',
  { skip: !python },
  async (t) => {
    const { root, local, remote } = fixture(t)
    const pool = subprocess(remote)
    const out = join(root, 'unrelated')
    writeFileSync(out, 'unchanged')
    for (const upload of [true, false]) {
      const src = upload ? local : remote,
        dest = upload ? remote : local
      writeFileSync(join(src, 'main'), 'wrong')
      symlinkSync(out, join(dest, 'main'))
      await assert.rejects(transferWorkspace(pool, remote, local, { ...opts, upload }))
      assert.equal(readFileSync(out, 'utf8'), 'unchanged')
      rmSync(join(src, 'main'))
      rmSync(join(dest, 'main'))
    }
  },
)
test('size limit, empty archives and ignored directories', { skip: !python }, async (t) => {
  const { local, remote } = fixture(t)
  writeFileSync(join(remote, 'blob'), '12345')
  const stats = await transferWorkspace(subprocess(remote), remote, local, { ...opts, maxFileBytes: 3 })
  assert.equal(stats.skippedLarge, 1)
  assert.deepEqual(readdirSync(local), [])
})
test('background task idempotency, reconnect, conflict, cancellation and disposal', async () => {
  const jobs = new TransferJobs()
  const params = { sessionId: 'A', id: 'a'.repeat(32), local: '/test', direction: 'push' }
  let ran = 0
  const operation = (report, signal) =>
    new Promise((resolve, reject) => {
      ran++
      report({ done: 3 })
      signal.addEventListener('abort', () => reject(signal.reason))
    })
  assert.equal(jobs.start(params, operation).status, 'running')
  jobs.start(params, operation)
  await Promise.resolve()
  assert.equal(ran, 1)
  assert.equal(jobs.get('B', params.id), null)
  assert.equal(jobs.get('A').progress.done, 3)
  assert.throws(() => jobs.start({ ...params, id: 'c'.repeat(32) }, operation))
  assert.equal(jobs.cancel('B', params.id), null)
  assert.equal(jobs.cancel('A', params.id).status, 'cancelling')
  await jobs.latest.get('A').done
  assert.equal(jobs.get('A').status, 'cancelled')
  await jobs.dispose()
  assert.equal(jobs.get('A'), null)
})

test(
  'interrupted pull keeps the previous file and cleans up the unfinished temporary file',
  { skip: !python },
  async (t) => {
    const { local, remote } = fixture(t)
    const controller = new AbortController()
    writeFileSync(join(remote, 'blob'), randomBytes(4 * 1024 * 1024))
    writeFileSync(join(local, 'blob'), 'original')
    // Delay the incoming stream so the cancellation lands during the file.
    const pool = subprocess(remote)
    const open = pool.openTransfer
    pool.openTransfer = () => {
      const io = open()
      const incoming = io.output
      io.output = (async function* () {
        for await (const data of incoming) {
          yield data
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
      })()
      return io
    }
    const task = transferWorkspace(pool, remote, local, {
      ...opts,
      signal: controller.signal,
      progress: (p) => {
        if (p.bytes > 0) controller.abort(Error('cancelled by test'))
      },
    })
    await assert.rejects(task, /cancelled by test/)
    assert.equal(readFileSync(join(local, 'blob'), 'utf8'), 'original')
    for (let i = 0; i < 20 && readdirSync(local).length > 1; i++)
      await new Promise((resolve) => setTimeout(resolve, 10))
    assert.deepEqual(readdirSync(local), ['blob'])
  },
)

test('a stalled stream times out without replacing the target or falling back', { skip: !python }, async (t) => {
  const { local, remote } = fixture(t)
  const pool = subprocess(remote)
  pool.openTransfer = () => {
    const c = spawn('python3', ['-I', '-c', 'import time; time.sleep(10)'])
    return binaryChannel(c, c.stdin, c.stdout, c.stderr, () => c.kill())
  }
  await assert.rejects(transferWorkspace(pool, remote, local, { ...opts, idleMs: 120 }), /长时间无响应/)
  assert.deepEqual(readdirSync(local), [])
})

test('probe denied before any write falls back to SFTP and reports the method', async (t) => {
  const { local, remote } = fixture(t)
  let opened = 0
  const pool = {
    ...subprocess(remote),
    exec: async () => {
      throw Error('exec restricted')
    },
    sftp: async () => {
      opened++
      return { readdir: async () => [] }
    },
  }
  const result = await transferWorkspace(pool, remote, local, opts)
  assert.equal(result.method, 'SFTP')
  assert.equal(opened, 1)
})

test('download skips runtime links, broken links, loops and FIFO without following or replacing them', { skip: !python, timeout: 12000 }, async t => {
  const { local, remote, root } = fixture(t)
  const bin = join(remote, 'runtime/bin')
  const dest = join(local, 'runtime/bin')
  mkdirSync(bin, { recursive: true })
  mkdirSync(dest, { recursive: true })
  writeFileSync(join(bin, 'python3'), 'regular')
  writeFileSync(join(dest, 'python'), 'keep')
  writeFileSync(join(root, 'outside'), 'private')
  symlinkSync('python3', join(bin, 'python'))
  symlinkSync(join(root, 'outside'), join(bin, 'external'))
  symlinkSync('absent', join(bin, 'broken'))
  symlinkSync(remote, join(bin, 'loop'))
  const fifo = spawnSync('mkfifo', [join(bin, 'pipe')]).status === 0
  const stats = await transferWorkspace(subprocess(remote), remote, local, opts)
  assert.equal(stats.skippedSpecial, fifo ? 5 : 4)
  assert.equal(stats.files, 1)
  assert.equal(stats.bytes, 7)
  assert.equal(stats.skippedLarge, 0)
  assert.deepEqual(stats.errors, [])
  assert.deepEqual(readdirSync(dest).sort(), ['python', 'python3'])
  assert.equal(readFileSync(join(dest, 'python'), 'utf8'), 'keep')
  assert.equal(readFileSync(join(dest, 'python3'), 'utf8'), 'regular')
  assert.equal(readFileSync(join(root, 'outside'), 'utf8'), 'private')
})

test('a download containing only a symlink succeeds with an empty archive', { skip: !python }, async t => {
  const { local, remote } = fixture(t)
  symlinkSync('missing', join(remote, 'python'))
  const stats = await transferWorkspace(subprocess(remote), remote, local, opts)
  assert.equal(stats.skippedSpecial, 1)
  assert.equal(stats.files, 0)
  assert.deepEqual(readdirSync(local), [])
})
