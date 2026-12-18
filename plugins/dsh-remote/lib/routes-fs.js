// Sidebar file routes: /ls /read /write /fs.
//
// The workspace picker supplies machineId to bind to the selected machine.
// Session-scoped callers (explorer / file tab) MUST
// pass sessionId (or local=mirror cwd); those requests resolve through the
// same mirror binding as rw_* tools and never fall back to the active machine.
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import {
  normalizeRemotePath, joinRemotePath, remoteDirname, mkdirRemoteDirs, relPathUnder, toDisplayPath, toSftpPath,
} from './paths.js'
import { listDirStructured, listRemoteDrives, removeRemoteTree, previewRemoteFile } from './remote-fs.js'
import { downloadFile, localDownloadPath, transferTree } from './sync.js'

export function createFsRoutes({
  sendJson,
  readBody,
  resolveRequestBinding,
  decodeBuf,
  encodeText,
  audit,
  config,
  mirrorDirFor,
  ignoreMatcher,
  runWorkspaceTransfer,
  trackTransfer,
}) {
  const bindOrReply = async (req, res, body = {}) => {
    try {
      return await resolveRequestBinding(req, body)
    } catch (err) {
      sendJson(res, (err && err.httpStatus) || 500, { ok: false, error: String((err && err.message) || err) })
      return null
    }
  }

  return [
    {
      kind: 'exact',
      path: '/dsh-remote/ls',
      handler: async (req, res) => {
        try {
          // A POST body counts. This route used to read the session hint from the
          // QUERY STRING only, so `POST /ls {sessionId}` silently listed the ACTIVE
          // machine instead of the caller's — the wrong-host hazard issue #25 is
          // about, reachable through the API even though the browser always uses
          // GET. `/read`, `/write` and `/fs` already honoured the body; now this one
          // does too, and `path` may come from either place.
          let body = {}
          if (req.method === 'POST') {
            try { body = JSON.parse((await readBody(req)) || '{}') } catch { body = {} }
          }
          const q = new URL(req.url, 'http://localhost').searchParams
          const b = await bindOrReply(req, res, { ...body, machineId: q.get('machineId') || body?.machineId })
          if (!b) return
          // Identity echo (external-switch defense): name the machine this
          // listing is answered for, straight from the pool's target — the
          // picker validates every listing against the machine it INTENDED and
          // re-switches on mismatch (the settings page can change the active
          // machine under a memoized picker).
          const tgt = (b.pool && b.pool.config) || {}
          const machine = {
            ...(b.machineId ? { id: b.machineId } : {}),
            host: String(tgt.host || b.host || ''),
            port: Number(tgt.port) || Number(b.port) || 22,
            username: String(tgt.username || b.username || ''),
          }
          await b.pool.detect()
          const raw = q.get('path') || (body?.path ? String(body.path) : (b.ws || ''))
          const canon = normalizeRemotePath(raw)
          const win = b.pool.platform === 'windows'
          if (canon === '/' || raw === '' || raw === '/') {
            if (win || b.pool.platform !== 'posix') {
              const drives = await listRemoteDrives(b.pool)
              if (drives.length) return sendJson(res, 200, { path: '', platform: 'windows', items: drives, bound: b.bound, machine })
            }
            if (win) return sendJson(res, 200, { path: '', platform: 'windows', items: [], bound: b.bound, machine })
          }
          const sftp = await b.pool.sftp()
          const out = await listDirStructured(sftp, canon)
          const items = out.items.map((it) => ({
            ...it,
            path: toDisplayPath(joinRemotePath(canon, it.name), b.pool.platform),
          }))
          return sendJson(res, 200, {
            path: toDisplayPath(out.path, b.pool.platform),
            platform: win ? 'windows' : 'posix',
            items,
            missing: !!out.missing,
            bound: b.bound,
            machine,
          })
        } catch (err) {
          return sendJson(res, 500, { error: String((err && err.message) || err) })
        }
      },
    },
    {
      kind: 'exact',
      path: '/dsh-remote/read',
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          const q = new URL(req.url, 'http://localhost').searchParams
          let p = q.get('path') ? decodeURIComponent(q.get('path')) : ''
          let encoding = ''
          let maxBytes = 256 * 1024
          let body = {}
          if (req.method === 'POST') {
            body = JSON.parse((await readBody(req)) || '{}')
            if (!p) p = String(body.path || '')
            if (body.encoding) encoding = String(body.encoding)
            if (body.maxBytes) maxBytes = Number(body.maxBytes)
          }
          if (q.get('maxBytes')) maxBytes = Number(q.get('maxBytes'))
          if (!p) return sendJson(res, 400, { ok: false, error: 'path is required' })
          const b = await bindOrReply(req, res, body)
          if (!b) return
          const target = normalizeRemotePath(p)
          let sftp
          try {
            sftp = await b.pool.sftp()
          } catch (err) {
            return sendJson(res, 500, { ok: false, error: 'sftp unavailable: ' + ((err && err.message) || err) })
          }
          try {
            const preview = await previewRemoteFile(sftp, target, {
              maxBytes,
              encoding: encoding || config.encoding,
              decodeBuf,
            })
            return sendJson(res, 200, preview)
          } catch (err) {
            return sendJson(res, 500, { ok: false, error: 'read failed: ' + ((err && err.message) || err) })
          }
        } catch (err) {
          return sendJson(res, 500, { ok: false, error: String((err && err.message) || err) })
        }
      },
    },
    {
      kind: 'exact',
      path: '/dsh-remote/write',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          const body = JSON.parse((await readBody(req)) || '{}')
          const p = normalizeRemotePath(String(body.path || ''))
          if (!p || p === '/') return sendJson(res, 400, { ok: false, error: 'path is required' })
          const b = await bindOrReply(req, res, body)
          if (!b) return
          const sftp = await b.pool.sftp()
          let st = null
          try { st = await sftp.stat(p) } catch { /* new file */ }
          if (body.expectedMtime != null && st && st.mtime !== Number(body.expectedMtime)) {
            return sendJson(res, 409, { ok: false, error: `远端文件已变化（mtime ${st.mtime} ≠ ${body.expectedMtime}），已放弃保存——请重新读取后再编辑` })
          }
          const buf = encodeText(String(body.content ?? ''), body.encoding || config.encoding)
          if (!st) await mkdirRemoteDirs(sftp, remoteDirname(p))
          await sftp.writeFile(p, buf)
          audit('write', `write ${p}`, 0, b)
          const st2 = await sftp.stat(p).catch(() => null)
          return sendJson(res, 200, { ok: true, bytes: buf.byteLength, mtime: st2 ? st2.mtime : Math.floor(Date.now() / 1000) })
        } catch (err) {
          return sendJson(res, 500, { ok: false, error: String((err && err.message) || err) })
        }
      },
    },
    {
      kind: 'exact',
      path: '/dsh-remote/fs',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        try {
          const body = JSON.parse((await readBody(req)) || '{}')
          const op = String(body.op || '')
          const b = await bindOrReply(req, res, body)
          if (!b) return
          if (op === 'mkdir') {
            const base = String(body.path || '')
            let target = normalizeRemotePath(base)
            if (body.name !== undefined) {
              const name = typeof body.name === 'string' ? body.name.trim() : ''
              if (!name || name === '.' || name === '..' || /[\\/\0]/.test(name)) {
                return sendJson(res, 400, { ok: false, error: '请输入单个目录名，不能包含路径分隔符' })
              }
              if (!/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(base)) {
                return sendJson(res, 400, { ok: false, error: '请先进入要创建子目录的远程目录' })
              }
              target = joinRemotePath(target, name)
              const sftp = await b.pool.sftp()
              try {
                await sftp.mkdir(target)
              } catch (err) {
                if (await sftp.lstat(target).catch(() => null)) {
                  return sendJson(res, 409, { ok: false, error: '同名文件或目录已存在' })
                }
                throw err
              }
            } else {
              if (target === '/') return sendJson(res, 400, { ok: false, error: 'path required' })
              await mkdirRemoteDirs(await b.pool.sftp(), target)
            }
            audit('mkdir', `mkdir ${target}`, 0, b)
            return sendJson(res, 200, { ok: true })
          }
          const sftp = await b.pool.sftp()
          if (op === 'rename') {
            const p = normalizeRemotePath(String(body.path || ''))
            const d = normalizeRemotePath(String(body.dest || ''))
            if (!p || !d) return sendJson(res, 400, { ok: false, error: 'path and dest required' })
            await sftp.rename(p, d)
            audit('move', `move ${p} → ${d}`, 0, b)
            return sendJson(res, 200, { ok: true })
          }
          if (op === 'remove') {
            const p = normalizeRemotePath(String(body.path || ''))
            if (!p || p === '/') return sendJson(res, 400, { ok: false, error: 'path required' })
            const st = await sftp.stat(p).catch(() => null)
            if (!st) return sendJson(res, 404, { ok: false, error: 'not found' })
            if (st.isDirectory && st.isDirectory()) {
              await removeRemoteTree(sftp, p)
            } else {
              await sftp.unlink(p)
            }
            audit('remove', `remove ${p}`, 0, b)
            return sendJson(res, 200, { ok: true })
          }
          if (op === 'write' || op === 'append') {
            const p = normalizeRemotePath(String(body.path || ''))
            if (!p || p === '/') return sendJson(res, 400, { ok: false, error: 'path required' })
            let content = ''
            if (op === 'append') {
              try { content = decodeBuf(await sftp.readFile(p), body.encoding || config.encoding) } catch { /* new */ }
            }
            const buf = encodeText(content + String(body.content ?? ''), body.encoding || config.encoding)
            if (op === 'write' && !(await sftp.stat(p).catch(() => null))) await mkdirRemoteDirs(sftp, remoteDirname(p))
            await sftp.writeFile(p, buf)
            audit(op, `${op} ${p}`, 0, b)
            return sendJson(res, 200, { ok: true, bytes: buf.byteLength })
          }
          if (op === 'download') {
            const p = normalizeRemotePath(String(body.path || ''))
            const ws = b.ws
            if (!p || p === '/') return sendJson(res, 400, { ok: false, error: 'path required' })
            if (!ws) return sendJson(res, 400, { ok: false, error: 'no remote workspace set' })
            if (p.startsWith('/') && p.includes('\\')) {
              return sendJson(res, 400, { ok: false, error: 'Invalid character in remote download path' })
            }
            const base = b.mirrorDir || mirrorDirFor(ws, b.host, b.username, b.port)
            const workspaceRel = relPathUnder(ws, p)
            const rel = workspaceRel ?? toSftpPath(p).replace(/^\//, '')
            return await trackTransfer(body.transferId, progress => runWorkspaceTransfer(base, b.mapping, b.fingerprint, async () => {
              const st = await sftp.stat(p).catch(error => {
                if (error.code === 2 || error.code === 'ENOENT') return null
                throw error
              })
              if (!st) return sendJson(res, 404, { ok: false, error: 'not found' })
              const directory = st.isDirectory()
              if (!directory && !st.isFile()) {
                return sendJson(res, 400, { ok: false, error: 'Expected a regular remote file or directory' })
              }
              if (!directory && config.maxFileBytes > 0 && st.size > config.maxFileBytes) {
                return sendJson(res, 400, { ok: false, error: `file is ${st.size} bytes (over ${config.maxFileBytes} cap)` })
              }
              const local = localDownloadPath(base, rel, directory)
              const workspaceRoot = workspaceRel === null ? p : ws
              const isIgnored = ignoreMatcher(workspaceRoot)
              const reserved = rel.split('/').some(name => /^\.dsh-remote-(meta|sync-state)\.json$/i.test(name))
              if (reserved || (directory && rel && isIgnored(rel, true))) {
                return sendJson(res, 400, { ok: false, error: `Download path is ignored: ${p}` })
              }
              if (directory) {
                const stats = await transferTree(sftp, p, local, {
                  maxFileBytes: config.maxFileBytes, workspaceRoot, progress, isIgnored,
                })
                const details = stats.errors.slice(0, 10).map(({ path, reason }) => `${path}: ${reason}`)
                if (stats.errors.length > 10) details.push(`${stats.errors.length - 10} more paths failed`)
                if (stats.skippedLarge) details.push(`${stats.skippedLarge} file(s) exceeded the size limit`)
                if (details.length) {
                  if (stats.skippedSpecial) details.push(stats.skippedSpecial + ' link(s) or special file(s) skipped')
                  const error = `Downloaded ${stats.files} file(s) to ${local}.\n${details.join('\n')}`
                  const status = stats.errors.some(e => e.code !== 'LOCAL_PATH') ? 500 : 409
                  return sendJson(res, status, { ok: false, error, local, files: stats.files })
                }
                audit('download', `download ${p}`, 0, b)
                return sendJson(res, 200, { ok: true, bytes: stats.bytes, local, files: stats.files, skippedSpecial: stats.skippedSpecial })
              }
              mkdirSync(path.dirname(local), { recursive: true })
              const start = Date.now()
              const step = bytes => progress({
                phase: 'transfer', total: 1, done: 0, current: rel, bytes, totalBytes: st.size,
                speed: Math.round(bytes * 1000 / Math.max(1, Date.now() - start)),
              })
              step(0)
              await downloadFile(sftp, p, local, st, step)
              audit('download', `download ${p}`, 0, b)
              return sendJson(res, 200, { ok: true, files: 1, bytes: st.size, local })
            }))
          }
          return sendJson(res, 400, { ok: false, error: 'unknown op' })
        } catch (err) {
          return sendJson(res, 500, { ok: false, error: String((err && err.message) || err) })
        }
      },
    },
  ]
}
