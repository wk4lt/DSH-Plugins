import { isDeepStrictEqual } from 'node:util'
import { existsSync, readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { checkBearer, sendJson } from './api.js'
import { parse } from 'yaml'
import { trainingApi } from './training.js'
import { probeAccess } from './probe.js'
import { data, validate, endpoint } from './assets.js'
import { history, read, atomic, check } from './releases.js'
import { folderFiles, unpack } from './packages.js'

const idPattern = /^[a-f0-9-]{36}$/
function details({ name, summary = '' }) {
  check(typeof name === 'string' && name.trim() && name.length <= 120, '请填写项目名称（最多 120 字）')
  check(typeof summary === 'string' && summary.length <= 1024, '简介最多 1024 字')
  return { name: name.trim(), summary: summary.trim() }
}
function prepare(assets, put) {
  let total = 0
  validate(assets)
  const keys = new Set(assets.filter((a) => a.type === 'MCP').map((a) => a.key))
  return assets.map((a) => {
    const { id, type, name, folder, auto, content } = a
    const meta = { id, type, name, folder }
    if (type !== 'Skill') {
      if (!put) return a
      if (type === 'MCP') Object.assign(meta, { key: a.key, url: endpoint(a.url) })
      if (type === 'Agent' && a.mcps?.length) meta.mcps = a.mcps
      if (type === 'Context') meta.auto = !!auto
      if (type === 'Agent') Object.assign(meta, { contexts: a.contexts, skills: a.skills })
      return {
        ...meta,
        body: put(
          Buffer.from(JSON.stringify(type === 'Workflow' ? { content, steps: a.steps } : { content })),
        ),
      }
    }
    const pkg = a.directory
      ? folderFiles(a)
      : a.zip
        ? unpack(a.zip)
        : { content, entry: 'SKILL.md', files: new Map([['SKILL.md', Buffer.from(content)]]) }
    check(
      pkg.content === content &&
        (!a.zip || JSON.stringify([...pkg.files.keys()]) === JSON.stringify(a.paths)),
      'Skill 预览内容与原始文件不符',
    )
    for (const b of pkg.files.values()) total += b.length
    check(total <= 128 * 1024 * 1024, '单项目技能文件总量上限为 128 MiB')
    // Distribute metadata for native discovery without fetching the skill body.
    const text = content.trim()
    const hasHeader = /^---[ \t]*\r?\n/.test(text)
    const header = hasHeader && /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text)
    const frontmatter = header?.index === 0 ? header[1] : ''
    check(!hasHeader || header?.index === 0, 'Skill 元数据未闭合')
    check(Buffer.byteLength(frontmatter) <= 32768, 'Skill 元数据超过 32 KiB 限制')
    let deps
    try {
      deps = parse(frontmatter, { maxAliasCount: 0, logLevel: 'error' })?.metadata?.mcp
    } catch {
      throw Error(a.name + ' · SKILL.md 的 YAML 元数据无效')
    }
    delete a.mcpKeys
    if (deps !== undefined) {
      check(
        Array.isArray(deps) && deps.every((k) => typeof k === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(k)),
        a.name + ' · metadata.mcp 应为逻辑名数组',
      )
      if (deps.length) {
        a.mcpKeys = meta.mcpKeys = [...new Set(deps)]
        if (put) for (const key of deps) check(keys.has(key), a.name + ' 缺少 MCP · ' + key)
      }
    }
    if (!put) return a
    const description = frontmatter.match(/^description:[ \t]*(.+)$/m)?.[1]?.slice(0, 240) || name
    const files = [...pkg.files].map(([path, b]) => ({ path, ...put(b) }))
    return { ...meta, description, frontmatter, entry: pkg.entry, files }
  })
}

// Copy the complete dependency graph with new identifiers. The target never references the source.
function copyFrom(source, id, target) {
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
      if (a.mcps)
        a.mcps = a.mcps.map((ref) => {
          const key = index.get(ref)?.key
          const found = target.find((x) => x.type === 'MCP' && x.key === key)
          check(found, '请先在目标项目配置 MCP · ' + key)
          return found.id
        })
    }
    if (a.type === 'Workflow') for (const s of a.steps) s.agent = visit(s.agent)
    return a.id
  }
  visit(id)
  return [...copies.values()]
}

