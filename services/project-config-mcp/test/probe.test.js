import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { probeMcp } from '../lib/probe.js'

async function target(t, handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return { server, url: 'http://127.0.0.1:' + server.address().port }
}

test('HTTP diagnostics never redirect or echo server response bodies', async (t) => {
  const hits = []
  const { url } = await target(t, (req, res) => {
    hits.push(req.url)
    res.writeHead(Number(req.url.slice(1)) || 500, { Location: '/other' }).end('private response')
  })
  for (const [code, expected] of [
    [307, /重定向/],
    [401, /认证/],
    [403, /访问受限/],
    [404, /路径/],
    [405, /Streamable HTTP/],
    [500, /服务响应异常/],
  ]) {
    await assert.rejects(
      probeMcp(url + '/' + code),
      (e) =>
        e.status === 502 &&
        e.message.includes('HTTP ' + code) &&
        expected.test(e.message) &&
        !e.message.includes('private response'),
    )
  }
  assert(!hits.includes('/other'))
})

test('classify invalid JSON, protocol errors, timeout, and refused port', async (t) => {
  const { url, server } = await target(t, (req, res) => {
    if (req.url === '/slow') return
    res.end(
      req.url === '/bad'
        ? 'not json'
        : JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'debug' } }),
    )
  })
  await assert.rejects(probeMcp(url + '/bad'), /初始化失败.*协议错误/)
  await assert.rejects(probeMcp(url + '/rpc'), /协议错误.*-32601/)
  await assert.rejects(probeMcp(url + '/slow', 100), (e) => e.status === 504 && /超时/.test(e.message))
  await new Promise((resolve) => {
    server.close(resolve)
    server.closeAllConnections()
  })
  await assert.rejects(probeMcp(url), /连接被拒绝/)
})

test('SSE discovery keeps the MCP session, paginates, and closes without invoking tools', async (t) => {
  const methods = []
  const { url } = await target(t, async (req, res) => {
    if (req.method === 'DELETE') {
      methods.push(req.method)
      res.writeHead(204).end()
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const { method, id, params } = JSON.parse(body)
    methods.push(method)
    if (method === 'initialize') res.setHeader('Mcp-Session-Id', 'session1')
    else {
      assert.equal(req.headers['mcp-session-id'], 'session1')
      assert.equal(req.headers['mcp-protocol-version'], '2025-11-25')
    }
    if (!id) {
      res.writeHead(202).end()
      return
    }
    const result =
      method === 'initialize'
        ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} } }
        : params.cursor
          ? { tools: [{ name: 'b' }] }
          : { tools: [{ name: 'a' }], nextCursor: 'n' }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(': ping\r\n\r\nevent: message\r\ndata: ')
    res.end(JSON.stringify({ id, jsonrpc: '2.0', result }) + '\r\n\r\n')
  })
  const r = await probeMcp(url)
  assert.deepEqual(
    r.tools.map((t) => t.name),
    ['a', 'b'],
  )
  assert.deepEqual(methods, ['initialize', 'notifications/initialized', 'tools/list', 'tools/list', 'DELETE'])
})
