import { existsSync, readFileSync, readdirSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { checkBearer, sendJson } from './api.js'
import { data, validate } from './assets.js'
import { digest, unpack } from './packages.js'

const idPattern = /^[a-f0-9-]{36}$/
const read = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback)
function atomic(file, bytes) {
  const tmp = file + '.' + randomUUID()
  try {
    writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 })
    renameSync(tmp, file)
  } finally {
    rmSync(tmp, { force: true })
  }
}
function check(ok, msg, status = 400) {
  if (!ok) throw Object.assign(Error(msg), { status })
}
function details({ name, summary = '' }) {
  check(typeof name === 'string' && name.trim() && name.length <= 120, '请填写项目名称（最多 120 字）')
  check(typeof summary === 'string' && summary.length <= 1024, '简介最多 1024 字')
  return { name: name.trim(), summary: summary.trim() }
}
function prepare(assets, put) {
  let total = 0
  return validate(assets).map((a) => {
    const { id, type, name, folder, auto, content } = a
    const meta = { id, type, name, folder }
    if (type !== 'Skill') {
      if (!put) return a
      if (type === 'Context') meta.auto = !!auto
      if (type === 'Agent') Object.assign(meta, { contexts: a.contexts, skills: a.skills })
      return {
        ...meta,
        body: put(
          Buffer.from(JSON.stringify(type === 'Workflow' ? { content, steps: a.steps } : { content })),
        ),
      }
    }
    const pkg = a.zip
      ? unpack(a.zip)
      : { content, entry: 'SKILL.md', files: new Map([['SKILL.md', Buffer.from(content)]]) }
    check(
      pkg.content === content &&
        (!a.zip || JSON.stringify([...pkg.files.keys()]) === JSON.stringify(a.paths)),
      'Skill 预览内容与原包不符',
    )
    for (const b of pkg.files.values()) total += b.length
    check(total <= 128 * 1024 * 1024, '单项目技能解压后总量上限为 128 MiB')
    if (!put) return a
    const description = content.match(/^description:[ \t]*(.+)$/m)?.[1]?.slice(0, 240) || name
    const files = [...pkg.files].map(([path, b]) => ({ path, ...put(b) }))
    return { ...meta, description, entry: pkg.entry, files }
  })
}

// Copy the complete dependency graph with new identifiers. The target never references the source.
function copyFrom(source, id) {
  const index = new Map(source.map((a) => [a.id, a])),
    copies = new Map()
  function visit(old) {
    if (copies.has(old)) return copies.get(old).id
    const a = structuredClone(index.get(old))
    check(a, '源资产不存在')
    a.id = randomUUID()
    copies.set(old, a)
    if (a.type === 'Context') a.auto = false
    if (a.type === 'Agent') {
      a.contexts = a.contexts.map(visit)
      a.skills = a.skills.map(visit)
    }
    if (a.type === 'Workflow') for (const s of a.steps) s.agent = visit(s.agent)
    return a.id
  }
  visit(id)
  return [...copies.values()]
}

