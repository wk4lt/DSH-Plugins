import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const scopeOf = ({ url, token }) => hash(new URL(url).origin + '\n' + (token || ''))
export const cacheRoot = () =>
  process.env.DSH_STUDIO_CACHE ||
  join(
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Caches')
        : process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
    'DSH Studio',
  )

export function assert(ok, msg) {
  if (!ok) throw Error(msg)
}
const validRef = (r) =>
  /^[a-f0-9]{64}$/.test(r?.sha) && Number.isSafeInteger(r.size) && r.size >= 0 && r.size <= 64 * 1024 * 1024
export async function download(cfg, path, limit = 4 * 1024 * 1024) {
  const r = await fetch(cfg.url + '/api/v2/projects' + path, {
    headers: cfg.token ? { Authorization: 'Bearer ' + cfg.token } : {},
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  })
  if (!r.ok) throw Error('Studio HTTP ' + r.status + (r.status === 401 ? '，请检查读取密钥' : ''))
  const chunks = []
  let n = 0
  for await (const b of r.body) {
    n += b.length
    assert(n <= limit, '响应超出大小限制')
    chunks.push(b)
  }
  return Buffer.concat(chunks)
}
const pid = (id) => assert(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id), '无效项目')
export class Cache {
  constructor(dir = cacheRoot(), limit = Number(process.env.DSH_STUDIO_CACHE_MB || 1024) * 1024 * 1024) {
    assert(Number.isFinite(limit) && limit > 0, '缓存容量无效')
    this.limit = limit
    this.pending = new Map()
    this.log = []
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(dir, 'projects-v2.db'))
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA auto_vacuum=FULL;
    CREATE TABLE IF NOT EXISTS meta(scope TEXT,k TEXT,v TEXT,PRIMARY KEY(scope,k));
    CREATE TABLE IF NOT EXISTS blobs(scope TEXT,sha TEXT,bytes BLOB,at INTEGER,PRIMARY KEY(scope,sha));
    CREATE TABLE IF NOT EXISTS pins(scope TEXT,sid TEXT,sha TEXT,PRIMARY KEY(scope,sid,sha));
    CREATE INDEX IF NOT EXISTS pinned ON pins(scope,sha);`)
    this.prune()
  }
  get(scope, key) {
    return JSON.parse(
      this.db.prepare('SELECT v FROM meta WHERE scope=? AND k=?').get(scope, key)?.v || 'null',
    )
  }
  set(scope, key, v) {
    this.db.prepare('INSERT OR REPLACE INTO meta VALUES(?,?,?)').run(scope, key, JSON.stringify(v))
  }
  pin(scope, sid, sha) {
    this.db.prepare('INSERT OR IGNORE INTO pins VALUES(?,?,?)').run(scope, sid, sha)
  }
  bind(scope, sid, value, refs) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM pins WHERE scope=? AND sid=?').run(scope, sid)
      for (const sha of refs) {
        assert(this.has(scope, sha), '缓存发生变化，请重新选择')
        this.pin(scope, sid, sha)
      }
      this.set(scope, 'session' + sid, value)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    this.prune()
  }
  stats(scope, project) {
    return {
      ...this.db
        .prepare('SELECT count(*) AS count,coalesce(sum(length(bytes)),0) AS size FROM blobs WHERE scope=?')
        .get(scope),
      limit: this.limit,
      events: this.log.filter((x) => x.scope === scope && x.project === project).map(({ scope, ...x }) => x),
    }
  }
  prune(manual = false) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      let { n } = this.db.prepare('SELECT coalesce(sum(length(bytes)),0) n FROM blobs').get()
      const cut = Date.now() - 30 * 86400000
      const rows = this.db
        .prepare(
          'SELECT scope,sha,length(bytes) size,at FROM blobs b WHERE NOT EXISTS(SELECT 1 FROM pins p WHERE p.scope=b.scope AND p.sha=b.sha) ORDER BY at',
        )
        .all()
      for (const r of rows) {
        if (!manual && n <= this.limit && r.at > cut) break
        this.db.prepare('DELETE FROM blobs WHERE scope=? AND sha=?').run(r.scope, r.sha)
        n -= r.size
      }
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  once(key, fn) {
    if (!this.pending.has(key))
      this.pending.set(
        key,
        fn().finally(() => this.pending.delete(key)),
      )
    return this.pending.get(key)
  }
  async metadata(cfg, id = '') {
    const scope = scopeOf(cfg)
    if (id) pid(id)
    return this.once(scope + id, async () => {
      const key = 'latest' + id
      let buf
      try {
        buf = await download(cfg, id ? '/' + id + '/manifest' : '')
      } catch (e) {
        const value = this.get(scope, key)
        if (value && (e.name === 'TimeoutError' || e.cause?.code)) return { value, offline: true }
        throw e
      }
      const value = JSON.parse(buf)
      if (id) assert(value.id === id && validRef(value), '项目版本信息无效')
      else assert(Array.isArray(value.projects), '项目清单无效')
      this.set(scope, key, value)
      return { value, offline: false }
    })
  }
  has(scope, sha) {
    return !!this.db.prepare('SELECT 1 FROM blobs WHERE scope=? AND sha=?').get(scope, sha)
  }
  bytes(scope, ref) {
    assert(validRef(ref), '文件索引无效')
    const row = this.db.prepare('SELECT bytes FROM blobs WHERE scope=? AND sha=?').get(scope, ref.sha)
    if (!row) return null
    const b = Buffer.from(row.bytes)
    if (b.length !== ref.size || hash(b) !== ref.sha) {
      this.db.prepare('DELETE FROM blobs WHERE scope=? AND sha=?').run(scope, ref.sha)
      return null
    }
    this.db.prepare('UPDATE blobs SET at=? WHERE scope=? AND sha=?').run(Date.now(), scope, ref.sha)
    return b
  }
  async object(cfg, project, ref, name) {
    pid(project)
    const scope = scopeOf(cfg),
      b = this.bytes(scope, ref)
    const record = (hit) => {
      this.log.unshift({
        scope,
        project,
        name,
        hit,
        at: Date.now(),
        size: ref.size,
        sha: ref.sha.slice(0, 12),
      })
      this.log.length = Math.min(64, this.log.length)
    }
    if (b) {
      record(true)
      return b
    }
    return this.once(scope + project + ref.sha, async () => {
      const bytes = await download(cfg, '/' + project + '/objects/' + ref.sha, ref.size)
      assert(bytes.length === ref.size && hash(bytes) === ref.sha, '文件校验失败')
      this.db.prepare('INSERT OR REPLACE INTO blobs VALUES(?,?,?,?)').run(scope, ref.sha, bytes, Date.now())
      record(false)
      return bytes
    })
  }
}
