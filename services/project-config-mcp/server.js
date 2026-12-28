import { adminAccount, resetAdmin } from './lib/admin.js'
import { studioApi } from './lib/studio.js'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sendJson } from './lib/api.js'

const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL('./public', import.meta.url))
const DEFAULT_DATA_DIR = fileURLToPath(new URL('./data', import.meta.url))
const MAX_BODY_BYTES = 2 * 1024 * 1024

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
}

export async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) {
      const err = new Error(`Request body exceeds ${maxBytes} bytes limit`)
      err.status = 413
      throw err
    }
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) throw new Error('Request body must not be empty')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('JSON 格式错误')
  }
}

async function serveStatic(res, publicDir, pathname) {
  const root = path.resolve(publicDir)
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  const resolved = path.resolve(root, rel)
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  try {
    const data = await readFile(resolved)
    const ext = path.extname(resolved).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    })
    res.end(data)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') {
      res.writeHead(404)
      res.end('Not found')
      return
    }
    res.writeHead(500)
    res.end('Internal server error')
  }
}

export async function createProjectConfigServer({
  host = '0.0.0.0',
  port = 3900,
  dataDir = DEFAULT_DATA_DIR,
  publicDir = DEFAULT_PUBLIC_DIR,
  adminToken = '',
  adminPassword,
  adminSeed,
  readToken = '',
} = {}) {
  const account = await adminAccount(dataDir, adminPassword, adminSeed)
  const studio = studioApi({ dataDir, account, readToken: readToken || adminToken })
  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('X-Frame-Options', 'DENY')
      res.setHeader('Referrer-Policy', 'no-referrer')
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
      if (['/studio', '/studio/', '/studio/index.html', '/index.html'].includes(url.pathname)) {
        res.writeHead(308, { Location: '/' })
        res.end()
        return
      }
      if (url.pathname === '/api/health')
        return sendJson(res, 200, {
          ok: true,
          api: 2,
          authRequired: true,
          readAuthRequired: !!(readToken || adminToken),
        })
      if (url.pathname.startsWith('/api/')) return await studio(req, res, url.pathname, readJsonBody)
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end()
        return
      }
      await serveStatic(res, publicDir, url.pathname)
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Internal server error' }))
      }
    }
  })

  server.once('close', studio.close)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.removeListener('error', reject)
      resolve()
    })
  })

  const addr = server.address()
  const displayHost = addr.address === '0.0.0.0' || addr.address === '::' ? '127.0.0.1' : addr.address
  const baseUrl = `http://${displayHost}:${addr.port}`

  return {
    server,
    dataDir,
    adminConfigured: account.configured,
    port: addr.port,
    url: baseUrl,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  }
}

function parseCliArgs(argv) {
  const options = {
    host: process.env.HOST || undefined,
    port: Number(process.env.PORT ?? 3900),
    dataDir: process.env.DATA_DIR || DEFAULT_DATA_DIR,
    adminToken: process.env.ADMIN_TOKEN || '',
    adminPassword: process.env.STUDIO_ADMIN_PASSWORD,
    adminSeed: fileURLToPath(new URL('./initial-admin.json', import.meta.url)),
    readToken: process.env.READ_TOKEN || process.env.MCP_TOKEN || '',
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--host' && argv[i + 1]) options.host = argv[++i]
    else if (arg === '--port' && argv[i + 1]) options.port = Number(argv[++i])
    else if (arg === '--data-dir' && argv[i + 1]) options.dataDir = argv[++i]
    else if (arg === '--admin-token' && argv[i + 1]) options.adminToken = argv[++i]
    else if ((arg === '--read-token' || arg === '--mcp-token') && argv[i + 1]) options.readToken = argv[++i]
  }
  return options
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseCliArgs(process.argv.slice(2))
  if (process.argv.slice(2).includes('--reset-admin')) {
    const password = await resetAdmin(options.dataDir)
    console.log('admin · 新密码（仅显示一次） ' + password)
    process.exit(0)
  }
  const instance = await createProjectConfigServer(options)
  if (!instance.adminConfigured)
    console.warn('管理端已锁定。请停止服务后在同一数据目录执行 node server.js --reset-admin，再启动服务。')
  const bound = instance.server.address()
  console.log(`DSH Studio listening on ${bound.address}:${bound.port}`)
  if (bound.address === '0.0.0.0' || bound.address === '::') {
    if (!options.readToken && !options.adminToken)
      console.warn('Warning: published assets are readable without a READ_TOKEN.')
  }
  console.log(`  Studio:  ${instance.url}/`)
  console.log(`  Storage: ${instance.dataDir}`)
  const shutdown = () =>
    instance.close().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