export function studioApi({ dataDir, adminToken, readToken }) {
  const root = join(dataDir, 'projects-v2')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  function project(id) {
    check(typeof id === 'string' && idPattern.test(id), '无效项目', 404)
    const dir = join(root, id)
    const draft = join(dir, 'draft.json'),
      latest = join(dir, 'latest.json')
    const current = () => {
      const db = read(draft)
      check(db, '项目不存在', 404)
      return db
    }
    const save = (db) => {
      check(Buffer.byteLength(JSON.stringify(db)) <= 63 * 1024 * 1024, '项目草稿超过 63 MiB，请减少附件')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      atomic(draft, JSON.stringify(db))
      return db
    }
    function publish(db) {
      const previous = read(latest)
      if (previous?.draft === db.revision) return previous
      const revision = (previous?.revision || 0) + 1
      const objects = join(dir, 'objects')
      mkdirSync(objects, { recursive: true, mode: 0o700 })
      const put = (b) => {
        const sha = digest(b),
          path = join(objects, sha)
        if (!existsSync(path)) atomic(path, b)
        return { sha, size: b.length }
      }
      const assets = prepare(db.assets, put)
      const catalog = Buffer.from(JSON.stringify({ version: 2, project: id, revision, assets }))
      check(catalog.length <= 16 * 1024 * 1024, '资产目录过大')
      const manifest = {
        id,
        name: db.name,
        summary: db.summary,
        revision,
        draft: db.revision,
        time: Date.now(),
        ...put(catalog),
      }
      atomic(join(dir, 'v' + revision + '.json'), JSON.stringify(manifest))
      atomic(latest, JSON.stringify(manifest))
      return manifest
    }
    return { dir, latest, draft, current, save, publish }
  }
  function list(admin) {
    return readdirSync(root)
      .filter((id) => idPattern.test(id))
      .flatMap((id) => {
        const p = project(id),
          m = read(p.latest)
        const item = admin ? read(p.draft) : m
        return item ? [{ id, name: item.name, summary: item.summary, published: m?.revision || 0 }] : []
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  }
  return async (req, res, path, body) => {
    const send = (v, status = 200) => sendJson(res, status, v)
    const match = path.match(
      /^\/api\/(admin|v2)\/projects(?:\/([0-9a-f-]{36})(?:\/([a-z]+)(?:\/([0-9a-f]{64}))?)?)?$/,
    )
    if (!match) return send({ error: '接口不存在' }, 404)
    const [, kind, id, op, sha] = match,
      admin = kind === 'admin'
    if (!checkBearer(req, admin ? adminToken : readToken)) return send({ error: '密钥无效' }, 401)
    try {
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)
        return send({ error: '来源不匹配' }, 403)
      if (req.method === 'GET') {
        if (!id) return send({ projects: list(admin) })
        const p = project(id),
          m = read(p.latest)
        if (!admin) {
          if (m && op === 'manifest' && !sha) return send(m)
          if (m && op === 'objects' && sha) {
            const file = join(p.dir, 'objects', sha)
            check(existsSync(file), '对象不存在', 404)
            res.writeHead(200, {
              'Content-Type': 'application/octet-stream',
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
            })
            return res.end(readFileSync(file))
          }
        } else if (!sha) {
          if (!op) return send({ ...p.current(), published: m?.revision || 0, publishedDraft: m?.draft || 0 })
          if (op === 'sample') return send({ version: 2, assets: data })
          if (op === 'releases')
            return send({
              releases: m
                ? readdirSync(p.dir)
                    .filter((n) => /^v[0-9]+\.json$/.test(n))
                    .map((n) => read(join(p.dir, n)))
                    .filter((x) => x.revision <= m.revision)
                    .sort((a, b) => b.revision - a.revision)
                : [],
            })
        }
        return send({ error: '项目尚未发布或地址无效' }, 404)
      }
      check(admin && req.method === 'POST' && !sha, '仅允许管理端写入', 405)
      check(req.headers['content-type']?.startsWith('application/json'), '需要 JSON', 415)
      const input = await body(req, 64 * 1024 * 1024)
      if (!id) {
        const info = details(input),
          key = randomUUID()
        return send(
          project(key).save({ id: key, ...info, revision: 1, assets: prepare(input.assets ?? []) }),
          201,
        )
      }
      const p = project(id),
        db = p.current()
      if (op === 'validate') return send({ assets: prepare(input.assets) })
      check(input.revision === db.revision, '草稿已更新，请刷新后再试', 409)
      if (op === 'publish') return send(p.publish(db))
      if (op === 'copy') {
        check(input.from !== id, '请选其他项目')
        const source = project(input.from).current()
        check(input.sourceRevision === source.revision, '源项目已更新，请重新选择', 409)
        const copies = copyFrom(source.assets, input.asset)
        db.assets = prepare([...db.assets, ...copies])
      } else if (op === 'assets') db.assets = prepare(input.assets)
      else if (!op) Object.assign(db, details(input))
      else return send({ error: '接口不存在' }, 404)
      db.revision++
      return send(p.save(db))
    } catch (e) {
      return send({ error: e.code?.startsWith('E') ? '存储失败' : e.message }, e.status || 400)
    }
  }
}
