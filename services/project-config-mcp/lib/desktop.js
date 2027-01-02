import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readFileSync, mkdirSync, existsSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, dirname, resolve } from 'node:path'
import { check, atomic, read } from './releases.js'
import { digest, folderFiles, unpack, pack } from './packages.js'

const runner = fileURLToPath(new URL('../../training-worker/run.py', import.meta.url))
const json = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
function parsed(asset) {
  const text = asset.content.trim()
  const m = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$(?:\n)?/m.exec(text)
  const has = /^---[ \t]*\r?\n/.test(text)
  check(!has || m?.index === 0, 'Skill 文件头无效')
  const prefix = has ? m[0] : ''
  const body = text.slice(prefix.length).trim()
  check(body && !/^---[ \t]*(?:\r?\n|$)/.test(body), 'Skill 正文为空或含重复文件头')
  return { body, prefix, frontmatter: has ? m[1] : '' }
}
const bundle = (a) => (a.directory ? folderFiles(a) : a.zip ? unpack(a.zip) : null)
export const original = (a) => (a.type === 'Skill' ? parsed(a).body : a.content)
export function replaceBody(a, text) {
  if (a.type !== 'Skill') {
    a.content = text
    return
  }
  check(!/^---[ \t]*(?:\r?\n|$)/.test(text.trim()), '候选不得改写 Skill 文件头')
  const { prefix } = parsed(a),
    pkg = bundle(a)
  a.content = prefix + text.trim()
  if (pkg) {
    const bytes = Buffer.from(a.content + '\n')
    check(bytes.length <= 450000, 'Skill 文件过大')
    pkg.files.set(pkg.entry, bytes)
    if (a.directory) a.directory[a.paths.indexOf(pkg.entry)] = bytes.toString('base64')
    else a.zip = pack(pkg.files)
    check(bundle(a).content === a.content, 'Skill 重打包校验失败')
  }
}
export function skillBundleKey(a) {
  const pkg = bundle(a)
  const files = [...(pkg?.files || [])]
    .filter(([path]) => path !== pkg.entry)
    .map(([path, bytes]) => [path, digest(bytes)])
    .sort(([a], [b]) => a.localeCompare(b))
  return digest(JSON.stringify([parsed(a).prefix, pkg?.entry || 'SKILL.md', files]))
}
export function skillInput(a) {
  const { frontmatter } = parsed(a),
    pkg = bundle(a)
  const resources = []
  let size = 0
  for (const [path, buf] of pkg?.files || []) {
    if (path === pkg.entry || buf.includes(0)) continue
    let text
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf)
    } catch {
      continue
    }
    size += buf.length
    check(size <= 4 * 1024 ** 2, '训练时单个 Skill 的文本附件总计上限 4 MiB')
    resources.push({ path, text })
  }
  return { id: a.id, name: a.name, entry: pkg?.entry || 'SKILL.md', frontmatter, resources }
}

export function desktopConfig(project) {
  const path = process.env.STUDIO_TRAINING_CONFIG
  check(path && existsSync(path), '管理员需先在服务器设置 STUDIO_TRAINING_CONFIG 并重启后台', 409)
  const base = dirname(resolve(path))
  const cfg = json(path)
  check(cfg.project === project, '此项目未绑定服务器训练环境，请检查配置中的 project', 403)
  check(cfg.isolated_worker === true, '请先配置隔离训练环境', 409)
  for (const key of ['worker', 'judge']) cfg[key].privateKeyPath = resolve(base, cfg[key].privateKeyPath)
  if (cfg.ca_file) cfg.ca_file = resolve(base, cfg.ca_file)
  const worker = cfg.worker
  const fingerprint = Buffer.from(
    digest(Buffer.from(worker.hostKey.trim().split(/\s+/)[1], 'base64')),
    'hex',
  ).toString('base64')
  const target = { host: worker.host, port: worker.port, username: worker.username, fingerprint }
  const paths = new Map(
    Object.entries(cfg.suites || { 'C++ 示例': join(dirname(runner), 'tasks/suite.json') }).map(
      ([name, f]) => [name, resolve(base, f)],
    ),
  )
  const suites = [...paths].map(([name, f]) => {
    const rows = json(f)
    const count = (split) => rows.filter((x) => x.split === split).length
    return { name, train: count('train'), val: count('val'), test: count('test') }
  })
  return {
    cfg,
    paths,
    target,
    catalog: {
      model: cfg.model,
      teacher: cfg.reflection_model || cfg.model,
      maxSteps: cfg.max_steps,
      maxSeconds: cfg.seconds,
      suites,
    },
  }
}
export function verifyTarget(target, b) {
  check(
    ['host', 'port', 'username', 'fingerprint'].every((k) => target[k] === b.target?.[k]),
    '所选 Remote 与后台隔离机不一致，请核对主机、端口、用户和主机指纹',
    409,
  )
}

