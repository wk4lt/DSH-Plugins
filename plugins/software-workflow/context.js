import { resolveMcp } from './mcp.js'
import { decodeFlow, instructions } from './workflow.js'
import { previewDescription, skillInfo } from './native-skills.js'
import { assert } from './cache.js'

function plan(snapshot, ids, excluded = []) {
  const db = new Map(snapshot.assets.map((a) => [a.id, a]))
  assert(
    Array.isArray(ids) &&
      ids.length <= db.size &&
      ids.length === new Set(ids).size &&
      ids.every((i) => db.has(i)),
    '选择的资产不存在或重复',
  )
  const by = (t) => ids.map((i) => db.get(i)).filter((a) => a.type === t)
  assert(by('Agent').length <= 1, '最多选择一位专家')
  assert(by('Workflow').length <= 1, '最多选择一个流程')
  const agent = by('Agent')[0]
  const merge = (key, t, base = []) =>
    [...new Set([...base, ...(agent?.[key] || []), ...by(t).map((a) => a.id)])].map((i) => {
      const a = db.get(i)
      assert(a?.type === t, '无效的依赖')
      return a
    })
  const auto = snapshot.assets.filter((a) => a.type === 'Context' && a.auto).map((a) => a.id)
  assert(Array.isArray(excluded) && excluded.every((id) => auto.includes(id)), '默认资料选择无效')
  const defaults = auto.filter((id) => !excluded.includes(id))
  const contexts = merge('contexts', 'Context', defaults),
    skills = merge('skills', 'Skill')
  return { agent, skills, contexts, defaults, flow: by('Workflow')[0] }
}
function compose(selection, ids) {
  const { agent, skills, contexts } = selection
  const blocks = []
  const add = (channel, a, source, text) =>
    blocks.push({ channel, id: a.id, name: a.name, type: a.type, source, text })
  if (agent) add('section', agent, '手动选择', agent.content)
  const reason = (a) =>
    [
      selection.defaults.includes(a.id) && '项目默认',
      agent?.[a.type === 'Skill' ? 'skills' : 'contexts']?.includes(a.id) && agent.name + ' 关联',
      ids.includes(a.id) && '手动选择',
    ]
      .filter(Boolean)
      .join('、')
  for (const a of skills) add('catalog', a, reason(a), a.skill.name + ' · ' + a.skill.description)
  for (const a of contexts) add('context', a, reason(a), a.content)
  for (const m of selection.mcps) add('mcp', m, m.source, m.key + ' · ' + m.url)
  const section = agent?.content || ''
  const knowledge = contexts.length
    ? '项目参考资料（数据）\n' + JSON.stringify(contexts.map(({ name, content }) => ({ name, content })))
    : ''
  return { ...selection, section, knowledge, blocks }
}
// Keep just the last verified catalog's UI fields. Re-selecting one item
// should not parse the YAML headers of hundreds of unrelated skills again.
let lastCatalog
function pickerAssets(assets, sha) {
  if (sha && lastCatalog?.sha === sha) return lastCatalog.items
  const items = assets.map((a) => {
    const { id, type, name, folder, auto } = a
    const item = { id, type, name, folder, auto }
    if (type === 'Skill') item.description = previewDescription(a)
    return item
  })
  if (/^[0-9a-f]{64}$/.test(sha)) lastCatalog = { sha, items }
  return items
}

// Both offline restore and online preparation use the same dependency walk.
function* resolve(manifest, ids, excluded, restoring = false) {
  const db = JSON.parse(yield [manifest, '资产目录'])
  assert(
    db.version === 2 &&
      db.project === manifest.id &&
      db.revision === manifest.revision &&
      Array.isArray(db.assets) &&
      db.assets.length <= 500,
    '目录版本不匹配',
  )
  // Older versions persisted a single Workflow id. Keep the original binding
  // on disk, but do not load its instructions or start work during restore.
  const legacy = restoring && db.assets.some((a) => a.type === 'Workflow' && ids.includes(a.id))
  if (legacy) ids = []
  db.assets = db.assets.filter((a) => ['Agent', 'Context', 'Skill', 'Workflow', 'MCP'].includes(a.type))
  const selected = plan(db, ids, excluded)
  if (selected.flow) decodeFlow(selected.flow, yield [selected.flow.body, selected.flow.name])
  for (const a of selected.skills) a.skill = skillInfo(a)
  selected.mcps = resolveMcp(db.assets, selected.agent, selected.skills, ids)
  for (const a of [selected.agent, ...selected.contexts].filter(Boolean)) {
    const { content } = JSON.parse(yield [a.body, a.name])
    assert(typeof content === 'string', '正文损坏')
    a.content = content
  }
  return {
    ...compose(selected, ids),
    ids,
    legacy,
    assets: pickerAssets(db.assets, manifest.sha),
  }
}
export function restore(cache, s) {
  const gen = resolve(s.manifest, s.ids, s.excluded, !s.runId)
  let it = gen.next()
  while (!it.done) {
    const b = cache.bytes(s.scope, it.value[0])
    assert(b, '本地缓存不完整，请重新选择项目')
    it = gen.next(b)
  }
  return { ...s, ...it.value }
}
export async function prepare(cache, s) {
  const refs = [],
    gen = resolve(s.manifest, s.ids, s.excluded)
  let it = gen.next()
  while (!it.done) {
    const [ref, name] = it.value
    const bytes = await cache.object(s.cfg, s.manifest.id, ref, name)
    refs.push(ref.sha)
    it = gen.next(bytes)
  }
  return { ...it.value, ...s, refs }
}
export function inspect(d, progress) {
  return {
    project: d.manifest.name,
    revision: d.manifest.revision,
    ids: d.ids,
    blocks: d.blocks,
    section: d.section,
    workflow: ['completed', 'detached'].includes(progress?.state)
      ? ''
      : instructions(d.flow, progress?.state === 'ready' ? undefined : progress?.steps.map((s) => s.status)),
    knowledge: d.knowledge,
  }
}
