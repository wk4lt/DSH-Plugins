// DSH rc.5 specialist session. No use of the operator's personal DSH profile.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'

const spec = JSON.parse(readFileSync(0, 'utf8'))
const { runtime, worker, remotePath, root, gateway, prompt, task } = spec
const put = (path, data) => writeFileSync(path, JSON.stringify(data), { mode: 0o600 })
const load = (path) => import(pathToFileURL(path).href)
import { registerStudio } from './presets.js'
import { registerPrompts } from './prompts.js'
import { skillInfo, parseEntry } from './native-skills.js'
import { createHash } from 'node:crypto'
const req = createRequire(join(runtime, 'package.json'))
let stage = '启动'
async function main() {
  const { runProfile } = await load(join(runtime, 'lib/profile-boot.js'))
  const { loadLayeredEnv } = await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-app-boot')).href)
  const { createUserMessage } = await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-llm')).href)
  const remote = await load(join(spec.remote, 'lib/index.js'))
  const home = join(process.env.DSH_HOME, 'remote-workspaces')
  const cwd = join(home, 'training', 'mirror')
  mkdirSync(cwd, { recursive: true })
  const { host, username, port, privateKeyPath, fingerprint } = worker
  const machine = { host, username, port, id: 'training', privateKeyPath, hostKeyMode: 'verify' }
  put(join(home, 'machines.json'), { list: [machine], currentId: null })
  put(join(home, 'known_hosts.json'), { [host + ':' + port]: { fingerprint } })
  put(join(cwd, '.dsh-remote-meta.json'), { host, port, username, machineId: machine.id, remotePath })
  const overlay = join(root, 'trial.patch.yml')
  // pi-ai receives a short-lived loopback credential. The upstream key stays in Python.
  put(overlay, [
    { id: 'session-title-llm', disabled: true },
    {
      id: 'llm-pi-ai',
      config: {
        providers: {
          'dsh-training': {
            apiKeyEnv: 'DSH_TRIAL_TOKEN',
            baseURL: gateway,
            api: 'openai-completions',
            compat: { supportsDeveloperRole: false, maxTokensField: 'max_tokens' },
            models: [{ id: 'trial-model', contextWindow: spec.contextWindow, maxTokens: spec.maxTokens }],
          },
        },
      },
    },
  ])
  process.chdir(cwd)
  stage = '加载 DSH web 与内网模型配置'
  const { ctx } = await runProfile({
    environment: loadLayeredEnv('dsh'),
    profile: 'web',
    patchFiles: [overlay],
    args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
  })
  stage = 'Remote 和 Studio 插件'
  await ctx.plugin(remote, { hostKeyMode: 'verify' })
  const sources = await registerStudio(ctx)
  if (!sources.has('standard')) throw Error('Studio Native unavailable')
  const sessions = new WeakMap()
  const resources = new Map(),
    skills = []
  let knowledge = spec.context || ''
  if (spec.skill) {
    stage = '挂载 Skill · 请检查文件头 name 与附件'
    const a = spec.skill
    const skill = skillInfo(a)
    const full = (a.frontmatter ? '---\n' + a.frontmatter + '---\n' : '') + a.body
    const { content } = await parseEntry(full)
    const files = [{ path: a.entry, text: full }, ...a.resources].map(({ path, text }) => {
      const bytes = Buffer.from(text)
      resources.set(path, bytes)
      return { path, sha: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
    })
    skills.push({ ...a, files, skill })
    knowledge += [
      '',
      '本题已启用技能 ' + skill.name,
      content,
      a.resources.length
        ? '用 studio_read_resource 读取附件。name=' +
          skill.name +
          '，path 可选 ' +
          JSON.stringify(a.resources.map((f) => f.path))
        : '',
    ].join('\n\n')
  }
  registerPrompts(
    ctx,
    {
      pin() {},
      async object(cfg, id, file) {
        return resources.get(file.path)
      },
    },
    (a) => sessions.get(a),
    new Map(),
    () => {},
  )
  stage = '创建会话'
  const preset = 'dsh-studio'
  const sessionId = randomUUID()
  const { agent } = await ctx.agents.create({
    sessionId,
    meta: { cwd, agentPreset: preset },
    setup: async (c) => {
      await ctx.agentPresets.mount(c, preset)
    },
    agentOptions: { provider: 'dsh-training', model: 'trial-model' },
  })
  sessions.set(agent, {
    agent: { name: '训练专家' },
    section: prompt,
    key: sessionId,
    skills,
    manifest: { id: sessionId },
    sid: sessionId,
    knowledge,
    workflow: '',
  })
  stage = '执行任务'
  agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: task }] }))
  await agent.whenIdle()
  const events = agent.session.snapshotEvents()
  const end = events.findLast((e) => e.type === 'turn/end')
  const reason = end?.data?.reason?.kind
  if (reason !== 'completed') {
    if (process.env.TRIAL_DEBUG === '1') console.error(JSON.stringify(events.slice(-3)).slice(-1200))
    throw Error('会话未完成 ' + String(reason))
  }
  put(join(root, 'completed.json'), { sessionId, reason })
}
try {
  await main()
  process.exit(0)
} catch (error) {
  put(join(root, 'failed.json'), { stage })
  if (process.env.TRIAL_DEBUG === '1') console.error(error)
  process.exit(1)
}