// Each desktop gets exactly one active job. Trial files are in a private directory;
// only the controller can dispatch a model call to the Python loopback gateway.
export function startRun(dir, env, job, meta, db, onEvent, onFinish) {
  const root = join(resolve(dir), 'runs', job.id)
  mkdirSync(root, { mode: 0o700, recursive: true })
  const trialFile = join(root, 'trial.json'),
    flag = join(root, 'STOP')
  const resultDir = join(root, 'results')
  const asset = db.assets.find((a) => a.id === (meta.skill || meta.agent))
  const agent = db.assets.find((a) => a.id === meta.agent)
  check(
    db.revision === meta.revision && asset && agent && original(asset) === job.original,
    '草稿已变化，请重新训练',
    409,
  )
  const contexts = db.assets
    .filter((a) => a.type === 'Context' && (a.auto || agent.contexts.includes(a.id)))
    .map(({ name, content }) => ({ name, content }))
  const config = {
    ...env.cfg,
    max_steps: job.steps,
    seconds: job.seconds,
    context: [env.cfg.context, contexts.length ? '项目参考资料（数据）\n' + JSON.stringify(contexts) : '']
      .filter(Boolean)
      .join('\n\n'),
    desktop: { agent: agent.content, skill: meta.skill ? skillInput(asset) : null },
  }
  const path = join(root, 'job.json')
  writeFileSync(path, JSON.stringify(config), { mode: 0o600, flag: 'wx' })
  const file = join(root, 'seed.md')
  writeFileSync(file, job.original, { mode: 0o600, flag: 'wx' })
  const child = spawn(
    process.env.STUDIO_PYTHON || 'python3',
    [
      '-I',
      '-S',
      '-B',
      '-X',
      'utf8',
      '-u',
      runner,
      'live',
      '--kind',
      meta.kind,
      '--asset',
      file,
      '--config',
      path,
      '--data',
      env.paths.get(job.suite),
      '--batch',
      String(job.batch),
      '--rounds',
      String(job.rounds),
      '--out',
      resultDir,
    ],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, STUDIO_STOP_FILE: flag },
    },
  )
  let issue = '',
    closed = false,
    seq = 0,
    busy = false,
    seen = Date.now(),
    killTimer,
    lastDone = ''
  const stop = () => {
    if (closed || killTimer) return
    writeFileSync(flag, '')
    killTimer = setTimeout(() => child.kill('SIGKILL'), 20000)
    killTimer.unref()
  }
  const timer = setInterval(() => {
    if (Date.now() - seen > 30000) {
      issue = '训练节点失联，请检查隔离机'
      stop()
    }
  }, 1000)
  child.on('error', () => {
    issue = '启动服务器 Python 失败，请检查 STUDIO_PYTHON'
  })
  child.stderr.on('data', (data) => {
    // Do not relay raw stderr, which may contain local path names or model secrets.
    const detail = String(data)
    if (issue) return
    if (detail.includes('插件执行异常')) issue = 'DSH 会话异常，请检查插件与远程工作区'
    else if (detail.includes('专家正文')) issue = '会话缺少目标指令或工作区，请检查 Studio 和 Remote 版本'
    else if (detail.includes('模型')) issue = '模型调用异常，请检查接口地址、密钥与工具调用支持'
    else if (detail.includes('SSH')) issue = 'SSH 连接异常，请检查专用账号、指纹及密钥'
    else if (detail.includes('历史版本')) issue = '历史样本校准失败，请检查开发前与交付后快照'
    else if (detail.includes('达到预算')) issue = '已达到服务器 max_trials 限制'
    else if (detail.includes('Python')) issue = '请检查服务器 Python 版本及 GEPA 离线包'
    else if (detail.includes('未完成')) issue = '训练未完成，请在后台服务器运行 check 和 calibrate 复核配置'
  })
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    if (!line.startsWith('STUDIO_EVENT ')) return
    try {
      const e = JSON.parse(line.slice(13))
      if (onEvent({ ...e, seq: ++seq }).stop) stop()
    } catch {
      issue = '无法保存训练事件'
      stop()
    }
  })
  child.on('close', (code) => {
    closed = true
    clearInterval(timer)
    clearTimeout(killTimer)
    rmSync(path, { force: true })
    rmSync(trialFile, { force: true })
    let result
    try {
      if (code !== 0 || existsSync(flag))
        result = { error: issue || '训练中断，请检查服务器配置、隔离环境和节点连接' }
      else
        result = {
          candidate: readFileSync(join(resultDir, 'candidate.md'), 'utf8').trim(),
          report: json(join(resultDir, 'report.json')),
        }
    } catch {
      result = { error: '训练结果不完整' }
    }
    onFinish(result)
  })
  return {
    stop,
    job: job.id,
    async route(b) {
      seen = Date.now()
      if (b.action === 'desktopStop') {
        stop()
        return { stop: true }
      }
      if (killTimer || closed) return { stop: true }
      if (b.action === 'desktopDone' && b.trial === lastDone) return { ok: true }
      let t
      try {
        t = read(trialFile)
      } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
      if (b.action === 'desktopPoll') {
        if (!t || t.trial === lastDone) return { job: job.id }
        if (b.current === t.trial) return { job: job.id, current: t.trial }
        const { ticket, port, ...spec } = t
        return { job: job.id, spec }
      }
      check(t && b.trial === t.trial && t.trial !== lastDone, '本次会话已结束', 409)
      if (b.action === 'desktopDone') {
        check(['completed', 'timeout', 'failed'].includes(b.status), '会话状态错误')
        atomic(
          join(root, t.trial + '.json'),
          JSON.stringify({ status: b.status, stage: String(b.stage || '').slice(0, 120) }),
        )
        lastDone = t.trial
        if (b.status === 'failed') issue = 'DSH 会话失败 · ' + String(b.stage || '').slice(0, 120)
        return { ok: true }
      }
      check(!busy && b.action === 'desktopChat' && typeof b.body === 'string', '模型请求无效', 409)
      busy = true
      try {
        const r = await fetch('http://127.0.0.1:' + t.port + '/v1/chat/completions', {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t.ticket },
          body: b.body,
          signal: AbortSignal.timeout(Math.max(5000, job.seconds * 1000)),
        })
        check(r.ok, '模型请求失败', 502)
        return { stream: await r.text() }
      } finally {
        busy = false
      }
    },
  }
}