export function projectStore(dataDir) {
  const root = join(dataDir, 'projects-v2')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  function project(id) {
    check(typeof id === 'string' && idPattern.test(id), '无效项目', 404)
    const dir = join(root, id)
    const draft = join(dir, 'draft.json')
    const current = () => {
      const db = read(draft)
      check(db, '项目不存在', 404)
      return db
    }
    const save = (db, previousAssets) => {
      // Track only actual asset edits. Older drafts have no per-asset timestamps.
      if (previousAssets) {
        const previous = new Map(previousAssets.map(a => [a.id, a]))
        const stamps = new Map(db.activity || [])
        const now = Date.now()
        db.activity = db.assets.flatMap(a => {
          const time = isDeepStrictEqual(previous.get(a.id), a) ? stamps.get(a.id) : now
          return time ? [[a.id, time]] : []
        })
      }
      check(Buffer.byteLength(JSON.stringify(db)) <= 63 * 1024 * 1024, '项目草稿超过 63 MiB，请减少附件')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      atomic(draft, JSON.stringify(db))
      return db
    }
    return { dir, draft, current, save, ...history(dir, id, prepare) }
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
  function create(input) {
    const info = details(input),
      id = randomUUID()
    return project(id).save({ id, ...info, revision: 1, assets: prepare(input.assets ?? []) }, [])
  }
  return { list, project, create }
}

export function studioApi({ dataDir, account, readToken }) {
  const probes = probeAccess(dataDir)
  const { list, project, create } = projectStore(dataDir)
  const training = trainingApi(dataDir, project, account)
  const route = async (req, res, path, body) => {
    const send = (v, status = 200) => sendJson(res, status, v)
    if (path.startsWith('/api/admin/')) {
      try {
        if (!(await account.verify(req, res, path, body))) return
      } catch (error) {
        return send(
          { error: error.status ? error.message : '管理请求失败，请检查服务状态' },
          error.status || 500,
        )
      }
    }
    if (path.startsWith('/api/admin/training/') || path === '/api/training/node') return training(req, res, path, body)
    const permissions = path === '/api/admin/mcp-probes'
    const match = path.match(
      /^\/api\/(admin|v2)\/projects(?:\/([0-9a-f-]{36})(?:\/([a-z]+)(?:\/([0-9a-f]{64}|[1-9][0-9]{0,14}))?)?)?$/,
    )
    if (!match && !permissions) return send({ error: '接口不存在' }, 404)
    const [, kind, id, op, key] = match || [],
      admin = permissions || kind === 'admin'
    if (!admin && !checkBearer(req, readToken)) return send({ error: '密钥无效' }, 401)
    try {
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)
        return send({ error: '来源不匹配' }, 403)
      if (req.method === 'GET') {
        if (permissions) return send({ addresses: probes.addresses() })
        if (!id) return send({ projects: list(admin) })
        const p = project(id),
          m = read(p.latest)
        if (!admin) {
          if (m && op === 'manifest' && !key) return send(m)
          if (m && op === 'objects' && key?.length === 64) {
            const file = join(p.dir, 'objects', key)
            check(existsSync(file), '对象不存在', 404)
            res.writeHead(200, {
              'Content-Type': 'application/octet-stream',
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
            })
            return res.end(readFileSync(file))
          }
        } else if (op === 'releases' && key && key.length < 16) {
          return send(p.snapshot(p.find(Number(key))))
        } else if (!key) {
          if (!op) return send({ ...p.current(), published: m?.revision || 0, publishedDraft: m?.draft || 0 })
          if (op === 'sample') return send({ version: 2, assets: data })
          if (op === 'releases') return send({ releases: p.list().map(({ archives, directories, ...r }) => r) })
        }
        return send({ error: '项目尚未发布或地址无效' }, 404)
      }
      check(admin && req.method === 'POST' && !key, '仅允许管理端写入', 405)
      check(req.headers['content-type']?.startsWith('application/json'), '需要 JSON', 415)
      const input = await body(req, permissions || op === 'probe' ? 16384 : 64 * 1024 * 1024)
      check(account.session(req), '登录已失效，请重新登录', 401)
      if (permissions) return send({ addresses: probes.addresses(input) })
      if (!id) return send(create(input), 201)
      const p = project(id),
        db = p.current()
      if (op === 'probe') return send(await probes.test(input?.url))
      if (op === 'validate') return send({ assets: prepare(input.assets) })
      check(input.revision === db.revision, '草稿已更新，请刷新后再试', 409)
      if (op === 'publish') {
        check(
          input.published === undefined || input.published === (read(p.latest)?.revision || 0),
          '当前版本已变化，请刷新后再试',
          409,
        )
        return send(p.publish(db, input))
      }
      if (['annotate', 'rollback', 'restore', 'delete'].includes(op)) {
        const result = p.change(op, db, input)
        return send(op === 'restore' ? p.save(result, db.assets) : result)
      }
      const previousAssets = db.assets
      if (op === 'copy') {
        check(input.from !== id, '请选其他项目')
        const source = project(input.from).current()
        check(input.sourceRevision === source.revision, '源项目已更新，请重新选择', 409)
        const copies = copyFrom(source.assets, input.asset, db.assets)
        db.assets = prepare([...db.assets, ...copies])
      } else if (op === 'assets') db.assets = prepare(input.assets)
      else if (!op) Object.assign(db, details(input))
      else return send({ error: '接口不存在' }, 404)
      db.revision++
      return send(p.save(db, previousAssets))
    } catch (e) {
      return send({ error: e.code?.startsWith('E') ? '存储失败' : e.message }, e.status || 400)
    }
  }
  route.close = training.close
  return route
}
