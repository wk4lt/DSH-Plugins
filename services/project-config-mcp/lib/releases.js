import { existsSync, readFileSync, readdirSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { digest, pack } from './packages.js'

export const read = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback)
export function atomic(file, bytes) {
  const tmp = file + '.' + randomUUID()
  try {
    writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 })
    renameSync(tmp, file)
  } finally {
    rmSync(tmp, { force: true })
  }
}
export function check(ok, msg, status = 400) {
  if (!ok) throw Object.assign(Error(msg), { status })
}

function annotation({ label = '', notes = '' }) {
  check(typeof label === 'string' && label.length <= 120 && !/[\r\n]/.test(label), '版本名称最多 120 字')
  check(typeof notes === 'string' && notes.length <= 4000, '发布说明最多 4000 字')
  return { label: label.trim(), notes: notes.trim() }
}

// Public objects can be requested lazily by a pinned session. Original ZIP
// archives are private to the console and have a known set of references.
function storage(dir) {
  function file(sha) {
    check(/^[0-9a-f]{64}$/.test(sha), '无效的对象摘要')
    return join(dir, sha)
  }
  function get({ sha, size }) {
    const b = readFileSync(file(sha))
    check(b.length === size && digest(b) === sha, '版本文件校验失败')
    return b
  }
  function put(b) {
    const ref = { sha: digest(b), size: b.length }
    const path = file(ref.sha)
    if (existsSync(path)) get(ref)
    else {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      atomic(path, b)
    }
    return ref
  }
  return { file, get, put }
}

export function history(dir, id, prepare) {
  const latest = join(dir, 'latest.json')
  const file = (n) => join(dir, 'v' + n + '.json')
  const objects = storage(join(dir, 'objects'))
  const originals = storage(join(dir, 'archives'))
  const current = () => read(latest)?.revision || 0
  function list() {
    const max = current()
    return readdirSync(dir)
      .filter((n) => /^v[1-9]\d*\.json$/.test(n))
      .map((n) => read(join(dir, n)))
      .filter((r) => r.revision <= max)
      .sort((a, b) => b.revision - a.revision)
  }
  function find(n) {
    check(Number.isSafeInteger(n) && n > 0 && n <= current(), '版本不存在', 404)
    const r = read(file(n))
    check(r?.id === id && r.revision === n, '版本不存在', 404)
    return r
  }
  function catalog(r) {
    const c = JSON.parse(objects.get(r))
    check(c.version === 2 && c.project === id && c.revision === r.revision, '版本目录不匹配')
    return c.assets
  }
  function publish(db, input, source, detached = false) {
    const previous = read(latest)
    if (!source && previous?.draft === db.revision) return previous
    const info = annotation(input)
    const revision = (previous?.revision || 0) + 1
    const archives = []
    const directories = source
      ? source.directories || []
      : db.assets.filter((a) => a.directory).map((a) => a.id)
    let assets
    if (source) {
      check(source.revision !== previous.revision, '当前版本无需回滚', 409)
      assets = catalog(source)
      for (const a of assets) for (const ref of a.files || [a.body]) objects.get(ref)
      for (const ref of source.archives || []) {
        originals.get(ref)
        archives.push(ref)
      }
    } else {
      assets = prepare(db.assets, objects.put)
      for (const a of db.assets)
        if (a.zip) archives.push({ id: a.id, ...originals.put(Buffer.from(a.zip, 'base64')) })
    }
    const bytes = Buffer.from(JSON.stringify({ version: 2, project: id, revision, assets }))
    check(bytes.length <= 16 * 1024 * 1024, '资产目录过大')
    const { name, summary } = source || db
    const manifest = {
      id,
      name,
      summary,
      revision,
      draft: source || detached ? null : db.revision,
      time: Date.now(),
      ...objects.put(bytes),
    }
    // latest.json is the public commit point. Never distribute admin notes or ZIP keys.
    atomic(
      file(revision),
      JSON.stringify({ ...manifest, ...info, archives, directories, edit: 0, from: source?.revision }),
    )
    atomic(latest, JSON.stringify(manifest))
    return manifest
  }
  function snapshot(r, restore = false) {
    const assets = catalog(r).map(
      ({ id, type, name, folder, body, entry, files, frontmatter, description, ...rest }) => {
        const base = { id, type, name, folder, ...rest }
        if (type !== 'Skill') return { ...base, ...JSON.parse(objects.get(body)) }
        const raw = objects.get(files.find((f) => f.path === entry))
        const text = new TextDecoder('utf-8', { fatal: true }).decode(raw)
        const content = text.trim()
        if (!restore) return { ...base, content, entry, files }
        if (r.directories?.includes(id)) {
          return {
            ...base,
            content,
            paths: files.map((f) => f.path),
            directory: files.map((f) => objects.get(f).toString('base64')),
          }
        }
        const original = r.archives?.find((f) => f.id === id)
        if (!original && files.length === 1 && entry === 'SKILL.md' && Buffer.from(text).equals(raw))
          return { ...base, content: text }
        const zip = original
          ? originals.get(original).toString('base64')
          : pack(new Map(files.map((f) => [f.path, objects.get(f)])))
        return { ...base, content, zip, paths: files.map((f) => f.path) }
      },
    )
    return { name: r.name, summary: r.summary, assets }
  }
  function change(op, db, input) {
    check(input.published === current(), '当前版本已变化，请刷新后再试', 409)
    const r = find(input.target)
    check(input.edit === (r.edit || 0), '版本信息已更新，请刷新后再试', 409)
    if (op === 'annotate') {
      const next = { ...r, ...annotation(input), edit: input.edit + 1 }
      atomic(file(r.revision), JSON.stringify(next))
      return { edit: next.edit }
    }
    if (op === 'rollback') return publish(db, input, r)
    if (op === 'restore') {
      const fields = snapshot(r, true)
      return { ...db, ...fields, assets: prepare(fields.assets), revision: db.revision + 1 }
    }
    check(op === 'delete' && r.revision !== input.published, '不能删除当前版本', 409)
    const unused = new Set((r.archives || []).map((f) => f.sha))
    for (const other of list())
      if (other.revision !== r.revision) for (const ref of other.archives || []) unused.delete(ref.sha)
    const garbage = [...unused].map(originals.file)
    rmSync(file(r.revision))
    for (const path of garbage) rmSync(path, { force: true })
    return { deleted: r.revision }
  }
  return {
    latest,
    list,
    find,
    publish,
    snapshot,
    change,
    hasAgent: (r, agent) => catalog(r).some((a) => a.type === 'Agent' && a.id === agent),
  }
}
