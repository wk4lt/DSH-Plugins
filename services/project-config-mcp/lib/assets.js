const stages = ['需求分析', '方案设计', '编码实现', '测试验证'],
  files = ['requirements.md', 'design.md', 'changes.md', 'test-report.md']
export const data = [
  [
    'Context',
    'product-a',
    '产品 A · 平台规范',
    '保持旧版接口兼容。用户数据仅在设备内处理，日志中的账号与密钥必须脱敏。',
  ],
  [
    'Context',
    'device',
    '子产品 B · 边缘网关',
    'Linux / C++17，内存预算 32 MB。设备闪存空间有限，禁止一次性加载全部日志。',
  ],
  [
    'Context',
    'console',
    '子产品 C · 管理控制台',
    'Java 17 / Spring Boot。按租户隔离，导出文件 24 小时后清理。',
  ],
  ['Agent', 'req', '需求分析专家', '只拆解用户目标、边界和可验收的结果，保留尚未明确的问题。'],
  ['Agent', 'arch-b', '网关架构专家', '评估设备内存与故障恢复。输出接口约定、数据流与异常处理。'],
  ['Agent', 'arch-c', '平台架构专家', '按租户边界设计异步任务和下载授权。'],
  ['Agent', 'dev-b', 'C++ 开发专家', '按已确认方案实现分块读取和资源释放，列出变更文件。'],
  ['Agent', 'dev-c', 'Java 开发专家', '按已确认方案实现任务队列，校验调用方租户身份。'],
  ['Agent', 'qa', '测试验证专家', '根据原始需求独立设计正向、异常和边界用例，检查实现遗漏。'],
  ['Skill', 'criteria', '验收条件提取', '将目标拆成可复现的输入、操作和期望输出。'],
  ['Skill', 'stream', '流式处理', '使用 64 KB 固定缓冲区，逐块读取、脱敏并写入临时文件。'],
  ['Skill', 'async', '异步任务', '先创建任务 ID，后台分页处理，下载前再次校验租户。'],
  ['Skill', 'check', '边界验证', '至少覆盖空结果、正常数据、中途失败、重复请求。'],
  ['Skill', 'extra', '敏感信息检查', '追加检查：不允许在文件名和错误提示中泄露账号或密钥。'],
  ['Workflow', 'standard', '标准特性开发', '分析需求后提交设计。设计确认后开发，最后由独立测试专家验证。'],
  ['Workflow', 'design', '独立方案设计', '完成分析和设计，用户确认后交付方案。'],
  ['Workflow', 'quick', '快速修改', '开发专家直接处理用户需求，再交由测试专家验证。'],
].map(([type, id, name, content]) => ({ type, id, name, content }))
const find = (db, id) => db.find((a) => a.id === id)
for (const a of data) {
  a.folder =
    { device: 'B', console: 'C', stream: 'B', async: 'C' }[a.id] ||
    (/-[bc]$/.test(a.id) ? a.id.at(-1).toUpperCase() : '公共')
  if (a.type === 'Agent') {
    a.contexts = ['product-a', ...({ B: ['device'], C: ['console'] }[a.folder] || [])]
    a.skills = [a.id === 'qa' ? 'check' : a.id === 'req' ? 'criteria' : a.folder === 'B' ? 'stream' : 'async']
  }
}
for (const [w, flow] of data.filter((a) => a.type === 'Workflow').entries()) {
  for (const p of ['b', 'c']) {
    let a = p === 'b' ? flow : { ...flow, id: flow.id + '-c' }
    a.folder = p.toUpperCase()
    a.steps = [
      [0, 1, 2, 3],
      [0, 1],
      [2, 3],
    ][w].map((i) => ({
      title: stages[i],
      agent: ['req', 'arch-' + p, 'dev-' + p, 'qa'][i],
      inputs: i === 0 || (i === 2 && w === 2) ? ['$task'] : i === 3 ? ['$task', files[2]] : [files[i - 1]],
      instruction: [
        '提取目标和验收条件',
        '给出数据处理方案和异常处理策略',
        '列出实现改动及自检项',
        '核对实现与原始需求，列出测试用例',
      ][i],
      output: files[i],
      approval: i === 1,
    }))
    if (p === 'c') data.push(a)
  }
}
function check(ok, msg) {
  if (!ok) throw Error(msg)
}
const str = (x) => typeof x === 'string' && x.trim()
const list = (x) => Array.isArray(x) && new Set(x).size === x.length
export function endpoint(value) {
  check(
    typeof value === 'string' &&
      /^https?:\/\//i.test(value) &&
      !/[?#\s\\]/.test(value) &&
      value.length <= 2048,
    '请填写完整 HTTP(S) MCP 地址，不含查询参数、密钥或片段',
  )
  check(URL.canParse(value), 'MCP 地址无效，请检查主机名和端口')
  const url = new URL(value)
  check(!url.username && !url.password, 'MCP 地址不能包含凭据')
  return url.href
}
export function validate(db) {
  check(Array.isArray(db) && db.length <= 500, '请提供 0 到 500 项资产')
  check(list(db.map((a) => a.id)), '资产 ID 重复')
  const names = new Set()
  for (const a of db) {
    const keys = {
      Context: ['auto'],
      Skill: ['zip', 'directory', 'paths', 'mcpKeys'],
      MCP: ['key', 'url'],
      Agent: ['contexts', 'skills', 'mcps'],
      Workflow: ['steps'],
    }
    check(
      Object.hasOwn(keys, a.type) &&
        str(a.id) &&
        /^[a-zA-Z0-9_-]+$/.test(a.id) &&
        str(a.name) &&
        (a.type === 'MCP' ? typeof a.content === 'string' : str(a.content)) &&
        str(a.folder),
      '请检查资产类型、ID、目录、名称和正文',
    )
    check(
      Object.keys(a).every((k) => ['type', 'id', 'name', 'folder', 'content', ...keys[a.type]].includes(k)),
      a.name + ' 含不支持的字段',
    )
    if (a.type === 'MCP') {
      check(
        typeof a.key === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(a.key),
        'MCP 逻辑名需以小写字母开头，只能含小写字母、数字、短横线或下划线，最长 32 位',
      )
      check(!names.has(a.key), '项目内 MCP 逻辑名重复 · ' + a.key)
      names.add(a.key)
      endpoint(a.url)
    }
    if (a.type === 'Context' && 'auto' in a) check(typeof a.auto === 'boolean', '默认加载开关无效')
    if (a.type === 'Skill' && 'directory' in a) {
      check(!('zip' in a) && Array.isArray(a.directory) && a.directory.length > 0 &&
        a.directory.length <= 2048 && list(a.paths) && a.paths.length === a.directory.length,
        'Skill 文件夹需包含 1 到 2048 个文件，且不能同时提供 ZIP')
    } else if (a.type === 'Skill' && ('zip' in a || 'paths' in a))
      check(
        str(a.zip) &&
          /^[A-Za-z0-9+/]+={0,2}$/.test(a.zip) &&
          list(a.paths) &&
          a.paths.every((p) => str(p)) &&
          a.paths.some((p) => p.split('/').pop() === 'SKILL.md'),
        'Skill 包格式错误',
      )
    if (a.type === 'Agent')
      for (const [key, t] of [
        ['contexts', 'Context'],
        ['skills', 'Skill'],
        ...('mcps' in a ? [['mcps', 'MCP']] : []),
      ])
        check(
          list(a[key]) && a[key].every((id) => find(db, id)?.type === t),
          a.name + ' 的 ' + key + ' 引用错误',
        )
    if (a.type === 'Workflow') {
      let seen = ['$task']
      check(Array.isArray(a.steps) && a.steps.length, a.name + ' 至少需要一个步骤')
      for (const s of a.steps) {
        check(
          Object.keys(s).every((k) =>
            ['title', 'agent', 'inputs', 'instruction', 'output', 'approval'].includes(k),
          ) &&
            str(s.title) &&
            str(s.instruction) &&
            typeof s.approval === 'boolean' &&
            find(db, s.agent)?.type === 'Agent',
          a.name + ' 请检查步骤与专家',
        )
        check(
          list(s.inputs) && s.inputs.every((i) => seen.includes(i)),
          s.title + ' 请选择原始任务或前序产物',
        )
        if (s.output !== undefined && s.output !== '') {
          check(
            str(s.output) && !seen.includes(s.output) && /^[^/\\\x00-\x1f]{1,160}$/.test(s.output),
            s.title + ' 产物名不可重复或包含路径',
          )
          seen.push(s.output)
        }
      }
    }
  }
  return db
}
