import { readFileSync, existsSync, writeFileSync, mkdtempSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, isAbsolute } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { assert } from './cache.js'
const here = dirname(fileURLToPath(import.meta.url))
function read(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}
export function compatibleRemoteVersion(version) {
  const m = typeof version === 'string' && /^0\.1\.(\d+)$/.exec(version.trim())
  return !!m && Number(m[1]) >= 20
}
function paths(home) {
  const starts = [
    here,
    home,
    join(home, 'profiles', 'desktop'),
    join(home, 'profiles', 'web'),
    join(home, 'plugins'),
    dirname(process.execPath),
    dirname(resolve(process.argv[1] || '.')),
    process.resourcesPath,
  ].filter(Boolean)
  function locate(env, name, checkVersion, versionLabel, entry, sibling) {
    const paths = [process.env[env], sibling]
    for (const start of starts) {
      const req = createRequire(join(start, 'package.json'))
      for (const p of req.resolve.paths(name) || []) paths.push(join(p, name))
      try {
        let p = dirname(req.resolve(name))
        for (let i = 0; i < 4; i++) {
          paths.push(p)
          p = dirname(p)
        }
      } catch {}
    }
    const match = paths.find(
      (p) =>
        p &&
        isAbsolute(p) &&
        existsSync(join(p, entry)) &&
        checkVersion(read(join(p, 'package.json'))?.version),
    )
    assert(match, '未找到 ' + name + ' ' + versionLabel + '，请将 ' + env + ' 指向该包目录后重启 DSH')
    return match
  }
  return {
    runtime: locate(
      'DSH_TRAINING_DSH',
      '@deepseek-ai/dsh',
      (v) => v === '0.2.2-rc.5',
      '0.2.2-rc.5',
      'lib/profile-boot.js',
    ),
    remote: locate(
      'DSH_TRAINING_REMOTE',
      '@wk4lt/dsh-remote',
      compatibleRemoteVersion,
      '>=0.1.20 (<0.2.0)',
      'lib/index.js',
      join(here, '../dsh-remote'),
    ),
  }
}
function machines(home) {
  const dir = join(home, 'remote-workspaces')
  const list = read(join(dir, 'machines.json'))?.list || []
  const known = read(join(dir, 'known_hosts.json')) || {}
  return list.flatMap(({ id, host, port = 22, username, privateKeyPath }) => {
    const fingerprint = known[host + ':' + port]?.fingerprint
    if (
      !id ||
      !host ||
      !username ||
      !fingerprint ||
      !privateKeyPath ||
      !isAbsolute(privateKeyPath) ||
      !existsSync(privateKeyPath)
    )
      return []
    return [
      {
        id,
        label: username + '@' + host + ':' + port,
        privateKeyPath,
        target: { host, port, username, fingerprint },
      },
    ]
  })
}
async function post({ url, key }, action, body, signal) {
  const r = await fetch(url + '/api/training/node', {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ action, ...body }),
    signal,
  })
  const result = await r.json()
  assert(r.ok, result.error || '请检查训练中心配置')
  return result
}
const allowed = new Set([
  'rw_exec',
  'rw_stat',
  'rw_read_file',
  'rw_write_file',
  'rw_list_dir',
  'rw_edit',
  'rw_append',
  'rw_search',
  'rw_mkdir',
])
// Accept only the server bridge's single-delta protocol. Never pass arbitrary SSE to DSH.
export function safeStream(data, spec) {
  const messages = data.trim().split(/\r?\n/).filter(Boolean)
  assert(messages.length === 3 && messages[2] === 'data: [DONE]', '训练流格式无效')
  const delta = JSON.parse(messages[0].slice(6)).choices[0].delta
  assert(typeof delta.content === 'string', '消息格式错误')
  const clean = { role: 'assistant', content: delta.content }
  if (delta.tool_calls?.length) {
    assert(Array.isArray(delta.tool_calls) && delta.tool_calls.length <= 8, '工具数量超限')
    clean.tool_calls = delta.tool_calls.map((call, index) => {
      const { name, arguments: raw } = call.function
      assert(typeof call.id === 'string' && call.id.length <= 256, '无效调用 ID')
      assert(allowed.has(name) || (spec.skill && name === 'studio_read_resource'), '训练禁止调用此工具')
      const args = JSON.parse(raw)
      if (name === 'rw_exec')
        Object.assign(args, {
          run_in_background: false,
          promoteOnTimeout: false,
          timeoutMs: Math.min(600000, spec.seconds * 1000),
        })
      return {
        id: String(call.id),
        index,
        type: 'function',
        function: { name, arguments: JSON.stringify(args) },
      }
    })
  }
  const id = randomUUID()
  const chunk = (delta, finish_reason) =>
    'data: ' +
    JSON.stringify({
      id,
      created: Math.floor(Date.now() / 1000),
      model: 'trial-model',
      object: 'chat.completion.chunk',
      choices: [{ delta, index: 0, finish_reason }],
    }) +
    '\n\n'
  return chunk(clean, null) + chunk({}, clean.tool_calls ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n'
}
async function execute(node, spec, signal) {
  const { remotePath, seconds, trial } = spec
  assert(
    /^\/(?:[\w.-]+\/)*dsh-gepa-[a-f0-9]{32}$/.test(remotePath) &&
      !remotePath.split('/').some((p) => p === '.' || p === '..'),
    '非独立训练目录',
  )
  assert(Number.isInteger(seconds) && seconds > 0 && seconds <= 86400, '超时参数错误')
  const root = mkdtempSync(join(tmpdir(), 'dsh-trial-'))
  const token = randomUUID()
  const proxy = createServer(async (req, res) => {
    try {
      assert(
        req.headers.authorization === 'Bearer ' + token &&
          req.url === '/v1/chat/completions' &&
          req.method === 'POST',
        '拒绝访问',
      )
      let body = ''
      req.setEncoding('utf8')
      for await (const data of req) {
        body += data
        assert(body.length < 16 * 1024 * 1024, '请求过大')
      }
      const response = await post(node, 'desktopChat', { trial, body }, signal)
      const stream = safeStream(response.stream, spec)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(stream)
    } catch {
      res.writeHead(400)
      res.end('trial stopped')
    }
  })
  let timer, child
  try {
    proxy.listen(0, '127.0.0.1')
    await once(proxy, 'listening')
    signal.throwIfAborted()
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) =>
        /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR|LANG|SYSTEMDRIVE)$/i.test(k),
      ),
    )
    Object.assign(env, {
      DSH_HOME: join(root, 'profile'),
      HOME: root,
      USERPROFILE: root,
      APPDATA: root,
      LOCALAPPDATA: root,
      DSH_TRIAL_TOKEN: token,
      DSH_TELEMETRY_DISABLED: '1',
      ELECTRON_RUN_AS_NODE: '1',
    })
    const input = {
      ...spec,
      ...node.paths,
      root,
      worker: node.worker,
      gateway: 'http://127.0.0.1:' + proxy.address().port + '/v1',
    }
    child = spawn(process.execPath, [join(here, 'training-session.mjs')], {
      cwd: root,
      env,
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    })
    const kill = () => child.kill('SIGKILL')
    signal.addEventListener('abort', kill, { once: true })
    let timeout = false
    timer = setTimeout(() => {
      timeout = true
      kill()
    }, seconds * 1000)
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(input))
    const [code] = await once(child, 'close')
    signal.removeEventListener('abort', kill)
    if (timeout) return { status: 'timeout' }
    if (code === 0 && read(join(root, 'completed.json'))?.reason === 'completed')
      return { status: 'completed' }
    return { status: 'failed', stage: read(join(root, 'failed.json'))?.stage || 'DSH 启动失败' }
  } finally {
    clearTimeout(timer)
    proxy.close()
    proxy.closeAllConnections()
    rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  }
}
export function training(home, current) {
  const file = join(home, 'software-workflow', 'training-node.json')
  let saved = read(file),
    live = null,
    message = '',
    busy = false
  const binding = () => (saved && current()?.url === saved.url ? saved : null)
  function stop() {
    const node = live
    live = null
    message = ''
    if (node) {
      clearTimeout(node.timer)
      node.current?.controller.abort()
      node.controller.abort()
      return post(node, 'desktopStop', {}, AbortSignal.timeout(3000)).catch(() => {})
    }
  }
  async function poll(node) {
    if (live !== node) return
    try {
      const info = await post(
        node,
        'desktopPoll',
        { target: node.target, current: node.current?.trial },
        AbortSignal.any([node.controller.signal, AbortSignal.timeout(9000)]),
      )
      if (live !== node) return
      message = ''
      node.last = Date.now()
      node.job = info.job
      if (node.current && (info.stop || node.current.trial !== info.current)) {
        node.current.controller.abort()
        node.current = null
      }
      if (info.spec && !node.current) {
        const run = { trial: info.spec.trial, controller: new AbortController() }
        node.current = run
        execute(node, info.spec, run.controller.signal)
          .catch((e) => ({ status: 'failed', stage: e.message.slice(0, 100) }))
          .then((result) => {
            run.done = result
          })
      }
      const run = node.current
      if (run?.done) {
        await post(
          node,
          'desktopDone',
          { trial: run.trial, ...run.done },
          AbortSignal.any([node.controller.signal, AbortSignal.timeout(9000)]),
        )
        node.current = null
      }
    } catch (e) {
      if (live === node) {
        message = e.message
        if (Date.now() - node.last > 15000 && node.current) {
          node.current.controller.abort()
          node.current = null
        }
      }
    }
    if (live === node) node.timer = setTimeout(() => poll(node), 1000)
  }
  function status() {
    const n = binding()
    return {
      machines: machines(home).map(({ id, label }) => ({ id, label })),
      url: current()?.url,
      paired: n?.name,
      machine: n?.machine,
      running: !!live,
      job: live?.job,
      active: !!live?.current,
      message,
    }
  }
  async function handle(b) {
    if (b.action === 'trainingStatus') return status()
    assert(!busy, '正在处理训练节点设置')
    busy = true
    try {
      if (b.action === 'trainingStop' || b.action === 'trainingForget') {
        await stop()
        if (b.action === 'trainingForget') {
          rmSync(file, { force: true })
          saved = null
        }
        return status()
      }
      const url = current()?.url
      assert(url && b.url === url && !live && b.confirm === true, '请保存 Studio 设置并确认隔离环境')
      const local = paths(home)
      const m = machines(home).find((x) => x.id === b.machine)
      assert(m, '请选择已验证指纹且使用密钥的 Remote 隔离机')
      if (b.action === 'trainingPair') {
        assert(!binding() && /^[\w-]{32,100}$/.test(b.code), '请填写有效配对码')
        const { key, id, name } = await post(
          { url, key: b.code },
          'desktopPair',
          { target: m.target },
          AbortSignal.timeout(10000),
        )
        assert(current()?.url === url && /^[\w-]{32,100}$/.test(key), '配对失败')
        const value = { key, id, name, url, machine: m.id, target: m.target }
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
        const tmp = file + '.' + randomUUID()
        writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
        renameSync(tmp, file)
        saved = value
      } else assert(b.action === 'trainingStart', '无效操作')
      const n = binding()
      assert(
        n?.machine === m.id && JSON.stringify(n.target) === JSON.stringify(m.target),
        '隔离机信息已变化，请重新配对',
      )
      live = {
        ...n,
        last: Date.now(),
        paths: local,
        worker: { ...m.target, privateKeyPath: m.privateKeyPath },
        controller: new AbortController(),
      }
      poll(live)
      return status()
    } finally {
      busy = false
    }
  }
  return { handle, stop }
}
