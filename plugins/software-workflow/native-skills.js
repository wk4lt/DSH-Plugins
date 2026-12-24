import { defineTool } from '@deepseek-ai/dsh-tools'
import { parse } from 'yaml'
import { assert } from './cache.js'

const provider = 'dsh-studio'
const generatedId = /[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}/i
const validName = (s) => typeof s === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) && !generatedId.test(s)

// Only use a readable legacy ID for old, untitled entries such as the built-in examples.
export function skillInfo(a) {
  const { meta, invocation } = metadata(a.frontmatter || '')
  const folder = a.entry?.split('/').at(-2)
  const name = meta.name ?? [a.name, folder, a.id].find(validName)
  assert(validName(name), a.name + ' · 请在 SKILL.md 中设置小写字母、数字和短横线组成的 name')
  const description = cleanDescription(a, meta, name) ||
    (a.name !== name && !generatedId.test(a.name) ? clean(a.name) : '按需加载技能说明。')
  return { name, description, invocation }
}

const clean = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '')
function cleanDescription(a, meta, name) {
  let description = clean(meta.description ?? a.description)
  for (const title of new Set([clean(a.name), name])) {
    if (!title || !description.startsWith(title)) continue
    const tail = description.slice(title.length)
    if (!tail || /^\s*[·:：|–—]\s*|^\s+-\s+/.test(tail)) description = tail.replace(/^\s*[·:：|–—-]\s*/, '')
  }
  return description
}

// Preview catalog metadata only. A broken, unselected Skill must not block the project.
export function previewDescription(a) {
  let meta = {}
  try {
    if (a.frontmatter) meta = parse(a.frontmatter, { maxAliasCount: 0, logLevel: 'error' }) ?? {}
  } catch {
    return ''
  }
  const value = cleanDescription(a, meta, clean(meta.name))
  const chars = Array.from(value)
  return chars.length > 360 ? chars.slice(0, 359).join('') + '…' : value
}

function flag(meta, key, fallback) {
  if (!Object.hasOwn(meta, key)) return fallback
  const value = String(meta[key]).toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(value)) return true
  if (['0', 'false', 'no', 'off'].includes(value)) return false
  throw Error('Skill 配置无效 · ' + key)
}

function metadata(header) {
  const meta = parse(header, { maxAliasCount: 0, logLevel: 'error' }) ?? {}
  assert(typeof meta === 'object' && !Array.isArray(meta), 'Skill 元数据无效')
  for (const key of ['disableModelInvocation', 'modelInvocable', 'userInvocable'])
    assert(!Object.hasOwn(meta, key), 'Skill 不支持的字段 · ' + key)
  return {
    meta,
    invocation: {
      modelInvocable: !flag(meta, 'disable-model-invocation', false),
      userInvocable: flag(meta, 'user-invocable', true),
    },
  }
}

export async function parseEntry(raw) {
  const text = raw.trim()
  const header = /^---[ \t]*\r?\n/.test(text)
  const match = header && /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text)
  assert(!header || match?.index === 0, 'Skill 元数据未闭合')
  const content = header ? text.slice(match[0].length).trim() : text
  assert(content, 'Skill 正文为空')
  return { content, invocation: metadata(header ? match[1] : '').invocation }
}

async function readText(cache, d, a, f) {
  const bytes = await cache.object(d.cfg, d.manifest.id, f, a.name + ' / ' + f.path)
  assert(!bytes.includes(0), '仅支持文本资源')
  return new TextDecoder('utf8', { fatal: true }).decode(bytes)
}

export function registerSkills(ctx, cache, active, record) {
  let invalidate
  // rc.5 supplies the exact lookup options to list/get. Never infer the
  // conversation from a directory. An absent or foreign scope sees nothing.
  function binding(scope) {
    if (!scope?.id || ctx.agents.get(scope.id) !== scope || scope.session.header.parentSession) return
    return active(scope, false)
  }
  ctx.skills.registerProvider((control) => {
    invalidate = control.invalidate
    return {
      name: provider,
      async list({ scope }) {
        const d = binding(scope)
        return (d?.skills || []).map((a) => ({
          ...a.skill,
          source: 'studio',
          provider,
          rank: Number.MAX_SAFE_INTEGER,
          locator: { key: d.key, id: a.id, sha: a.files.find((f) => f.path === a.entry)?.sha },
        }))
      },
      async get(candidate, { scope, signal }) {
        const d = binding(scope)
        const { key, id, sha } = candidate.locator
        const a = d?.skills.find((item) => item.id === id)
        const f = a?.files.find((file) => file.path === a.entry)
        if (!f || d.key !== key || f.sha !== sha) return
        signal?.throwIfAborted()
        const parsed = await parseEntry(await readText(cache, d, a, f))
        signal?.throwIfAborted()
        if (binding(scope) !== d || control.signal.aborted) return
        cache.pin(d.scope, d.sid, f.sha)
        record(d, scope, f.path, parsed.content, 0)
        const extra = a.files.filter((file) => file.path !== a.entry).map((file) => file.path)
        return {
          name: candidate.name,
          provider,
          source: 'studio',
          description: candidate.description,
          ...parsed,
          ...(extra.length
            ? {
                resourceBase: {
                  kind: 'opaque',
                  description:
                    'Read text attachments with studio_read_resource using name ' +
                    candidate.name +
                    ' and an exact path from ' +
                    JSON.stringify(extra),
                },
              }
            : {}),
        }
      },
    }
  })
  async function validate(agent, d, before = false) {
    if (!d?.skills.length) return
    assert(ctx.tools.get('skill', agent), '原生 skill 工具不可用，未开放额外权限。')
    const cwd = ctx.workingDirectory.get(agent.session)
    const snapshot = await ctx.skills.snapshot({ scope: agent, cwd })
    assert(snapshot.complete, '未能完整检查技能目录，请稍后重试。')
    const seen = new Set()
    for (const a of d.skills) {
      const name = a.skill.name
      const winner = snapshot.skills.find((x) => x.name === name)
      assert(!seen.has(name) && (!winner || winner.provider === provider), '技能名称冲突 · ' + name)
      seen.add(name)
      if (!before) assert(winner, '原生技能目录未挂载 · ' + name)
    }
  }
  // Only extra ZIP text files use this helper. The entry always goes through DSH's skill tool.
  ctx.tools.register(
    defineTool({
      name: 'studio_read_resource',
      description:
        'Read a text attachment of a mounted Studio skill. Use the exact resource path and optional nextOffset.',
      parameters: {
        name: { type: 'string', required: true },
        path: { type: 'string', required: true },
        offset: { type: 'integer' },
      },
      output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
      execute: async (args, exec) => {
        const d = active(exec.agent)
        const a = d?.skills.find((item) => item.skill.name === args.name)
        assert(a && args.path && args.path !== a.entry, '仅能读取已挂载技能的附件')
        const f = a.files.find((item) => item.path === args.path)
        assert(f, '包内文件不存在')
        const raw = await readText(cache, d, a, f)
        assert(d === binding(exec.agent), '技能选择已变化')
        cache.pin(d.scope, d.sid, f.sha)
        const offset = args.offset ?? 0
        assert(Number.isInteger(offset) && offset >= 0 && offset <= raw.length, '偏移量无效')
        const end = offset + 16000
        const text = raw.slice(offset, end)
        record(d, exec.agent, f.path, text, offset)
        return JSON.stringify({ path: f.path, text, nextOffset: end < raw.length ? end : undefined })
      },
    }),
    { when: ({ agent }) => !!active(agent, false)?.skills.some((a) => a.files.length > 1) },
  )
  return { invalidate, validate }
}
