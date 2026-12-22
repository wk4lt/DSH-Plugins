import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { atomic, check, read } from './releases.js'
import { sendJson } from './api.js'

const derive = promisify(scrypt)
const lifetime = 8 * 60 * 60
const cookieName = 'studio_admin'
const file = (dir) => join(dir, 'studio-admin.json')

function hash(password, salt) {
  return derive(password, Buffer.from(salt, 'hex'), 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 })
}

export async function passwordRecord(password) {
  check(
    typeof password === 'string' && password.trim().length >= 12 && password.length <= 256,
    '密码应为 12 至 256 个字符',
  )
  const salt = randomBytes(16).toString('hex')
  return { version: 1, salt, digest: (await hash(password, salt)).toString('hex') }
}

export async function resetAdmin(dataDir) {
  const password = randomBytes(18).toString('base64url')
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  atomic(file(dataDir), JSON.stringify(await passwordRecord(password)))
  return password
}

// A private installer may supply a verifier outside public/. Only seed a new
// account. Reinstalling with the same data directory never resets a password.
export async function adminAccount(dataDir, initialPassword, seed) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  let record = read(file(dataDir), null)
  if (record === null) {
    const initial = initialPassword ? await passwordRecord(initialPassword) : seed && read(seed, null)
    if (initial) {
      writeFileSync(file(dataDir), JSON.stringify(initial), { flag: 'wx', mode: 0o600 })
      record = initial
    }
  }
  if (record)
    check(
      record.version === 1 && /^[0-9a-f]{32}$/.test(record.salt) && /^[0-9a-f]{64}$/.test(record.digest),
      '管理员凭据文件损坏，请检查数据目录',
    )
  const sessions = new Map(),
    attempts = new Map()
  let busy = false

  function session(req) {
    const id = req.headers.cookie
      ?.split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1)
    return sessions.get(id) > Date.now() ? id : undefined
  }
  function setCookie(req, res, id = '') {
    const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https'
    res.setHeader(
      'Set-Cookie',
      cookieName +
        '=' +
        id +
        '; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=' +
        (id ? lifetime : 0) +
        (secure ? '; Secure' : ''),
    )
  }
  async function verify(req, res, path, body) {
    const origin = req.headers.origin
    if (origin) check(URL.canParse(origin) && new URL(origin).host === req.headers.host, '来源不匹配', 403)
    check(!['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']), '来源不匹配', 403)
    const id = session(req)
    if (path === '/api/admin/session' && req.method === 'GET') {
      sendJson(res, 200, { configured: !!record, user: id ? 'admin' : null })
      return false
    }
    const login = path === '/api/admin/login'
    check(login || id, '请先登录管理员账号', 401)
    if (!login && path !== '/api/admin/logout' && path !== '/api/admin/password') return true
    check(req.method === 'POST', '请使用 POST', 405)
    check(req.headers['content-type']?.split(';')[0].trim() === 'application/json', '需要 JSON', 415)
    if (path === '/api/admin/logout') {
      sessions.delete(id)
      setCookie(req, res)
      sendJson(res, 200, { ok: true })
      return false
    }
    check(record, '管理员尚未初始化，请在服务器本机设置密码', 403)
    const input = await body(req, 4096)
    const addr = req.socket.remoteAddress,
      now = Date.now()
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key)
    const failures = attempts.get(addr) || { count: 0, until: now + 60000 }
    check(failures.count < 5, '尝试次数过多，请稍后再试', 429)
    check(!busy, '正在验证管理员凭据，请稍后重试', 429)
    busy = true
    try {
      const pw = input?.password
      const ok =
        typeof pw === 'string' &&
        pw.length <= 256 &&
        timingSafeEqual(await hash(pw, record.salt), Buffer.from(record.digest, 'hex'))
      if (!ok || (login && input.username !== 'admin')) {
        failures.count++
        attempts.set(addr, failures)
        check(false, login ? '账号或密码错误' : '当前密码错误', login ? 401 : 400)
      }
      attempts.delete(addr)
      if (login) {
        for (const [key, until] of sessions) if (until <= now) sessions.delete(key)
        sessions.delete(id)
        const token = randomBytes(32).toString('hex')
        sessions.set(token, Date.now() + lifetime * 1000)
        setCookie(req, res, token)
      } else {
        check(input.newPassword !== pw, '新密码不能与当前密码相同')
        const next = await passwordRecord(input.newPassword)
        check(session(req), '请重新登录', 401)
        atomic(file(dataDir), JSON.stringify(next))
        record = next
        sessions.clear()
        setCookie(req, res)
      }
      sendJson(res, 200, { ok: true })
      return false
    } finally {
      busy = false
    }
  }
  return { verify, session, configured: !!record }
}
