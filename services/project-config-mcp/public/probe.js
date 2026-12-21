// Shared by the admin browser and the optional server-side exact URL allowlist.
// Discovery only. Never send Studio credentials, cookies or a tools/call request.
export async function probeMcp(url) {
  const signal = AbortSignal.timeout(10000)
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  const options = { headers, signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' }
  let id = 0
  async function rpc(method, params, notify = false) {
    const message = { jsonrpc: '2.0', method, params }
    if (!notify) message.id = ++id
    const r = await fetch(url, { ...options, method: 'POST', body: JSON.stringify(message) })
    if (!r.ok) {
      await r.body?.cancel()
      throw Error('MCP HTTP ' + r.status)
    }
    if (method === 'initialize' && r.headers.has('mcp-session-id'))
      headers['Mcp-Session-Id'] = r.headers.get('mcp-session-id')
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
          if (v.id !== message.id) continue
          if (v.error || v.jsonrpc !== '2.0' || !v.result) throw Error('MCP ' + method + ' 失败')
          return v.result
        }
        if (done) throw Error('未收到有效 MCP 响应')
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
    if (!/^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion) || !init.capabilities) throw Error('MCP 初始化失败')
    headers['MCP-Protocol-Version'] = init.protocolVersion
    await rpc('notifications/initialized', {}, true)
    const tools = []
    let cursor
    if (init.capabilities.tools)
      for (let i = 0; i < 16; i++) {
        const result = await rpc('tools/list', cursor ? { cursor } : {})
        if (!Array.isArray(result.tools)) throw Error('工具目录无效')
        for (const t of result.tools) {
          if (typeof t.name !== 'string') throw Error('工具名称无效')
          tools.push({ name: t.name.slice(0, 160), description: String(t.description || '').slice(0, 500) })
          if (tools.length === 256) return { tools, truncated: true }
        }
        cursor = result.nextCursor
        if (!cursor) break
      }
    return { tools, truncated: !!cursor }
  } finally {
    if (headers['Mcp-Session-Id'])
      await fetch(url, { ...options, method: 'DELETE', signal: AbortSignal.timeout(1500) })
        .then((r) => r.body?.cancel())
        .catch(() => {})
  }
}
