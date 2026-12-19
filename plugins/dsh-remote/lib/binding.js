// Session → remote-binding resolution.
//
// Mapped sessions are identified by their original directory and creation
// time. Legacy anchors and ordinary managed mirrors still use their marker.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { checkoutAt } from './directory-mappings.cjs'

/** Strip trailing separators so a mirror root and a path inside it compare cleanly. */
const norm = (p) => path.resolve(String(p || ''))

/** Whether `base` is `dir` itself or nested under it (separator-aware, so
 *  `/a/mirror-2` is NOT treated as living inside `/a/mirror`). */
const isUnder = (base, dir) => {
  const relative = path.relative(dir, base)
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

/** Resolve only a picked checkout or a managed mirror. Never trust a marker
 * in a user checkout or consult the mutable current SSH machine. */
export function resolveMirror(local, root, createdAt) {
  const empty = { mirrorDir: null, remotePath: '', machine: null }
  if (!local || !root) return empty
  const base = norm(local)
  const rootDir = norm(root)
  const broken = { ...empty, broken: true }
  try {
    let anchorDir, meta
    if (isUnder(base, rootDir)) {
      if (!path.relative(rootDir, base)) return empty
      const [hostDir, workspaceDir] = path.relative(rootDir, base).split(path.sep)
      if (!workspaceDir) return broken
      anchorDir = path.join(rootDir, hostDir, workspaceDir)
      meta = JSON.parse(readFileSync(path.join(anchorDir, '.dsh-remote-meta.json'), 'utf8'))
    } else {
      meta = checkoutAt(root, local, createdAt)
      if (!meta) return empty
    }
    if (!meta?.host || !meta.remotePath) return broken
    const mapping = meta.mapping
    if (mapping && (!path.isAbsolute(mapping.localPath || '') || mapping.remotePath !== meta.remotePath
      || mapping.machineId !== meta.machineId || !mapping.id || !mapping.revision)) return broken
    return {
      anchorDir, mirrorDir: mapping?.localPath || anchorDir, mapping,
      remotePath: String(meta.remotePath),
      machine: {
        host: String(meta.host), port: Number(meta.port) || 22, username: String(meta.username || ''),
        alias: String(meta.alias || ''), machineId: String(meta.machineId || ''), pinned: true,
      },
    }
  } catch {
    return broken
  }
}

/**
 * Stable pool key for a remote identity. Two sessions on the same machine
 * produce the same key and therefore share one SSH connection; sessions on
 * different machines never collide.
 * @param {{host: string, port?: number|string, username?: string}} m - the remote identity.
 * @returns {string} the canonical `user@host:port` key.
 */
export function poolKey(m) {
  return `${(m && m.username) || ''}@${(m && m.host) || ''}:${Number(m && m.port) || 22}`
}

/** Safe path segment for a session id (mirrors DSH's encodeSegment). */
export function encodeSegmentSafe(id) {
  const s = String(id || '').replace(/[^A-Za-z0-9._-]/g, '_')
  return s || 'session'
}

/** Read the cwd from a session log header (JSONL / .gz / zstd first frame). */
function readHeader(file) {
  try {
    let buf = readFileSync(file)
    if (/\.zstd$/.test(file)) buf = zlib.zstdDecompressSync(buf)
    else if (/\.gz$/.test(file)) buf = zlib.gunzipSync(buf)
    const nl = buf.indexOf(10)
    if (nl < 0) return ''
    const head = JSON.parse(buf.subarray(0, nl).toString('utf8'))
    return typeof head.cwd === 'string' ? head : null
  } catch {
    return ''
  }
}

/**
 * Resolve a session's workspace cwd from the live sessions service, then from
 * durable session logs under `$DSH_HOME/sessions`.
 */
export function lookupSessionHeader(sessionId, { sessions, dshHome } = {}) {
  if (!sessionId) return ''
  try {
    if (sessions && typeof sessions.get === 'function') {
      const s = sessions.get(sessionId)
      const cwd = s && s.header && s.header.cwd
      if (cwd) return s.header
    }
  } catch { /* sessions service unavailable */ }
  if (!dshHome) return ''
  try {
    const sessionsRoot = path.join(dshHome, 'sessions')
    if (!existsSync(sessionsRoot)) return ''
    const targetDir = encodeSegmentSafe(sessionId)
    for (const projDir of readdirSync(sessionsRoot)) {
      const projPath = path.join(sessionsRoot, projDir)
      if (!statSync(projPath, { throwIfNoEntry: false })?.isDirectory?.()) continue
      const sessDir = path.join(projPath, targetDir)
      if (!statSync(sessDir, { throwIfNoEntry: false })?.isDirectory?.()) continue
      const logFile = ['session.v4.jsonl.zstd', 'session.jsonl.zstd', 'session.jsonl', 'session.jsonl.gz']
        .map((n) => path.join(sessDir, n)).find((p) => existsSync(p))
      if (!logFile) continue
      const header = readHeader(logFile)
      if (header) return header
    }
  } catch { /* session log scan failed */ }
  return ''
}

export const readSessionHeaderCwd = file => readHeader(file)?.cwd || ''
export const lookupSessionCwd = (id, opts) => lookupSessionHeader(id, opts)?.cwd || ''

/** Pull sessionId / local from a JSON HTTP request (query string + body). */
export function requestSessionHint(req, body = {}) {
  let sessionId = ''
  let local = ''
  try {
    const q = new URL(req.url || '', 'http://localhost').searchParams
    sessionId = q.get('sessionId') ? decodeURIComponent(q.get('sessionId')) : ''
    local = q.get('local') ? decodeURIComponent(q.get('local')) : ''
  } catch { /* malformed url */ }
  if (!sessionId && body && body.sessionId) sessionId = String(body.sessionId)
  if (!local && body && body.local) local = String(body.local)
  return { sessionId: String(sessionId || '').trim(), local: String(local || '').trim() }
}
