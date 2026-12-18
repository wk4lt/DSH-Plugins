// Explicit transfers always replace matching files. Never prune the destination.
import { chmodSync, lstatSync, mkdirSync, utimesSync, renameSync, rmSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { joinRemotePath, relPathUnder } from './paths.js'

function alignMtime(local, remoteStat) {
  try { utimesSync(local, new Date(remoteStat.mtime * 1000), new Date(remoteStat.mtime * 1000)) } catch { /* best effort */ }
}

const usableLocalName = name => !!name && name !== '.' && name !== '..'
  && !/[\/\\\x00]/.test(name)
  && (process.platform !== 'win32' || !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) && !/[<>:"|?*]|[ .]$/.test(name))

function localEntryMatches(local, directory) {
  try {
    const stat = lstatSync(local)
    return directory ? stat.isDirectory() : stat.isFile()
  } catch (error) {
    return error.code === 'ENOENT'
  }
}

/** Resolve a mirror-relative download path and check every existing component. */
export function localDownloadPath(base, relative, directory) {
  const names = relative ? relative.split('/') : []
  let local = base
  if (!localEntryMatches(base, true) || (!directory && !names.length)) {
    throw new Error(`Expected a local directory at ${base}`)
  }
  for (const [i, name] of names.entries()) {
    if (!usableLocalName(name)) throw new Error(`Invalid local download name: ${name}`)
    local = path.join(local, name)
    const isDirectory = i < names.length - 1 || directory
    if (!localEntryMatches(local, isDirectory)) {
      throw new Error(`Expected a local ${isDirectory ? 'directory' : 'file'} at ${local}`)
    }
  }
  return local
}

export async function downloadFile(sftp, remote, local, remoteStat, step) {
  const previous = lstatSync(local, { throwIfNoEntry: false })
  if (previous && !previous.isFile()) throw new Error(`Expected a local file at ${local}`)
  const temporary = path.join(path.dirname(local), '.dsh-remote-download-' + randomUUID() + '.tmp')
  try {
    await sftp.fastGet(remote, temporary, step)
    if (previous) chmodSync(temporary, previous.mode & 0o777)
    alignMtime(temporary, remoteStat)
    renameSync(temporary, local)
  } finally {
    try { rmSync(temporary, { force: true }) } catch { /* best effort */ }
  }
}

async function remoteEntry(sftp, name) {
  try { return await sftp.lstat(name) } catch (e) {
    if (e.code === 2 || e.code === 'ENOENT') return null
    throw e
  }
}

// Scan once for totals, including empty directories. No destination content reads.
export async function transferTree(sftp, remoteDir, localDir, {
  upload = false, dryRun = false, maxFileBytes = 0, isIgnored = () => false,
  workspaceRoot = remoteDir, progress = () => {}, signal,
} = {}) {
  const stats = { files: 0, bytes: 0, skippedLarge: 0, skippedSpecial: 0, errors: [] }
  const files = []
  const dirs = [{ local: localDir, remote: remoteDir }]
  let totalBytes = 0
  const error = (path, e) => stats.errors.push({ path, reason: e.message || String(e), code: e.code })
  localDownloadPath(localDir, '', true)
  for (const { local, remote } of dirs) {
    signal?.throwIfAborted()
    progress({ phase: 'scan', total: files.length, current: remote })
    try {
      if (!dryRun && upload && remote !== remoteDir) {
        const entry = await remoteEntry(sftp, remote)
        if (!entry) await sftp.mkdir(remote)
        else if (!entry.isDirectory()) throw new Error('expected a remote directory')
      }
      const entries = upload ? await readdir(local, { withFileTypes: true }) : await sftp.readdir(remote)
      if (!upload && !dryRun) mkdirSync(local, { recursive: true })
      for (const item of entries || []) {
        const name = upload ? item.name : item.filename
        if (name === '.' || name === '..') continue
        const rp = joinRemotePath(remote, name)
        try {
          const attr = upload ? item : item.attrs
          const directory = attr.isDirectory()
          const rel = relPathUnder(workspaceRoot, rp)
          if (rel === null || !usableLocalName(name)) throw new Error('invalid transfer path')
          if (isIgnored(rel, directory)) continue
          // Skip identified source links and special files only. Missing type
          // metadata and unsafe destination paths must still report an error.
          if (!upload && (attr.isSymbolicLink?.() || attr.isFIFO?.() || attr.isSocket?.()
            || attr.isCharacterDevice?.() || attr.isBlockDevice?.())) {
            stats.skippedSpecial++
            continue
          }
          const lp = path.join(local, name)
          if (!localEntryMatches(lp, directory)) {
            throw Object.assign(new Error(directory ? 'expected a safe local directory path' : 'expected a safe local file path'), { code: 'LOCAL_PATH' })
          }
          if (directory) {
            dirs.push({ local: lp, remote: rp })
            continue
          }
          if (!attr.isFile()) throw new Error('expected a regular file')
          const st = upload ? lstatSync(lp) : attr
          if (maxFileBytes > 0 && st.size > maxFileBytes) { stats.skippedLarge++; continue }
          files.push({ lp, rp, st, rel })
          totalBytes += st.size
        } catch (e) { error(rp, e) }
      }
    } catch (e) { error(remote, e) }
  }

  let next = 0, done = 0, bytes = 0
  const started = Date.now()
  const report = current => progress({
    phase: 'transfer', total: files.length, done, bytes, totalBytes, current,
    failed: stats.errors.length, speed: Math.round(bytes * 1000 / Math.max(1, Date.now() - started)),
  })
  async function worker() {
    while (next < files.length && !signal?.aborted) {
      const { lp, rp, st, rel } = files[next++]
      let offset = 0
      const step = transferred => {
        bytes += transferred - offset
        offset = transferred
        report(rel)
      }
      report(rel)
      try {
        if (!dryRun) {
          if (upload) {
            const target = await remoteEntry(sftp, rp)
            if (target && !target.isFile()) throw new Error('expected a remote file')
            await sftp.fastPut(lp, rp, step)
          } else {
            await downloadFile(sftp, rp, lp, st, step)
          }
        }
        stats.files++
        stats.bytes += st.size
        bytes += st.size - offset
      } catch (e) { error(rp, e) }
      done++
      report(rel)
    }
  }
  await Promise.all(Array.from({ length: Math.min(files.length, 4) }, worker))
  signal?.throwIfAborted()
  return stats
}
