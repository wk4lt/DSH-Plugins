import { createReadStream, createWriteStream, readFileSync, constants } from 'node:fs'
import { readdir, lstat, rename, rm, mkdir, chmod, utimes } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createGzip, createGunzip } from 'node:zlib'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { pack, extract } from 'tar-stream'
import { localDownloadPath, transferTree } from './sync.js'
import { shq } from './paths.js'

const helper = readFileSync(new URL('./transfer-agent.py', import.meta.url), 'utf8')
const probe =
  "python3 -I -c 'import tarfile, gzip, os, sys; assert sys.version_info >= (3, 7) and os.O_NOFOLLOW; print(12345)'"
const validCount = (n) => Number.isSafeInteger(n) && n >= 0

async function scan(root, opts, state, report) {
  const entries = [],
    dirs = ['']
  for (const dir of dirs) {
    opts.signal.throwIfAborted()
    const parent = localDownloadPath(root, dir, true)
    for (const item of await readdir(parent, { withFileTypes: true })) {
      opts.signal.throwIfAborted()
      const name = dir ? dir + '/' + item.name : item.name
      const directory = item.isDirectory()
      if (opts.isIgnored(name, directory)) continue
      if (!directory && !item.isFile()) throw Error('不支持链接或特殊文件 ' + name)
      const path = localDownloadPath(root, name, directory)
      const stat = await lstat(path)
      if (directory && stat.isDirectory()) dirs.push(name)
      else if (item.isFile() && stat.isFile()) {
        if (opts.maxFileBytes && stat.size > opts.maxFileBytes) {
          state.skippedLarge++
          continue
        }
        state.total++
        state.totalBytes += stat.size
      } else throw Error('不支持链接或特殊文件 ' + name)
      entries.push({
        name,
        directory,
        size: directory ? 0 : stat.size,
        mode: stat.mode & 0o777,
        mtime: stat.mtime,
      })
      report(name)
    }
  }
  return entries
}

function counter(update) {
  return new Transform({
    transform(chunk, enc, next) {
      update(chunk.length)
      next(null, chunk)
    },
  })
}
async function upload(io, root, entries, signal, update) {
  const tar = pack()
  const write = async () => {
    for (const { name, directory, ...meta } of entries) {
      signal.throwIfAborted()
      const file = localDownloadPath(root, name, directory)
      const header = { name, ...meta, type: directory ? 'directory' : 'file' }
      if (directory) {
        await new Promise((ok, fail) => tar.entry(header, (err) => (err ? fail(err) : ok())))
        continue
      }
      const input = createReadStream(file, { flags: constants.O_RDONLY | (constants.O_NOFOLLOW || 0) })
      await pipeline(
        input,
        counter((n) => update(name, n)),
        tar.entry(header),
        { signal },
      )
      update(name, 0, true)
    }
    tar.finalize()
  }
  let receipt = ''
  const read = async () => {
    for await (const b of io.output) {
      receipt += b.toString()
      if (receipt.length > 4096) throw Error('远程回执过长')
    }
  }
  await Promise.all([pipeline(tar, createGzip({ level: 1 }), io.input, { signal }), write(), read(), io.closed])
  return JSON.parse(receipt)
}

// Only a short count header precedes the archive. No per-path SSH round trips.
async function* payload(stream, state, report) {
  let prefix = Buffer.alloc(0)
  for await (const chunk of stream) {
    if (prefix === null) {
      yield chunk
      continue
    }
    const end = chunk.indexOf(10)
    prefix = Buffer.concat([prefix, end === -1 ? chunk : chunk.subarray(0, end)])
    if (prefix.length > 4096) throw Error('目录统计信息异常')
    if (end === -1) continue
    const { total, totalBytes, skippedLarge, skippedSpecial = 0 } = JSON.parse(prefix.toString())
    if (![total, totalBytes, skippedLarge, skippedSpecial].every(validCount)) throw Error('目录统计信息无效')
    Object.assign(state, { total, totalBytes, skippedLarge, skippedSpecial, phase: 'transfer' })
    report('')
    prefix = null
    yield chunk.subarray(end + 1)
  }
  if (prefix !== null) throw Error('未收到远程扫描结果')
}

