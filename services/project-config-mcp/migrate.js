import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { digest } from './lib/packages.js'
import { validate } from './lib/assets.js'
import { createProjectConfigServer } from './server.js'

// Explicit, additive import. Existing projects, original storage and publications are never modified.
export async function migrate(dataDir) {
  const projects = join(dataDir, 'projects.json'),
    draft = join(dataDir, 'studio', 'draft.json')
  const items = []
  if (existsSync(projects))
    for (const p of JSON.parse(readFileSync(projects)).projects) {
      const assets = []
      function add(name, content) {
        if (content?.trim())
          assets.push({ id: randomUUID(), name, type: 'Context', folder: '旧版资料', auto: false, content })
      }
      const profile = Object.fromEntries(Object.entries(p.profile || {}).filter(([, v]) => v?.length))
      for (const [name, value] of [
        ['项目规范', profile],
        ['常用命令', p.commands],
        ['阶段说明', p.stages],
      ]) {
        if (value && Object.keys(value).length)
          add(name, '## ' + name + '\n\n' + JSON.stringify(value, null, 2))
      }
      for (const doc of p.docs || []) add(doc.title, [doc.summary, doc.content].filter(Boolean).join('\n\n'))
      items.push({ name: p.name.trim(), summary: p.summary, assets: validate(assets) })
    }
  if (existsSync(draft)) {
    const assets = JSON.parse(readFileSync(draft)).assets.map((a) => {
      const { archive, ...rest } = a
      if (!archive) return a
      if (!/^[a-f0-9]{64}$/.test(archive)) throw Error('旧版存档索引无效')
      const bytes = readFileSync(join(dataDir, 'studio', 'archives', archive))
      if (digest(bytes) !== archive) throw Error('旧版存档损坏')
      return { ...rest, zip: bytes.toString('base64') }
    })
    items.push({
      name: '旧版资产 · 待分配',
      summary: '请按项目复制需要的资产并检查依赖。',
      assets: validate(assets),
    })
  }
  if (!items.length) return []
  const adminToken = randomUUID(),
    app = await createProjectConfigServer({ host: '127.0.0.1', port: 0, dataDir, adminToken })
  const report = []
  try {
    async function call(path, data) {
      const res = await fetch(app.url + '/api/admin/projects' + path, {
        method: data ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      const body = await res.json()
      if (!res.ok) throw Error(body.error)
      return body
    }
    const names = new Set((await call('')).projects.map((p) => p.name))
    for (const { name, summary, assets } of items) {
      if (names.has(name)) {
        report.push('跳过同名项目 ' + name)
        continue
      }
      await call('', { name, summary, assets })
      names.add(name)
      report.push('已导入草稿 ' + name + ' · ' + assets.length + ' 项')
    }
    return report
  } finally {
    await app.close()
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await migrate(
    resolve(process.argv[2] || process.env.DATA_DIR || fileURLToPath(new URL('./data', import.meta.url))),
  )
  console.log(result.join('\n') || '没有找到旧版数据')
}
