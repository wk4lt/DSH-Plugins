import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export async function endpoint(name) {
  const requests = []
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    const { id, method, params } = JSON.parse(raw)
    requests.push({ method, auth: req.headers.authorization })
    if (id === undefined) {
      res.writeHead(202).end()
      return
    }
    const response = { jsonrpc: '2.0', id }
    if (method === 'initialize')
      response.result = {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name, version: '1.0.0' },
        instructions: 'PROJECT_ONLY_' + name,
      }
    else if (method === 'tools/list')
      response.result = {
        tools: ['code_catalog', 'code_explore', 'code_search'].map((t) => ({
          name: t,
          description: name + ' index',
          inputSchema: { type: 'object', properties: {} },
        })),
      }
    else if (method === 'tools/call')
      response.result = { content: [{ type: 'text', text: name + '_' + params.name + '_OK' }] }
    else response.error = { code: -32601, message: 'Method not found' }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(response))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { server, requests, url: 'http://127.0.0.1:' + server.address().port + '/mcp' }
}

export async function exerciseMcp({
  ctx,
  post,
  op,
  create,
  send,
  admit,
  queue,
  mirror,
  local,
  ok,
  has,
  names,
  results,
}) {
  const [a, b] = await Promise.all([endpoint('AAA'), endpoint('BBB')])
  const base = { folder: 'test' }
  const tool = 'mcp__code__code_search'
  const project = async (name, url) => {
    const assets = [
      { ...base, id: 'server', key: 'code', type: 'MCP', name, url, content: '' },
      {
        ...base,
        id: 'guide',
        type: 'Skill',
        name: 'find-code',
        content:
          '---\nname: find-code\ndescription: Look up a symbol.\nmetadata:\n  mcp: [code]\n---\nLAZY_MCP_SKILL',
      },
      {
        ...base,
        id: 'dev',
        name: 'developer',
        type: 'Agent',
        skills: ['guide'],
        contexts: [],
        mcps: ['server'],
        content: 'PROJECT_DEV',
      },
      {
        ...base,
        id: 'bad',
        name: 'unavailable',
        key: 'missing',
        url: 'http://127.0.0.1:1/mcp',
        type: 'MCP',
        content: '',
      },
    ]
    const p = await post('', { name, assets })
    await post('/' + p.id + '/publish', { revision: 1 })
    return p.id
  }
  const [pa, pb] = await Promise.all([project('A', a.url), project('B', b.url)])
  const A = await create(local),
    B = await create(mirror, 'ptc'),
    C = await create(local)
  const select = async (agent, ids) => {
    const confirm = await op(agent, 'select', { ids })
    assert(confirm.confirmMcp)
    return op(agent, 'select', { ids, approve: confirm.approve, version: confirm.version })
  }
  await op(A, 'project', { project: pa })
  await op(B, 'project', { project: pb })
  const [av, bv] = await Promise.all([select(A, ['guide']), select(B, ['dev'])])
  assert.equal(av.mcps[0].state, 'connected')
  assert.equal(bv.mcps.length, 1)
  assert.equal(bv.mcps[0].tools.length, 3)
  assert.equal(b.requests.filter((x) => x.method === 'initialize').length, 1)
  assert(!a.requests.concat(b.requests).some((x) => x.auth))
  assert(!(await admit(C)).includes(tool))
  assert((await admit(B)).includes('rw_read_file'))
  ok('MCP: two projects, same namespace, agent + skill deduplication, no global leak or Studio token')
  queue.push([tool, {}])
  const first = await send(A)
  assert(names(first[0]).includes(tool))
  assert(
    !has(first[0], 'LAZY_MCP_SKILL') &&
      has(first[0], 'PROJECT_ONLY_AAA') &&
      !has(first[0], 'PROJECT_ONLY_BBB'),
  )
  assert.match(JSON.stringify(results(first.at(-1))), /AAA_code_search_OK/)
  await op(A, 'select', { ids: [] })
  assert(!(await admit(A)).includes(tool))
  assert((await admit(B)).includes(tool))
  queue.push(['run_code', { code: 'return await tools.' + tool + '({})', description: 'test lookup' }])
  const second = await send(B)
  assert(
    has(second[0], 'PROJECT_ONLY_BBB') &&
      !has(second[0], 'PROJECT_ONLY_AAA') &&
      has(second[0], 'PROJECT_DEV'),
  )
  assert.deepEqual(names(second[0]), ['run_code'])
  assert.match(JSON.stringify(results(second.at(-1))), /BBB_code_search_OK/)
  ok('MCP: Native / SSH PTC routed calls and independent detach')
  await op(C, 'project', { project: pa })
  await assert.rejects(select(C, ['dev', 'bad']), /无法连接 MCP/)
  assert(!(await admit(C)).includes(tool))
  assert.deepEqual((await op(C, 'view')).ids, [])
  await select(C, ['server'])
  assert((await admit(C)).includes(tool))
  await op(C, 'project', { project: pb })
  assert(!(await admit(C)).includes(tool))
  ok('MCP: partial connection rollback, manual connection and project switch')
  const sessionId = randomUUID()
  const agentOptions = { provider: 'deepseek-official', model: 'deepseek-flash' }
  const setup = async (c) => {
    await ctx.agentPresets.mount(c, 'standard')
  }
  const handle = await ctx.agents.create({
    sessionId,
    meta: { cwd: local, agentPreset: 'standard' },
    setup,
    agentOptions,
  })
  await op(handle.agent, 'project', { project: pa })
  await select(handle.agent, ['guide'])
  await send(handle.agent)
  await handle.dispose()
  const folder = join(process.env.DSH_HOME, 'software-workflow')
  mkdirSync(folder, { recursive: true })
  const tokens = join(folder, 'mcp-tokens.json')
  writeFileSync(tokens, JSON.stringify({ [a.url]: 'test-local-only' }), { mode: 0o600 })
  const resumed = await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
  const live = resumed.agent
  assert((await admit(live)).includes(tool))
  const restored = await op(live, 'view')
  assert.equal(restored.mcps[0].state, 'connected')
  assert(!JSON.stringify(restored).includes('test-local-only'))
  queue.push([tool, {}])
  assert.match(JSON.stringify(results((await send(live)).at(-1))), /AAA_code_search_OK/)
  assert.equal(a.requests.at(-1).auth, 'Bearer test-local-only')
  assert(!b.requests.some((r) => r.auth))
  rmSync(tokens)
  const re = await op(live, 'reconnect')
  assert.equal(re.mcps[0].state, 'connected')
  assert(!a.requests.at(-1).auth)
  await resumed.dispose()
  ok('MCP: persisted session reattaches before first step, exact local credential and explicit reconnect')
  a.server.close()
  b.server.close()
}
