import { readFileSync, mkdirSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { assert, download } from './cache.js'
export function settings(home) {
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
  const info = () => ({ url: config.url, enabled: config.enabled, saved: !!config.token })
  return {
    current: () => (config.enabled ? config : null),
    async handle({ action, url, enabled, token, clear }) {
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
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const tmp = file + randomUUID()
      try {
        writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
        renameSync(tmp, file)
      } finally {
        rmSync(tmp, { force: true })
      }
      config = next
      return info()
    },
  }
}
