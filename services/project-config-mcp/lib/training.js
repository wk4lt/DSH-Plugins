// Studio is the coordinator. It never runs model-generated commands.
import {
  desktopConfig,
  verifyTarget,
  startRun,
  startUserDshRun,
  original,
  replaceBody,
  skillBundleKey,
} from './desktop.js'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { digest } from './packages.js'
import { check, read } from './releases.js'
import { sendJson } from './api.js'

const secret = () => randomBytes(32).toString('base64url')
const ttl = 60_000
function clean(s, n = 100) {
  check(typeof s === 'string' && s.trim() && s.length <= n && !/[\r\n\0]/.test(s), '名称或参数无效')
  return s.trim()
}
function integer(n, max, min = 1) {
  check(Number.isSafeInteger(n) && n >= min && n <= max, '训练参数超出范围')
  return n
}
function redact(value) {
  return String(value ?? '')
    .slice(0, 16000)
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, '[私钥已隐藏]')
    .replace(
      /(bearer\s+|(?:token|password|passwd|api[_-]?key|secret)["']?\s*[:=]\s*["']?|--password\s+)[^\s"',}]+/gi,
      '$1***',
    )
    .replace(/(https?:\/\/[^\s/:@]+:)[^\s@]+@/gi, '$1***@')
    .slice(0, 8000)
}
function score(x) {
  check(Number.isFinite(x) && x >= 0 && x <= 1, '评测分数无效')
  return x
}
function report(r) {
  check(r && Array.isArray(r.test) && r.test.length > 0 && r.test.length <= 5000, '缺少留出任务')
  const rows = r.test.map((t) => ({ id: clean(t.id, 180), before: score(t.before), after: score(t.after) }))
  const avg = (k) => rows.reduce((a, v) => a + v[k], 0) / rows.length
  return {
    before: avg('before'),
    after: avg('after'),
    valBefore: score(r.validation[0]),
    valAfter: score(r.validation[r.selected]),
    test: rows,
    proposals: integer(r.proposals, 1000, 0),
    evaluations: integer(r.evaluations, 100000),
    dataset: r.dataset_sha256?.slice(0, 64),
  }
}
function validateSuite(input) {
  check(input && typeof input === 'object', '题库数据无效')
  const name = clean(input.name, 100)
  const description = String(input.description || '').trim().slice(0, 500)
  check(Array.isArray(input.cases) && input.cases.length > 0 && input.cases.length <= 200, '题库须包含 1–200 道题')
  const counts = { train: 0, val: 0, test: 0 }
  const ids = new Set(),
    groups = new Map(),
    questions = new Set()
  const cases = input.cases.map((raw, i) => {
    check(raw && typeof raw === 'object', `第 ${i + 1} 题格式无效`)
    const id = clean(raw.id, 120)
    check(/^[A-Za-z0-9_.-]+$/.test(id) && !ids.has(id), `第 ${i + 1} 题 ID 重复或含非法字符`)
    const split = clean(raw.split, 10)
    check(split in counts, `题目 ${id} 分组须为 train / val / test`)
    const group = clean(raw.group || id, 120)
    if (groups.has(group)) check(groups.get(group) === split, `题目 ${id} 同组 ${group} 不能跨集合`)
    else groups.set(group, split)
    const task = String(raw.task || '').trim()
    check(task && task.length <= 16000, `题目 ${id} 内容不能为空且最多 16000 字`)
    const qKey = task.replace(/\s+/g, '').toLowerCase()
    check(!questions.has(qKey), `题目 ${id} 与其他题目内容重复`)
    const rubric = String(raw.rubric || '').trim().slice(0, 16000)
    const reference = String(raw.reference || '').trim().slice(0, 32000)
    const verify_cmd = String(raw.verify_cmd || '').trim().slice(0, 4000)
    const verify_gate = !!raw.verify_gate
    check(rubric || verify_cmd, `题目 ${id} 须至少填写评分标准 (rubric) 或验收命令 (verify_cmd)`)
    ids.add(id)
    questions.add(qKey)
    counts[split]++
    return { id, split, group, task, rubric, reference, verify_cmd, verify_gate }
  })
  check(counts.train > 0 && counts.val > 0 && counts.test > 0, 'train、val、test 三组均须至少有 1 道题')
  return { name, description, cases, ...counts }
}
const sampleSuiteData = () => ({
  name: 'SW 工作区设计与编码示例',
  description: '读取用户目录及 ~/SW 参考代码，在临时目录产出设计文档与新代码，按 Rubric + 编译检查混合评分',
  cases: [
    {
      id: 'sw-design-train',
      split: 'train',
      group: 'design',
      task: '检查用户目录下的现有项目结构（如 ~/SW），在当前临时工作目录编写一份模块改造设计文档 design.md，明确输入输出接口、关键数据结构、异常边界和验证步骤。',
      rubric:
        '1. 准确结合用户目录中的真实代码/目录结构（0.35分）；2. design.md 结构清晰，包含接口定义与边界/异常处理（0.40分）；3. 验证方案可执行且未修改临时目录以外的文件（0.25分）。',
      reference: '',
      verify_cmd: 'test -s design.md',
      verify_gate: false,
    },
    {
      id: 'sw-code-val',
      split: 'val',
      group: 'codegen',
      task: '结合用户目录中的代码风格，在当前临时工作目录编写一个独立的工具脚本或小型示例源码及说明文档 solution.md，说明如何调用已有环境变量进行构建或验证。',
      rubric:
        '1. solution.md 清晰说明环境依赖与构建步骤（0.40分）；2. 生成的代码/脚本语法正确、注释清晰且符合工程规范（0.40分）；3. 严格仅在临时目录写入（0.20分）。',
      reference: '',
      verify_cmd: 'test -s solution.md',
      verify_gate: false,
    },
    {
      id: 'sw-review-test',
      split: 'test',
      group: 'review',
      task: '浏览用户目录下的主要模块，在当前临时工作目录输出一份风险排查报告 review.md，列出至少 3 个可验证的潜在风险点及具体修复建议。',
      rubric:
        '1. 每个风险点都给出真实文件路径或明确依据（0.40分）；2. 风险定性准确、不编造不存在的代码（0.35分）；3. 修复建议具体可落地（0.25分）。',
      reference: '',
      verify_cmd: 'test -s review.md',
      verify_gate: false,
    },
  ],
})
export function trainingApi(dataDir, project, account) {
  const dir = join(dataDir, 'training')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const sql = new DatabaseSync(join(dir, 'studio.db'))
  sql.exec(`
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS nodes (id TEXT PRIMARY KEY, project TEXT, name TEXT, hash TEXT, expires INTEGER, seen INTEGER, catalog TEXT);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, project TEXT, node TEXT, state TEXT, created INTEGER, touched INTEGER, lease TEXT, meta TEXT, original TEXT, candidate TEXT, report TEXT, result INTEGER, reason TEXT);
    CREATE TABLE IF NOT EXISTS desktops (node TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS user_dsh_nodes (node TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS suites (id TEXT PRIMARY KEY, project TEXT, name TEXT, description TEXT, cases TEXT, updated INTEGER);
    CREATE INDEX IF NOT EXISTS scope ON jobs(project,created);
    CREATE INDEX IF NOT EXISTS suite_scope ON suites(project,updated);
    CREATE TABLE IF NOT EXISTS events (job TEXT, seq INTEGER, kind TEXT, stamp INTEGER, detail TEXT, PRIMARY KEY(job,seq));
  `)
  const run = (s, ...a) => sql.prepare(s).run(...a)
  const one = (s, ...a) => sql.prepare(s).get(...a)
  const all = (s, ...a) => sql.prepare(s).all(...a)
  const projectSuites = (pid) =>
    all('SELECT id,name,description,cases,updated FROM suites WHERE project=? ORDER BY updated DESC', pid).map(
      (row) => {
        const cases = JSON.parse(row.cases)
        const count = (split) => cases.filter((c) => c.split === split).length
        return {
          id: row.id,
          name: row.name,
          description: row.description,
          train: count('train'),
          val: count('val'),
          test: count('test'),
          cases,
          updated: row.updated,
        }
      },
    )
  function expire() {
    const time = Date.now()
    run('DELETE FROM nodes WHERE seen=0 AND expires<?', time)
    run(
      "UPDATE jobs SET state=CASE WHEN state='stopping' THEN 'cancelled' ELSE 'failed' END,reason='执行端失联，请检查远端工作区' WHERE state IN ('running','stopping') AND touched<?",
      time - ttl,
    )
    run(
      "UPDATE jobs SET state='failed',reason='等待执行端超时' WHERE state='queued' AND created<?",
      time - 3600000,
    )
  }
  const active = new Map()
  let closing = false
  function updateNode(n, b, desktop, userDsh = false) {
    if (!userDsh) {
      check(Array.isArray(b.suites) && b.suites.length > 0 && b.suites.length <= 100, '请配置数据集')
    }
    const rawSuites = Array.isArray(b.suites) ? b.suites : []
    const suites = rawSuites.map((s) => ({
      name: clean(s.name),
      train: integer(s.train, 5000),
      val: integer(s.val, 5000),
      test: integer(s.test, 5000),
    }))
    check(new Set(suites.map((s) => s.name)).size === suites.length, '数据集重名')
    const catalog = {
      desktop,
      userDsh,
      model: clean(b.model || '用户 DSH 默认模型', 160),
      teacher: clean(b.teacher || b.model || '用户 DSH 默认模型', 160),
      machine: b.machine ? clean(String(b.machine), 160) : undefined,
      suites,
      maxSteps: integer(b.maxSteps, 10000),
      maxSeconds: integer(b.maxSeconds, 86400),
    }
    run('UPDATE nodes SET catalog=?, seen=? WHERE id=?', JSON.stringify(catalog), Date.now(), n.id)
    return catalog
  }
  function worker(req, b) {
    const now = Date.now()
    const token = req.headers.authorization?.match(/^Bearer ([\w-]{32,100})$/)?.[1]
    check(token && !req.headers.origin, '执行端凭据无效', 401)
    const n = one('SELECT * FROM nodes WHERE hash=?', digest(token))
    check(n, '执行端未配对或已撤销', 401)
    if (b.action === 'pair' || b.action === 'desktopPair' || b.action === 'userDshPair') {
      const desktop = b.action === 'desktopPair'
      const userDsh = b.action === 'userDshPair'
      if (desktop) verifyTarget(desktopConfig(n.project).target, b)
      check(n.seen === 0 && n.expires >= now, '配对码已失效', 401)
      const key = secret()
      run('UPDATE nodes SET hash=?,seen=?,expires=0 WHERE id=?', digest(key), now, n.id)
      if (desktop) run('INSERT INTO desktops VALUES (?)', n.id)
      if (userDsh) run('INSERT INTO user_dsh_nodes VALUES (?)', n.id)
      return { key, name: n.name, id: n.id, project: n.project }
    }
    check(n.seen > 0, '请先配对', 401)
    const desktop = !!one('SELECT 1 FROM desktops WHERE node=?', n.id)
    const userDsh = !!one('SELECT 1 FROM user_dsh_nodes WHERE node=?', n.id)
    if (userDsh) {
      const task = active.get(n.id)
      if (b.action === 'userDshStop') {
        run('UPDATE nodes SET seen=? WHERE id=?', now - 16000, n.id)
        if (task) {
          run("UPDATE jobs SET state='stopping' WHERE id=? AND state='running'", task.job)
          task.stop()
        }
        return { stop: true }
      }
      if (task) {
        const state = one('SELECT state FROM jobs WHERE id=?', task.job)?.state
        if (state !== 'running') {
          task.stop()
          return { stop: true }
        }
        run('UPDATE nodes SET seen=? WHERE id=?', now, n.id)
        run('UPDATE jobs SET touched=? WHERE id=?', now, task.job)
        return task.route(b)
      }
      check(b.action === 'userDshPoll', '会话已结束', 409)
      const suites = projectSuites(n.project)
      updateNode(
        n,
        {
          model: b.model || '用户 DSH 默认模型',
          teacher: b.teacher || b.model || '用户 DSH 默认模型',
          machine: b.machine || '',
          suites: suites.map(({ name, train, val, test }) => ({ name, train, val, test })),
          maxSteps: Number.isSafeInteger(b.maxSteps) ? b.maxSteps : 40,
          maxSeconds: Number.isSafeInteger(b.maxSeconds) ? b.maxSeconds : 600,
        },
        true,
        true,
      )
      if (one("SELECT 1 FROM jobs WHERE node=? AND state IN ('running','stopping')", n.id)) return {}
      const j = one("SELECT * FROM jobs WHERE node=? AND state='queued' ORDER BY created LIMIT 1", n.id)
      if (!j) return {}
      const m = JSON.parse(j.meta)
      const suite = suites.find((s) => s.name === m.suite)
      if (!suite) {
        run("UPDATE jobs SET state='failed',reason='题库已被删除，请重新创建' WHERE id=?", j.id)
        return {}
      }
      const lease = secret()
      run("UPDATE jobs SET state='running',touched=?,lease=? WHERE id=?", now, digest(lease), j.id)
      const job = {
        id: j.id,
        lease,
        original: j.original,
        steps: m.steps,
        seconds: m.seconds,
        batch: m.batch,
        rounds: m.rounds,
        suite: m.suite,
      }
      const push = (data) => record(n, { id: j.id, lease, ...data })
      try {
        const task = startUserDshRun(
          dir,
          suite,
          job,
          m,
          project(n.project).current(),
          (e) => push({ action: 'sync', events: [e] }),
          (result) => {
            active.delete(n.id)
            if (closing) return
            try {
              push({ action: 'finish', ...result })
            } catch {
              run(
                "UPDATE jobs SET state='failed',reason='候选或评测无效' WHERE id=? AND state='running'",
                j.id,
              )
            }
          },
        )
        active.set(n.id, task)
        return { job: j.id }
      } catch (err) {
        push({ action: 'finish', error: err.status ? err.message : '无法启动后台 GEPA 调度进程' })
        return {}
      }
    }
    if (desktop) {
      const task = active.get(n.id)
      if (b.action === 'desktopStop') {
        run('UPDATE nodes SET seen=? WHERE id=?', now - 16000, n.id)
        if (task) {
          run("UPDATE jobs SET state='stopping' WHERE id=? AND state='running'", task.job)
          task.stop()
        }
        return { stop: true }
      }
      if (task) {
        const state = one('SELECT state FROM jobs WHERE id=?', task.job)?.state
        if (state !== 'running') {
          task.stop()
          return { stop: true }
        }
        run('UPDATE nodes SET seen=? WHERE id=?', now, n.id)
        run('UPDATE jobs SET touched=? WHERE id=?', now, task.job)
        return task.route(b)
      }
      check(b.action === 'desktopPoll', '会话已结束', 409)
    }
    if (desktop || b.action === 'poll') {
      const env = desktop ? desktopConfig(n.project) : null
      if (desktop) verifyTarget(env.target, b)
      const cat = updateNode(n, env?.catalog || b, desktop)
      if (one("SELECT 1 FROM jobs WHERE node=? AND state IN ('running','stopping')", n.id)) return {}
      const j = one("SELECT * FROM jobs WHERE node=? AND state='queued' ORDER BY created LIMIT 1", n.id)
      if (!j) return {}
      const m = JSON.parse(j.meta)
      if (m.catalog !== digest(JSON.stringify(cat))) {
        run("UPDATE jobs SET state='failed',reason='节点配置已变化，请重新创建' WHERE id=?", j.id)
        return {}
      }
      const lease = secret()
      run("UPDATE jobs SET state='running',touched=?,lease=? WHERE id=?", now, digest(lease), j.id)
      const job = {
        id: j.id,
        lease,
        original: j.original,
        steps: m.steps,
        seconds: m.seconds,
        batch: m.batch,
        rounds: m.rounds,
        suite: m.suite,
      }
      if (!desktop) return { job }
      const push = (data) => record(n, { id: j.id, lease, ...data })
      try {
        const task = startRun(
          dir,
          env,
          job,
          m,
          project(n.project).current(),
          (e) => push({ action: 'sync', events: [e] }),
          (result) => {
            active.delete(n.id)
            if (closing) return
            try {
              push({ action: 'finish', ...result })
            } catch {
              run(
                "UPDATE jobs SET state='failed',reason='候选或评测无效' WHERE id=? AND state='running'",
                j.id,
              )
            }
          },
        )
        active.set(n.id, task)
        return { job: j.id }
      } catch (err) {
        push({ action: 'finish', error: err.status ? err.message : '无法准备后台训练进程，请检查任务配置' })
        return {}
      }
    }
    return record(n, b)
  }
  function record(n, b) {
    const now = Date.now()
    const j = one('SELECT * FROM jobs WHERE node=? AND id=? AND lease=?', n.id, b.id, digest(String(b.lease)))
    check(j, '任务凭据无效', 403)
    if (!['running', 'stopping'].includes(j.state)) return { stop: true, closed: true }
    run('UPDATE nodes SET seen=? WHERE id=?', now, n.id)
    run('UPDATE jobs SET touched=? WHERE id=?', now, j.id)
    if (b.action === 'sync') {
      check(Array.isArray(b.events) && b.events.length <= 32, '事件批次无效')
      let cursor = one('SELECT coalesce(max(seq),0) AS seq FROM events WHERE job=?', j.id).seq
      for (const e of b.events) {
        const seq = integer(e.seq, 20000)
        if (seq <= cursor) continue
        check(seq === cursor + 1, '日志序号不连续', 409)
        check(
          ['phase', 'trial', 'command', 'output', 'failure', 'assistant', 'score', 'candidate'].includes(
            e.kind,
          ),
          '事件类型错误',
        )
        run('INSERT INTO events VALUES (?,?,?,?,?)', j.id, seq, e.kind, now, redact(e.detail))
        cursor = seq
      }
      return { cursor, stop: j.state === 'stopping' }
    }
    check(b.action === 'finish', '不支持的请求')
    if (j.state === 'stopping' || b.error) {
      run(
        'UPDATE jobs SET state=?,reason=? WHERE id=?',
        j.state === 'stopping' ? 'cancelled' : 'failed',
        redact(b.error || '已停止'),
        j.id,
      )
    } else {
      check(
        typeof b.candidate === 'string' && b.candidate.trim() && b.candidate.length <= 200000,
        '候选正文无效',
      )
      const r = report(b.report)
      const pass = r.after > r.before && r.test.every((row) => row.after >= row.before)
      const state =
        b.candidate.trim() === j.original.trim() || (!pass && JSON.parse(j.meta).plugin)
          ? 'unchanged'
          : 'review'
      run(
        'UPDATE jobs SET state=?,candidate=?,report=? WHERE id=?',
        state,
        b.candidate,
        JSON.stringify(r),
        j.id,
      )
    }
    return { closed: true }
  }
  function summary(j) {
    const { catalog, ...meta } = JSON.parse(j.meta)
    return {
      ...meta,
      whole: !!meta.whole,
      id: j.id,
      state: j.state,
      created: j.created,
      reason: j.reason,
      result: j.result,
    }
  }
  function admin(id, job, action, b, url) {
    const p = project(id)
    const now = Date.now()
    if (!job) {
      if (action === 'pair') {
        p.current()
        const key = secret(),
          name = clean(b.name, 50)
        run('INSERT INTO nodes VALUES (?,?,?,?,?,0,NULL)', randomUUID(), id, name, digest(key), now + 600000)
        return { key, name }
      }
      if (action === 'revoke') {
        check(
          !one(
            "SELECT 1 FROM jobs WHERE project=? AND node=? AND state IN ('queued','running','stopping')",
            id,
            b.node,
          ),
          '请先停止节点上的任务',
          409,
        )
        run('DELETE FROM desktops WHERE node IN (SELECT id FROM nodes WHERE project=? AND id=?)', id, b.node)
        run(
          'DELETE FROM user_dsh_nodes WHERE node IN (SELECT id FROM nodes WHERE project=? AND id=?)',
          id,
          b.node,
        )
        run('DELETE FROM nodes WHERE project=? AND id=?', id, b.node)
        return { ok: true }
      }
      if (action === 'suiteSave') {
        p.current()
        const v = validateSuite(b)
        const existingId = b.id && /^[a-f0-9-]{36}$/.test(String(b.id)) ? String(b.id) : null
        const dup = one('SELECT id FROM suites WHERE project=? AND name=?', id, v.name)
        check(!dup || dup.id === existingId, '已存在同名题库')
        const sid = existingId && one('SELECT 1 FROM suites WHERE project=? AND id=?', id, existingId) ? existingId : randomUUID()
        run(
          'INSERT INTO suites (id,project,name,description,cases,updated) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, cases=excluded.cases, updated=excluded.updated',
          sid,
          id,
          v.name,
          v.description,
          JSON.stringify(v.cases),
          now,
        )
        return { id: sid, ...v, updated: now }
      }
      if (action === 'suiteDelete') {
        p.current()
        const sid = clean(b.id, 60)
        run('DELETE FROM suites WHERE project=? AND id=?', id, sid)
        return { ok: true }
      }
      if (action === 'suiteSample') {
        p.current()
        const sample = sampleSuiteData()
        const existing = one('SELECT id FROM suites WHERE project=? AND name=?', id, sample.name)
        if (existing) return { id: existing.id, ...validateSuite(sample), updated: now }
        const v = validateSuite(sample)
        const sid = randomUUID()
        run(
          'INSERT INTO suites (id,project,name,description,cases,updated) VALUES (?,?,?,?,?,?)',
          sid,
          id,
          v.name,
          v.description,
          JSON.stringify(v.cases),
          now,
        )
        return { id: sid, ...v, updated: now }
      }
      if (!action) {
        const nodes = all(
          'SELECT id,name,seen,catalog FROM nodes WHERE project=? AND seen>0 ORDER BY seen DESC',
          id,
        ).map((n) => ({
          id: n.id,
          name: n.name,
          online: n.seen > now - 15000 && !!n.catalog,
          ...JSON.parse(n.catalog || '{}'),
        }))
        if (url.searchParams.get('summary') === '1') {
          const pending = one("SELECT count(*) AS n FROM jobs WHERE project=? AND state='review'", id).n
          const j = one(
            `SELECT id,state,meta,created,result,
            json_extract(report,'$.before') AS beforeScore, json_extract(report,'$.after') AS afterScore,
            json_array_length(report,'$.test') AS total FROM jobs WHERE project=?
            ORDER BY created DESC LIMIT 1`,
            id,
          )
          return {
            online: nodes.filter((n) => n.online).length,
            pending,
            latest: j && {
              ...summary(j),
              before: j.beforeScore,
              after: j.afterScore,
              total: j.total,
            },
          }
        }
        return {
          nodes,
          suites: projectSuites(id),
          jobs: all(
            'SELECT id,state,created,meta,result,reason FROM jobs WHERE project=? ORDER BY created DESC LIMIT 150',
            id,
          ).map(summary),
        }
      }
      check(action === 'create', '请求无效')
      const n = one('SELECT * FROM nodes WHERE project=? AND id=?', id, b.node)
      check(n?.catalog && n.seen > now - 15000, '执行端离线，请检查连接', 409)
      const cat = JSON.parse(n.catalog)
      const suiteList = cat.userDsh
        ? projectSuites(id).map(({ name, train, val, test }) => ({ name, train, val, test }))
        : cat.suites
      const suite = suiteList.find((s) => s.name === b.suite)
      check(suite, '数据集不存在，请先在题库管理中创建题库')
      const db = p.current(),
        base = read(p.latest),
        latest = base?.revision || 0
      check(db.revision === b.revision && b.published === latest, '项目已变化，请刷新', 409)
      const kind = b.kind ?? 'Agent'
      check(kind === 'Agent' || (cat.desktop && kind === 'Skill'), 'Skill 训练需要 Studio 插件节点')
      const agent = db.assets.find((a) => a.id === b.agent && a.type === 'Agent')
      check(agent, '请选择执行 Agent')
      const asset = kind === 'Agent' ? agent : db.assets.find((a) => a.id === b.skill && a.type === 'Skill')
      check(asset && asset.content.length <= 200000, '未找到训练资产或正文过长')
      const meta = {
        whole: !base || !p.hasAsset(base, kind, asset.id),
        plugin: !!cat.desktop,
        kind,
        skill: kind === 'Skill' ? asset.id : undefined,
        actor: agent.name,
        name: clean(b.name, 80),
        node: n.name,
        agent: agent.id,
        expert: asset.name,
        model: cat.model,
        teacher: cat.teacher,
        suite: suite.name,
        rounds: integer(b.rounds, 50),
        batch: integer(b.batch, suite.train),
        steps: integer(b.steps, cat.maxSteps),
        seconds: integer(b.seconds, cat.maxSeconds),
        revision: db.revision,
        published: latest,
        catalog: digest(n.catalog),
      }
      const uid = randomUUID()
      run(
        "INSERT INTO jobs (id,project,node,state,created,touched,meta,original) VALUES (?,?,?,'queued',?,?,?,?)",
        uid,
        id,
        n.id,
        now,
        now,
        JSON.stringify(meta),
        original(asset),
      )
      return { id: uid }
    }
    const j = one('SELECT * FROM jobs WHERE project=? AND id=?', id, job)
    check(j, '任务不存在', 404)
    const info = summary(j)
    if (!action) {
      const after = integer(Number(url.searchParams.get('after') || 0), 20000, 0)
      const events = all(
        'SELECT seq,kind,stamp,detail FROM events WHERE job=? AND seq>? ORDER BY seq LIMIT 100',
        job,
        after,
      )
      return {
        ...info,
        events,
        original: j.original,
        candidate: j.candidate,
        report: JSON.parse(j.report),
        more: events.length === 100,
      }
    }
    if (action === 'cancel') {
      check(['queued', 'running'].includes(j.state), '任务已结束', 409)
      run('UPDATE jobs SET state=? WHERE id=?', j.state === 'queued' ? 'cancelled' : 'stopping', job)
      if (j.state === 'running') active.get(j.node)?.stop()
      return { ok: true }
    }
    check(j.state === 'review', '没有可审核的候选版本', 409)
    if (action === 'reject') {
      run("UPDATE jobs SET state='rejected' WHERE id=?", job)
      return { ok: true }
    }
    check(action === 'publish' && b.confirm === job, '请确认本次发布', 409)
    const db = p.current(),
      previous = read(p.latest)
    const kind = info.kind || 'Agent'
    const a = db.assets.find((x) => x.id === (info.skill || info.agent) && x.type === kind)
    check(
      db.revision === info.revision &&
        (previous?.revision || 0) === info.published &&
        a &&
        original(a) === j.original,
      '项目草稿或发布版本已变化，已阻止覆盖，请重新训练',
      409,
    )
    const whole = !previous || !p.hasAsset(previous, kind, a.id)
    check(whole === info.whole && b.whole === whole, '请核对发布范围', 409)
    const next = structuredClone(db)
    replaceBody(
      next.assets.find((x) => x.id === a.id),
      j.candidate,
    )
    next.revision++
    const report = JSON.parse(j.report)
    const input = {
      label: clean(b.label, 120),
      notes:
        '训练中心 · ' +
        info.name +
        ' · ' +
        a.name +
        ' · ' +
        job +
        '\n留出通过率 ' +
        Math.round(report.before * 100) +
        '% → ' +
        Math.round(report.after * 100) +
        '%\n' +
        String(b.notes || '').slice(0, 3000),
    }
    let version
    // On a dirty draft, rebuild from the public snapshot to leave unrelated edits private.
    const detached = !whole && previous.draft !== db.revision
    const release = detached ? { ...next, ...p.snapshot(p.find(previous.revision), true) } : next
    if (detached) {
      const published = release.assets.find((x) => x.id === a.id)
      if (kind === 'Skill')
        check(
          skillBundleKey(a) === skillBundleKey(published),
          'Skill 草稿的文件头或附件与已发布版本不同，请先单独发布这些更改并重新训练',
          409,
        )
      replaceBody(published, j.candidate)
    }
    p.save(next, db.assets)
    try {
      version = p.publish(release, input, undefined, detached)
    } catch (e) {
      p.save(db)
      throw e
    }
    run("UPDATE jobs SET state='published',result=? WHERE id=?", version.revision, job)
    return { version: version.revision }
  }
  const route = async (req, res, path, body) => {
    try {
      const url = new URL(req.url, 'http://localhost'),
        get = req.method === 'GET'
      const node = path === '/api/training/node'
      if (!get)
        check(
          req.method === 'POST' && req.headers['content-type']?.split(';')[0] === 'application/json',
          '需要 POST JSON',
          405,
        )
      const b = get ? {} : await body(req, node ? 20 * 1024 * 1024 : 2 * 1024 * 1024)
      check(b && typeof b === 'object', '数据无效')
      expire()
      if (node) {
        check(!get, '需要 POST', 405)
        return sendJson(res, 200, await worker(req, b))
      }
      if (req.headers.origin) check(new URL(req.headers.origin).host === req.headers.host, '来源不匹配', 403)
      check(account.session(req), '请重新登录', 401)
      const match = path.match(
        /^\/api\/admin\/training\/([0-9a-f-]{36})(?:\/([0-9a-f-]{36}))?(?:\/(create|pair|revoke|publish|cancel|reject|suiteSave|suiteDelete|suiteSample))?$/,
      )
      check(match && get === !match[3], '训练接口不存在', 404)
      return sendJson(res, 200, admin(match[1], match[2], match[3], b, url))
    } catch (e) {
      return sendJson(res, e.status || 400, {
        error: e.status ? e.message : '请求失败，请检查参数与存储状态',
      })
    }
  }
  route.close = () => {
    closing = true
    for (const t of active.values()) {
      t.stop()
      run(
        "UPDATE jobs SET state='failed',reason='后台已停止' WHERE id=? AND state IN ('running','stopping')",
        t.job,
      )
    }
    sql.close()
  }
  return route
}
