import { join } from 'node:path'
import { endpoint } from './assets.js'
import { read, atomic, check } from './releases.js'

// An asset, an import, or a rollback must never grant network access.
export function probeAccess(dataDir, adminToken) {
  const file = join(dataDir, 'mcp-probes.json')
  function addresses(change) {
    check(adminToken, '后台测试需要管理密钥。请先为 Studio 设置 ADMIN_TOKEN 并重启一次，再登录管理台。', 403)
    const configured = (process.env.STUDIO_MCP_PROBE_URLS || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
    const fixed = new Set(configured.map(endpoint))
    const saved = new Set(read(file, []).map(endpoint))
    if (change !== undefined) {
      const url = endpoint(change?.url)
      check(change.action === 'allow' || change.action === 'revoke', '未知授权操作')
      check(!fixed.has(url), '此地址由环境变量 STUDIO_MCP_PROBE_URLS 管理', 409)
      if (change.action === 'allow') saved.add(url)
      else saved.delete(url)
      atomic(file, JSON.stringify([...saved]))
    }
    return [...new Set([...fixed, ...saved])].map((url) => ({ url, fixed: fixed.has(url) }))
  }
  async function test(value) {
    const url = endpoint(value)
    if (!addresses().some((item) => item.url === url)) return { needsApproval: true, url }
    return probeMcp(url)
  }
  return { addresses, test }
}

function httpError(status) {
  if (status >= 300 && status < 400) return '服务返回重定向，后台不会跟随，请填写最终的 MCP 地址'
  if (status === 401 || status === 403)
    return '需要认证或访问受限。后台不携带凭据，请检查服务权限或在 DSH 本机配置令牌后验证'
  if (status === 404) return '找不到服务路径，请核对完整地址及 /mcp 路径'
  if ([400, 405, 406, 415].includes(status))
    return '请求未被接受，请确认该路径支持 Streamable HTTP 和 MCP 初始化'
  if (status === 429) return '请求过于频繁，请稍后再试'
  return '服务响应异常，请查看 MCP 服务或代理日志'
}

function failure(error, signal) {
  const code = error.cause?.code || error.cause?.errors?.[0]?.code || ''
  if (signal.aborted || /TIMEOUT|ETIMEDOUT/.test(code))
    return '连接或响应超时，请检查后台到服务的网络和防火墙'
  if (code === 'ECONNREFUSED') return '连接被拒绝，请检查服务是否已启动、监听地址和端口'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '域名解析失败，请检查服务器的 DNS 和主机名'
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return '后台无法到达目标网络，请检查路由'
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return '连接被中断，请检查服务和代理日志'
  if (/TLS|CERT|SSL|ISSUER/.test(code)) return 'TLS 握手或证书验证失败，请检查 HTTPS 地址及证书'
  if (error instanceof SyntaxError) return '协议错误，服务未返回有效的 JSON 或 MCP 事件流'
  if (error instanceof TypeError) return '无法建立连接，请检查后台网络、端口及 HTTP/HTTPS 协议'
  return error.message
}

// Discovery only. Never send Studio credentials, cookies or a tools/call request.
export async function probeMcp(url, timeoutMs = 10000) {
  const signal = AbortSignal.timeout(timeoutMs)
  let phase = '初始化'
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  const options = { headers, signal, credentials: 'omit', redirect: 'manual', referrerPolicy: 'no-referrer' }
  let id = 0,
    sessionId
  async function rpc(method, params, notify = false) {
    const message = { jsonrpc: '2.0', method, params }
    if (!notify) message.id = ++id
    const r = await fetch(url, { ...options, method: 'POST', body: JSON.stringify(message) })
    if (!r.ok) {
      await r.body?.cancel()
      throw Error('HTTP ' + r.status + ' · ' + httpError(r.status))
    }
    if (method === 'initialize' && r.headers.has('mcp-session-id'))
      sessionId = r.headers.get('mcp-session-id')
    if (notify) {
      await r.body?.cancel()
      return
    }
    const sse = r.headers.get('content-type')?.includes('text/event-stream')
    let raw = '',
      size = 0
    const reader = r.body?.getReader(),
      decoder = new TextDecoder()
    if (!reader) throw Error('MCP 响应为空')
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (!done && (size += value.byteLength) > 1048576) throw Error('MCP 响应超过 1 MiB')
        raw += decoder.decode(value, { stream: !done })
        if (!sse && !done) continue
        const frames = sse ? raw.split(/\r?\n\r?\n/) : [raw]
        if (!done) raw = frames.pop()
        for (const frame of frames) {
          const data = sse
            ? frame
                .split(/\r?\n/)
                .filter((x) => x.startsWith('data:'))
                .map((x) => x.slice(5))
                .join('\n')
            : frame
          if (!data.trim()) continue
          const v = JSON.parse(data)
          if (v?.id !== message.id) continue
          if (v.error || v.jsonrpc !== '2.0' || !v.result)
            throw Error(
              '协议错误，服务未正确处理 ' +
                method +
                (Number.isInteger(v.error?.code) ? '（' + v.error.code + '）' : ''),
            )
          return v.result
        }
        if (done) throw Error('协议错误，未收到与请求匹配的 MCP 响应')
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  }
  try {
    const init = await rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'dsh-studio', version: '1.3.0' },
    })
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion) ||
      !init.capabilities ||
      typeof init.capabilities !== 'object'
    )
      throw Error('协议错误，初始化结果缺少有效的协议版本或服务能力')
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    headers['MCP-Protocol-Version'] = init.protocolVersion
    phase = '确认初始化'
    await rpc('notifications/initialized', {}, true)
    phase = '读取工具目录'
    const tools = []
    let cursor
    if (init.capabilities.tools)
      for (let i = 0; i < 16; i++) {
        const result = await rpc('tools/list', cursor ? { cursor } : {})
        if (
          !Array.isArray(result.tools) ||
          (result.nextCursor !== undefined && typeof result.nextCursor !== 'string')
        )
          throw Error('协议错误，工具目录或分页标记无效')
        for (const t of result.tools) {
          if (typeof t?.name !== 'string' || !t.name.trim()) throw Error('协议错误，工具名称无效')
          tools.push({ name: t.name.slice(0, 160), description: String(t.description || '').slice(0, 500) })
          if (tools.length === 256) return { tools, truncated: true }
        }
        cursor = result.nextCursor
        if (!cursor) break
      }
    return { tools, truncated: !!cursor }
  } catch (error) {
    throw Object.assign(Error(phase + '失败 · ' + failure(error, signal)), {
      status: signal.aborted ? 504 : 502,
    })
  } finally {
    if (headers['Mcp-Session-Id'])
      await fetch(url, { ...options, method: 'DELETE', signal: AbortSignal.timeout(1500) })
        .then((r) => r.body?.cancel())
        .catch(() => {})
  }
}
