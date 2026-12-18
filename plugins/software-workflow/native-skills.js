import { defineTool } from '@deepseek-ai/dsh-tools'
import { assert, hash } from './cache.js'

const provider = 'dsh-studio'
const defaults = { userInvocable: true, modelInvocable: true }
export function skillName(id) {
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length <= 54) return 'studio-' + id
  const slug = id
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 36)
    .replace(/^-+|-+$/g, '')
  return 'studio-' + (slug || 'skill') + '-' + hash(id).slice(0, 12)
}

export function description(a) {
  return [a.name, a.description !== a.name && a.description]
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/g, ' ')
    .trim()
}

function flag(meta, key, fallback) {
  if (!Object.hasOwn(meta, key)) return fallback
  const value = String(meta[key]).toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(value)) return true
  if (['0', 'false', 'no', 'off'].includes(value)) return false
  throw Error('Skill 配置无效 · ' + key)
}

// The legacy Studio manifest contains the summary only. Parse the entry on
// demand, respecting invocation restrictions before DSH renders instructions.
export async function parseEntry(raw) {
  const text = raw.trim()
  assert(text, 'Skill 正文为空')
  if (!/^---[ \t]*\r?\n/.test(text)) return { content: text, invocation: defaults }
  const match = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text)
  assert(match, 'Skill 元数据未闭合')
  const { parse } = await import('yaml')
  const meta = parse(match[1], { maxAliasCount: 0, logLevel: 'error' }) ?? {}
  assert(typeof meta === 'object' && !Array.isArray(meta), 'Skill 元数据无效')
  for (const key of ['disableModelInvocation', 'modelInvocable', 'userInvocable'])
    assert(!Object.hasOwn(meta, key), 'Skill 不支持的字段 · ' + key)
  const content = text.slice(match[0].length).trim()
  assert(content, 'Skill 正文为空')
  return {
    content,
    invocation: {
      modelInvocable: !flag(meta, 'disable-model-invocation', false),
      userInvocable: flag(meta, 'user-invocable', true),
    },
  }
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
          name: skillName(a.id),
          description: description(a),
          invocation: defaults,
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
      const name = skillName(a.id)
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
        const a = d?.skills.find((item) => skillName(item.id) === args.name)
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