async function download(io, root, opts, state, report, update) {
  const { signal } = opts,
    tar = extract()
  await mkdir(root, { recursive: true })
  const read = async () => {
    for await (const entry of tar) {
      signal.throwIfAborted()
      const { type, name: raw, size, mtime, mode } = entry.header
      const directory = type === 'directory',
        name = directory ? raw.replace(/\/$/, '') : raw
      if (
        (!directory && type !== 'file') ||
        !name ||
        opts.isIgnored(name, directory) ||
        !validCount(size) ||
        (opts.maxFileBytes && size > opts.maxFileBytes) ||
        (directory && size > 0)
      )
        throw Error('拒绝解包 ' + name)
      const dest = localDownloadPath(root, name, directory)
      if (directory) {
        await mkdir(dest, { recursive: true })
        entry.resume()
        continue
      }
      await mkdir(dirname(dest), { recursive: true })
      const old = await lstat(dest).catch((e) => {
        if (e.code !== 'ENOENT') throw e
      })
      const tmp = join(dirname(dest), '.dsh-remote-download-' + randomUUID() + '.tmp')
      try {
        const out = createWriteStream(tmp, { flags: 'wx', mode: 0o600 })
        await pipeline(
          entry,
          counter((n) => update(name, n)),
          out,
          { signal },
        )
        if (out.bytesWritten !== size) throw Error('文件长度校验失败 ' + name)
        await chmod(tmp, old ? old.mode & 0o777 : mode & 0o755)
        if (mtime) await utimes(tmp, new Date(), mtime)
        signal.throwIfAborted()
        localDownloadPath(root, name, false)
        await rename(tmp, dest)
        update(name, 0, true)
      } finally {
        await rm(tmp, { force: true })
      }
    }
  }
  await Promise.all([
    read(),
    pipeline(payload(io.output, state, report), createGunzip(), tar, { signal }),
    io.closed,
  ])
  return state
}

export async function transferWorkspace(pool, remote, root, options) {
  const controller = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
  const opts = { maxFileBytes: 0, ...options, signal, progress: options.progress || (() => {}) }
  const { upload: push, isIgnored } = opts
  let io,
    timer,
    started = 0,
    last = 0
  const state = { phase: 'scan', total: 0, totalBytes: 0, done: 0, bytes: 0, skippedLarge: 0, skippedSpecial: 0, method: 'tar.gz' }
  function report(current) {
    state.current = current
    const now = Date.now()
    if (state.phase === 'transfer' && !started) started = now
    if (timer) timer.refresh()
    if (now - last < 100 && (state.phase === 'scan' || state.done !== state.total)) return
    last = now
    opts.progress({
      ...state,
      current,
      speed: started ? Math.round((state.bytes * 1000) / Math.max(1, now - started)) : 0,
    })
  }
  const update = (name, bytes, done = false) => {
    state.bytes += bytes
    if (done) state.done++
    report(name)
  }
  const stop = () => {
    try {
      io?.stop()
    } catch {
      /* channel already closed */
    }
  }
  signal.addEventListener('abort', stop, { once: true })
  let stage = '检测 SSH 传输能力'
  try {
    signal.throwIfAborted()
    let useTar = false
    if (!opts.dryRun && opts.fast !== false && pool.openTransfer && isIgnored?.sources && remote.startsWith('/')) {
      await pool.detect()
      signal.throwIfAborted()
      if (pool.platform === 'posix') {
        // Some accounts allow SFTP but reject exec requests. Never retry after opening the archive channel.
        const probeResult = await pool.exec(probe, { signal }).catch(() => null)
        useTar = probeResult?.code === 0 && probeResult.stdout.trim() === '12345'
      }
    }
    signal.throwIfAborted()
    if (!useTar) {
      stage = 'SFTP'
      const stats = await transferTree(await pool.sftp(), remote, root, {
        ...opts,
        progress: (p) => opts.progress({ ...p, method: 'SFTP' }),
      })
      return { ...stats, method: 'SFTP' }
    }
    stage = push ? '扫描本地目录' : '扫描远程目录'
    report(remote)
    const entries = push ? await scan(root, opts, state, report) : null
    signal.throwIfAborted()
    localDownloadPath(root, '', true)
    timer = setTimeout(() => controller.abort(Error('SSH 数据流长时间无响应')), opts.idleMs || 180000)
    io = await pool.openTransfer('python3 -I -c ' + shq(helper) + ' ' + shq(remote), signal)
    signal.throwIfAborted()
    const config = JSON.stringify({ upload: !!push, limit: opts.maxFileBytes, exclude: isIgnored.sources }) + '\n'
    if (push) {
      state.phase = 'transfer'
      report('')
      io.input.write(config)
    } else io.input.end(config)
    stage = push ? '上传并解包' : '下载并解包'
    const ack = push
      ? await upload(io, root, entries, signal, update)
      : await download(io, root, opts, state, report, update)
    signal.throwIfAborted()
    if (
      state.done !== state.total ||
      state.bytes !== state.totalBytes ||
      ack.total !== state.total ||
      ack.totalBytes !== state.totalBytes
    )
      throw Error('传输统计与源目录不符')
    return {
      files: state.done,
      bytes: state.bytes,
      skippedLarge: state.skippedLarge,
      skippedSpecial: state.skippedSpecial,
      errors: [],
      method: state.method,
    }
  } catch (error) {
    const cause = signal.aborted ? signal.reason : error
    if (!signal.aborted) controller.abort(error)
    const at = io && state.current ? ' · ' + state.current : ''
    throw new Error(stage + '失败' + at + ' · ' + (io?.diagnostic() || cause.message || String(cause)), { cause })
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}
