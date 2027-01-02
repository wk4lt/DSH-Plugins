import { readFileSync, mkdirSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { assert, download } from './cache.js'
export function mcpEndpoint(value) {
  assert(
    typeof value === 'string' && /^https?:\/\//i.test(value) && !/[?#\s\\]/.test(value),
    '请填写完整的 HTTP(S) MCP 地址，不含参数或片段',
  )
  const u = new URL(value)
  assert(!u.username && !u.password, 'MCP 地址不能包含凭据')
  return u.href
}
function tokens(file) {
  try {
    const values = JSON.parse(readFileSync(file, 'utf8'))
    if (!values || Array.isArray(values) || typeof values !== 'object') throw Error()
    return values
  } catch (e) {
    if (e.code === 'ENOENT') return {}
    throw Error('本机 MCP 凭据文件无效')
  }
}
function bearer(token) {
  assert(typeof token === 'string' && /^[\x21-\x7E]+$/.test(token), '本机 MCP 凭据无效')
  return token
}
export function mcpHeaders(url, home = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  const token = tokens(join(home, 'software-workflow', 'mcp-tokens.json'))[mcpEndpoint(url)]
  return token === undefined ? {} : { Authorization: 'Bearer ' + bearer(token) }
}
export function settings(home) {
  function save(file, value) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const tmp = file + randomUUID()
    try {
      writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
      renameSync(tmp, file)
    } finally {
      rmSync(tmp, { force: true })
    }
  }
  const dir = join(home, 'software-workflow'),
    file = join(dir, 'studio.json'),
    legacy = join(dir, 'project-mcp.json')
  let config = { enabled: false, url: 'http://127.0.0.1:3900', token: '' }
  function normalized({ url, token, enabled }) {
    const u = new URL(url)
    assert(
      ['https:', 'http:'].includes(u.protocol) &&
        !u.username &&
        !u.password &&
        u.pathname === '/' &&
        !u.search &&
        !u.hash,
      '请填服务根地址',
    )
    assert(typeof token === 'string' && !/[\r\n]/.test(token), '密钥无效')
    return { url: u.origin, enabled: enabled === true, token: token.trim() }
  }
  if (existsSync(file)) config = normalized(JSON.parse(readFileSync(file)))
  else if (existsSync(legacy)) {
    try {
      const { host, port, protocol, token } = JSON.parse(readFileSync(legacy))
      if (host)
        config = normalized({
          url: protocol + '://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + port,
          token: token || '',
          enabled: false,
        })
    } catch {}
  }
  const tokenFile = () => join(dir, 'mcp-tokens.json')
  const savedMcpUrls = () => {
    try {
      return Object.keys(tokens(tokenFile())).sort()
    } catch {
      return []
    }
  }
  const info = () => ({ url: config.url, enabled: config.enabled, saved: !!config.token, mcpUrls: savedMcpUrls() })
  return {
    current: () => (config.enabled ? config : null),
    async handle({ action, url, enabled, token, clear }) {
      if (action === 'mcpCredential') {
        const target = tokenFile()
        if (!url && clear !== true && !token) return { urls: savedMcpUrls() }
        const key = mcpEndpoint(url)
        const values = tokens(target)
        if (clear === true) delete values[key]
        else values[key] = bearer(token)
        save(target, values)
        return { saved: clear !== true, urls: Object.keys(values).sort() }
      }
      if (action === 'settings') return info()
      const next = normalized({
        url,
        enabled,
        token: clear ? '' : token || (new URL(url).origin === config.url ? config.token : ''),
      })
      if (action === 'test') {
        const { projects } = JSON.parse(await download(next, ''))
        assert(Array.isArray(projects), '未知服务')
        return { count: projects.length }
      }
      assert(action === 'save', '未知操作')
      save(file, next)
      config = next
      return info()
    },
  }
}
