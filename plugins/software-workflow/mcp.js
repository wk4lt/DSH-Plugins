import { mcpHeaders, mcpEndpoint } from './settings.js'
import { assert, hash } from './cache.js'

// Only published logical identifiers are used as DSH namespaces. A project
// cannot supply a command, request headers, a credential name or a local path.
export function resolveMcp(assets, agent, skills, ids) {
  const services = assets.filter((a) => a.type === 'MCP')
  const byKey = new Map()
  const reasons = new Map()
  const add = (m, source) => {
    assert(m, 'MCP 依赖不存在')
    if (!reasons.has(m)) reasons.set(m, new Set())
    reasons.get(m).add(source)
  }
  for (const m of services) {
    assert(
      typeof m.key === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(m.key) && !byKey.has(m.key),
      '无效或重复的 MCP 逻辑名',
    )
    mcpEndpoint(m.url)
    byKey.set(m.key, m)
    if (ids.includes(m.id)) add(m, '手动选择')
  }
  for (const id of agent?.mcps || [])
    add(
      services.find((m) => m.id === id),
      agent.name + ' 关联',
    )
  for (const a of skills)
    for (const key of a.mcpKeys || []) {
      assert(byKey.has(key), a.name + ' 缺少 MCP · ' + key)
      add(byKey.get(key), a.skill.name + ' 依赖')
    }
  return [...reasons].map(([m, set]) => ({
    ...m,
    source: [...set].join('、'),
    required: !set.has('手动选择') || set.size > 1,
  }))
}

export function approval(d) {
  if (!d?.mcps?.length) return
  return hash(JSON.stringify([d.scope, d.manifest.id, d.version, d.mcps.map((m) => [m.key, m.url]).sort()]))
}

const statusOf = (e) => e?.status?.current()?.state || 'disconnected'
const prefix = (key) => 'mcp__' + key + '__'

export function connections(ctx) {
  // Never mount on the global plugin context. A named server belongs to the
  // live rc.5 Agent object, not to its preset, workspace or Studio role.
  const sessions = new Map()
  const pending = new Set()
  async function release(agent) {
    const current = sessions.get(agent)
    sessions.delete(agent)
    if (current) await Promise.all([...current.values()].map((e) => e.fiber.dispose()))
  }
  async function clear() {
    await Promise.all([...sessions.keys()].map(release))
  }
  ctx.on('agent/disposed', ({ agent }) => release(agent))
  ctx.effect?.(() => clear)
  async function attach(agent, m) {
    const { scopeOf } = await import('@deepseek-ai/dsh-scope')
    assert(scopeOf(agent.ctx) === agent, '当前会话不支持隔离的 MCP 连接')
    const client = await import('@deepseek-ai/dsh-mcp-client')
    assert(
      !ctx.tools.definitions(agent).some((t) => t.name.startsWith(prefix(m.key))),
      m.key + ' 与已挂载的 MCP 同名，请更换逻辑名',
    )
    let fiber
    try {
      const auth = mcpHeaders(m.url)
      fiber = agent.ctx.plugin(client, {
        transport: 'streamable-http',
        serverName: m.key,
        url: m.url,
        headers: auth,
        startupTimeoutMs: 10000,
        closeTimeoutMs: 2500,
        failOnStartupError: true,
      })
      await fiber
      const entry = { fiber, status: client.connectionStatusOf(fiber), url: m.url }
      assert(statusOf(entry) === 'connected', '未连接')
      return entry
    } catch {
      await fiber?.dispose()
      throw Error('无法连接 MCP · ' + m.key + '，请核对地址、网络和本机凭据')
    }
  }
  function view(agent, d) {
    const current = sessions.get(agent)
    return (d?.mcps || []).map(({ id, key, name, url, source }) => {
      const e = current?.get(key)
      const state = e?.url === url ? statusOf(e) : 'disconnected'
      const tools =
        state === 'connected'
          ? ctx.tools
              .definitions(agent)
              .filter((t) => t.name.startsWith(prefix(key)))
              .map((t) => t.name)
          : []
      return { id, key, name, url, source, state, tools }
    })
  }
  function guard(agent, d) {
    const current = sessions.get(agent)
    assert(!pending.has(agent), '正在切换 MCP 服务，请稍后重试')
    assert(
      (current?.size || 0) === (d?.mcps?.length || 0) &&
        (d?.mcps || []).every((m) => {
          const e = current?.get(m.key)
          return e?.url === m.url && statusOf(e) === 'connected'
        }),
      '当前会话的 MCP 未就绪，请在 Studio 中重新连接或取消相关选择',
    )
  }
  async function update(agent, d, commit, force = false) {
    const wanted = d?.mcps || []
    let current = sessions.get(agent)
    if (!current && !wanted.length) return commit()
    assert(!pending.has(agent), 'MCP 正在连接')
    pending.add(agent)
    if (!current) sessions.set(agent, (current = new Map()))
    const added = []
    try {
      for (const m of wanted) {
        const old = current.get(m.key)
        if (old && old.url === m.url && statusOf(old) === 'connected' && !force) continue
        if (old) {
          assert(old.url === m.url, '同名服务地址已变化，请先取消原连接')
          await old.fiber.dispose()
          current.delete(m.key)
        }
        const entry = await attach(agent, m)
        added.push(entry)
        assert(sessions.get(agent) === current, '会话已关闭')
        current.set(m.key, entry)
      }
      const result = await commit()
      for (const [key, e] of current)
        if (!wanted.some((m) => m.key === key)) {
          current.delete(key)
          await e.fiber.dispose()
        }
      return result
    } catch (err) {
      for (const [key, e] of current) if (added.includes(e)) current.delete(key)
      await Promise.allSettled(added.map((e) => e.fiber.dispose()))
      throw err
    } finally {
      if (!current.size && sessions.get(agent) === current) sessions.delete(agent)
      pending.delete(agent)
    }
  }
  return { update, clear, view, guard }
}