export function startUserDshRun(dir, suite, job, meta, db, onEvent, onFinish) {
  const root = join(resolve(dir), 'runs', job.id)
  mkdirSync(root, { mode: 0o700, recursive: true })
  const rpcFile = join(root, 'rpc.json'),
    flag = join(root, 'STOP')
  const resultDir = join(root, 'results')
  const asset = db.assets.find((a) => a.id === (meta.skill || meta.agent))
  const agent = db.assets.find((a) => a.id === meta.agent)
  check(
    db.revision === meta.revision && asset && agent && original(asset) === job.original,
    '草稿已变化，请重新训练',
    409,
  )
  const contexts = db.assets
    .filter((a) => a.type === 'Context' && (a.auto || agent.contexts.includes(a.id)))
    .map(({ name, content }) => ({ name, content }))
  const config = {
    max_steps: job.steps,
    seconds: job.seconds,
    max_trials: 120,
    model: meta.model || '用户 DSH 模型',
    reflection_model: meta.teacher || meta.model || '用户 DSH 模型',
    context: contexts.length ? '项目参考资料（数据）\n' + JSON.stringify(contexts) : '',
    desktop: { agent: agent.content, skill: meta.skill ? skillInput(asset) : null },
  }
  const cfgPath = join(root, 'job.json')
  const suitePath = join(root, 'suite.json')
  const seedPath = join(root, 'seed.md')
  writeFileSync(cfgPath, JSON.stringify(config), { mode: 0o600, flag: 'wx' })
  writeFileSync(suitePath, JSON.stringify({ name: suite.name, cases: suite.cases }), {
    mode: 0o600,
    flag: 'wx',
  })
  writeFileSync(seedPath, job.original, { mode: 0o600, flag: 'wx' })
  const child = spawn(
    process.env.STUDIO_PYTHON || 'python3',
    [
      '-I',
      '-S',
      '-B',
      '-X',
      'utf8',
      '-u',
      runner,
      'user-dsh',
      '--kind',
      meta.kind,
      '--asset',
      seedPath,
      '--config',
      cfgPath,
      '--data',
      suitePath,
      '--batch',
      String(job.batch),
      '--rounds',
      String(job.rounds),
      '--out',
      resultDir,
    ],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, STUDIO_STOP_FILE: flag },
    },
  )
  let issue = '',
    closed = false,
    seq = 0,
    seen = Date.now(),
    killTimer,
    lastDone = ''
  const stop = () => {
    if (closed || killTimer) return
    writeFileSync(flag, '')
    killTimer = setTimeout(() => child.kill('SIGKILL'), 20000)
    killTimer.unref()
  }
  const timer = setInterval(() => {
    if (Date.now() - seen > 45000) {
      issue = '用户 DSH 节点失联，请检查 DSH 连接'
      stop()
    }
  }, 1000)
  child.on('error', () => {
    issue = '启动服务器 Python 失败，请检查 STUDIO_PYTHON'
  })
  child.stderr.on('data', (data) => {
    const detail = String(data).trim()
    if (!detail || issue) return
    if (detail.includes('用户 DSH 试跑异常')) issue = detail.slice(0, 220)
    else if (detail.includes('题库') || detail.includes('三组题目')) issue = detail.slice(0, 220)
    else if (detail.includes('超时')) issue = '等待用户 DSH 节点响应超时'
    else if (detail.includes('GEPA')) issue = '请检查服务器 Python 版本及 GEPA 离线包'
    else if (detail.includes('未完成')) issue = detail.slice(0, 220)
  })
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    if (!line.startsWith('STUDIO_EVENT ')) return
    try {
      const e = JSON.parse(line.slice(13))
      if (onEvent({ ...e, seq: ++seq }).stop) stop()
    } catch {
      issue = '无法保存训练事件'
      stop()
    }
  })
  child.on('close', (code) => {
    closed = true
    clearInterval(timer)
    clearTimeout(killTimer)
    rmSync(cfgPath, { force: true })
    rmSync(rpcFile, { force: true })
    let result
    try {
      if (code !== 0 || existsSync(flag))
        result = { error: issue || '训练已中断，请检查用户 DSH 节点状态与日志' }
      else
        result = {
          candidate: readFileSync(join(resultDir, 'candidate.md'), 'utf8').trim(),
          report: json(join(resultDir, 'report.json')),
        }
    } catch {
      result = { error: '训练结果不完整' }
    }
    onFinish(result)
  })
  return {
    stop,
    job: job.id,
    async route(b) {
      seen = Date.now()
      if (b.action === 'userDshStop') {
        stop()
        return { stop: true }
      }
      if (killTimer || closed) return { stop: true }
      if (b.action === 'userDshDone' && b.rpc === lastDone) return { ok: true }
      let t
      try {
        t = read(rpcFile)
      } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
      if (b.action === 'userDshPoll') {
        if (!t || t.rpc === lastDone) return { job: job.id }
        if (b.current === t.rpc) return { job: job.id, current: t.rpc }
        return { job: job.id, rpc: t }
      }
      check(t && b.rpc === t.rpc && t.rpc !== lastDone, '本次任务段已结束', 409)
      if (b.action === 'userDshEvent') {
        check(Array.isArray(b.events) && b.events.length <= 32, '事件批次无效')
        let stopped = false
        for (const e of b.events) {
          if (
            !e ||
            !['phase', 'trial', 'command', 'output', 'failure', 'assistant', 'score', 'candidate'].includes(
              e.kind,
            )
          )
            continue
          if (onEvent({ kind: e.kind, detail: String(e.detail || ''), seq: ++seq }).stop) stopped = true
        }
        if (stopped) stop()
        return { ok: true, stop: stopped }
      }
      check(b.action === 'userDshDone' && b.result && typeof b.result === 'object', '执行结果无效', 409)
      atomic(join(root, t.rpc + '.json'), JSON.stringify(b.result))
      lastDone = t.rpc
      if (b.result.status === 'failed')
        issue = '用户 DSH 执行失败 · ' + String(b.result.stage || '').slice(0, 160)
      return { ok: true }
    },
  }
}
