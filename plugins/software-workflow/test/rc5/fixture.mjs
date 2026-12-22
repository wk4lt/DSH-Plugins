import { fixturePassword, login } from './services/project-config-mcp/test/login.js'
import { readFileSync } from 'node:fs'
import { unpack } from './services/project-config-mcp/lib/packages.js'
import { createProjectConfigServer } from './services/project-config-mcp/server.js'
import { Cache } from './candidate/cache.js'
import { studio } from './candidate/index.js'
import assert from 'node:assert/strict'
export async function fixture(ctx, root) {
  const srv = await createProjectConfigServer({
    host: '127.0.0.1',
    port: 0,
    dataDir: root + '/data',
    adminPassword: fixturePassword,
    readToken: 'fixture-reader',
  })
  const cookie = await login(srv)
  async function post(path, body = {}) {
    const r = await fetch(srv.url + '/api/admin/projects' + path, {
      method: path.endsWith('/sample') ? 'GET' : 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: path.endsWith('/sample') ? undefined : JSON.stringify(body),
    })
    const json = await r.json()
    assert(r.ok, JSON.stringify(json).slice(0, 300))
    return json
  }
  const { id } = await post('', { name: 'Test' })
  const { assets } = await post('/' + id + '/sample')
  const item = (id) => assets.find((a) => a.id === id)
  for (const a of assets) if (a.type === 'Context') a.auto = false
  Object.assign(item('req'), { contexts: [], skills: [], content: 'ROLE_ALPHA' })
  const planId = 'skill-a89eb6135ea13f1642ceda383d197cb4'
  Object.assign(item('arch-b'), { contexts: ['device'], skills: [planId], content: 'ROLE_BETA' })
  item('criteria').content =
    '---\nname: executing-plans\ndescription: executing-plans · Use when executing an implementation plan.\n---\nSKILL_BODY_TEST'
  item('criteria').id = planId
  assets.push({ ...item(planId), id: 'duplicate' })
  assets.push({
    ...item(planId),
    id: 'private',
    content:
      '---\nname: private-plan\ndescription: User only.\ndisable-model-invocation: true\n---\nPRIVATE_PLAN_BODY',
  })
  assets.push({
    ...item(planId),
    id: 'modelonly',
    content:
      '---\nname: model-only\ndescription: Internal skill.\nuser-invocable: false\n---\nMODEL_ONLY_BODY',
  })
  item('device').content = 'CONTEXT_DEVICE_TEST'
  item('product-a').auto = true
  item('product-a').content = 'DEFAULT_LAB'
  Object.assign(item('qa'), { contexts: [], skills: [], content: 'QA {{model}} {{literal}}' })
  const zip = readFileSync(new URL('./cpp-code-review.zip', import.meta.url), 'base64')
  const pkg = unpack(zip)
  assets.push({
    id: 'review',
    name: 'C++ 审查',
    folder: '验收',
    type: 'Skill',
    zip,
    paths: [...pkg.files.keys()],
    content: pkg.content,
  })
  const s = await post('/' + id + '/assets', { revision: 1, assets })
  await post('/' + id + '/publish', { revision: s.revision })
  const cfg = { url: srv.url, token: 'fixture-reader' },
    cache = new Cache(root + '/cache')
  const sources = await (await import('./candidate/presets.js')).registerStudio(ctx)
  const api = studio(ctx, cache, () => cfg, sources)
  const states = new Map()
  const op = async (a, action, fields = {}) => {
    const r = await api.handle({ action, sessionId: a.id, version: states.get(a.id)?.version, ...fields })
    states.set(a.id, r)
    return r
  }
  const choose = async (a, ids = []) => {
    if (!states.has(a.id)) await op(a, 'project', { project: id })
    return op(a, 'select', { ids })
  }
  return {
    cache,
    planId,
    post,
    choose,
    op,
    close: async () => {
      await srv.close()
      cache.db.close()
    },
  }
}
