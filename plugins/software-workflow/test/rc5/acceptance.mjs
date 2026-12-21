import { loadLayeredEnv } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from './node_modules/@deepseek-ai/dsh/lib/profile-boot.js'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { createServer } from 'node:http'
import { writeFileSync as write, mkdirSync, cpSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import * as Remote from './plugins/dsh-remote/lib/index.js'
const root = process.env.LAB,
  local = root + '/local'
assert(root && process.env.DSH_HOME === root + '/dsh', 'use run.sh')
const requests = [],
  queue = []
const model = createServer(async (req, res) => {
  let data = ''
  for await (const x of req) data += x
  const b = JSON.parse(data)
  requests.push(b)
  const call = queue.shift(),
    id = 'tool_' + requests.length
  const send = (type, obj) =>
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...obj }) + '\n\n')
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  send('message_start', {
    message: {
      id: 'msg_' + requests.length,
      type: 'message',
      role: 'assistant',
      model: b.model,
      content: [],
      usage: { input_tokens: 100, output_tokens: 0 },
    },
  })
  send('content_block_start', {
    index: 0,
    content_block: call ? { type: 'tool_use', name: call[0], id, input: {} } : { type: 'text', text: '' },
  })
  send('content_block_delta', {
    index: 0,
    delta: call
      ? { type: 'input_json_delta', partial_json: JSON.stringify(call[1]) }
      : { type: 'text_delta', text: 'STEP_OK' },
  })
  send('content_block_stop', { index: 0 })
  send('message_delta', {
    delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { output_tokens: 8 },
  })
  send('message_stop', {})
  res.end()
})
model.listen(0, '127.0.0.1')
await once(model, 'listening')
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:' + model.address().port
const overlay = root + '/test.patch.yml'
write(overlay, '- id: session-title-llm\n  disabled: true\n')
write(local + '/AGENTS.md', 'LAB_PROJECT_INSTRUCTIONS')
for (const name of ['native-probe', 'extra']) {
  const rootDir = root + '/dsh/skills/' + name
  mkdirSync(rootDir, { recursive: true })
  write(
    rootDir + '/SKILL.md',
    ['---', 'name: ' + name, 'description: Native skill test.', '---', '', 'NATIVE_BODY_614', ''].join('\n'),
  )
}
process.chdir(local)
try {
  const { mirror, remotePath } = await (await import('./ssh.mjs')).startSSH()
  const { ctx } = await runProfile({
    environment: loadLayeredEnv('dsh'),
    profile: 'web',
    patchFiles: [overlay],
    args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
  })
  const p = ctx.agentPresets
  assert(!(await p.compositionInventory()).some((x) => x.broken))
  await ctx.plugin(Remote, {})
  const create = async (cwd = local, agentPreset = 'standard') =>
    (
      await ctx.agents.create({
        sessionId: randomUUID(),
        meta: { cwd, agentPreset },
        setup: async (c) => {
          await p.mount(c, agentPreset)
        },
        agentOptions: { provider: 'deepseek-official', model: 'deepseek-flash' },
      })
    ).agent
  const send = async (a, text = 'HELLO') => {
    const start = requests.length
    a.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }))
    await a.whenIdle()
    const ev = a.session.snapshotEvents()
    const end = ev.findLast((e) => e.type === 'turn/end')
    if (end?.data.reason.kind !== 'completed') throw Error(JSON.stringify(ev.slice(-4)).slice(-1950))
    return requests.slice(start)
  }
  const { cache, choose, op, close, planId, post } = await (await import('./fixture.mjs')).fixture(ctx, root)
  const names = (b) => (b.tools || []).map((t) => t.name).sort()
  const content = (b) => JSON.stringify([b.system, b.messages])
  let passed = 0
  const ok = (name) => {
    console.log('PASS', name)
    passed++
  }
  const count = (s, t) => s.split(t).length - 1
  const roles = (b) =>
    ['coding agent powered', 'ROLE_ALPHA', 'ROLE_BETA'].map((t) =>
      count([b.system, ...b.messages.flatMap((m) => m.content.map((c) => c.text || ''))].join('\n'), t),
    )
  const has = (b, t) =>
    [b.system, ...b.messages.flatMap((m) => m.content.map((c) => c.text || ''))].join('\n').includes(t)
  const results = (b) => b.messages.flatMap((m) => m.content).filter((x) => x.type === 'tool_result')
  const admit = async (a) => {
    const set = await ctx.tools.resolve({
      agent: a,
      signal: new AbortController().signal,
      modelSelection: a.model.current(),
    })
    try {
      return [...set.view(a).keys()].sort()
    } finally {
      set.dispose()
    }
  }
  function mounted(a, id) {
    assert.equal(p.presetForSession(a.session), id)
    assert.equal(p.composedPreset(a.ctx), id)
  }
  const native = [1, 0, 0],
    alpha = [0, 1, 0],
    beta = [0, 0, 1]
  const chooseAgent = async (a, ids, preset) => {
    await choose(a, ids)
    mounted(a, preset)
  }
  const assertRemote = (b) => {
    assert(has(b, '## Remote workspace'))
    assert(has(b, 'Remote working directory: "' + remotePath + '"'))
    assert(has(b, 'Local mirror: "' + mirror + '"'))
    assert(has(b, '@127.0.0.1'))
  }
  write(local + '/probe.txt', 'LOCAL_SENTINEL_TEST')
  {
    const groups = {}
    for (const ptc of [false, true])
      for (const cwd of [local, mirror]) {
        const remote = cwd === mirror,
          base = ptc ? 'ptc' : 'standard',
          target = ptc ? 'dsh-studio-ptc' : 'dsh-studio'
        const key = base + (remote ? '-ssh' : '-local')
        const pairs = []
        for (const expert of [false, true]) {
          const a = await create(cwd, base)
          if (expert) await chooseAgent(a, ['req'], target)
          mounted(a, expert ? target : base)
          const tools = await admit(a)
          const readCall = remote
            ? ['rw_read_file', { path: 'probe.txt' }]
            : ['read', { file_path: 'probe.txt' }]
          queue.push(
            ptc
              ? [
                  'run_code',
                  {
                    code: 'return await tools.' + readCall[0] + '(' + JSON.stringify(readCall[1]) + ')',
                    description: 'Read isolated fixture',
                  },
                ]
              : readCall,
          )
          if (remote && !ptc)
            queue.push(['working_directory', { cd: 'work' }], ['rw_exec', { command: 'pwd' }])
          assert.equal((await op(a, 'view')).promptCheck, undefined)
          const list = await send(a)
          const b = list[0]
          const view = await op(a, 'view')
          assert.equal(view.promptCheck?.matched, expert ? true : undefined)
          assert(!b.system.includes('## Studio Agent'))
          if (expert) {
            assert(b.system.startsWith('You are an AI agent powered by DeepSeek Harness.\n\nROLE_ALPHA\n\n'))
          }
          console.log(key, expert ? 'studio' : 'base', 'visible', names(b).length, 'admitted', tools.length)
          assert.equal(list.length, remote && !ptc ? 4 : 2)
          for (const q of list) {
            assert.deepEqual(
              roles(q).map((x) => Number(x > 0)),
              expert ? alpha : native,
            )
            assert(has(q, 'You are an AI agent powered by DeepSeek Harness.'))
            if (remote) assertRemote(q)
          }
          assert(has(b, 'Current working directory: "' + cwd + '"'))
          assert(has(b, 'Approval prompts are enabled'))
          assert(has(b, 'Current DSH file policy: workspace-write'))
          assert(has(b, 'Time sampled while preparing'))
          assert(has(b, remote ? 'LAB_MIRROR_INSTRUCTIONS' : 'LAB_PROJECT_INSTRUCTIONS'))
          assert.equal(ctx.permissionPresets.current(a.session), 'workspace-write')
          assert.equal(ctx.approval.overrideOf(a.session), 'ask')
          assert.deepEqual(
            a.session
              .requestHeader()
              .tools.map((t) => t.name)
              .sort(),
            names(list.at(-1)),
          )
          if (ptc) {
            assert.deepEqual(names(b), ['run_code'])
            const sdk = b.system.split('interface ToolArgsMap {')[1].split('interface ToolOutputMap')[0]
            assert.deepEqual([...sdk.matchAll(/^  (\w+): /gm)].map((m) => m[1]).sort(), tools)
          } else assert.deepEqual(names(b), tools)
          const calls = results(list.at(-1))
          assert(!calls.some((c) => c.is_error), JSON.stringify(calls).slice(0, 220))
          assert(JSON.stringify(calls[0]).includes(remote ? 'REMOTE_SENTINEL_TEST' : 'LOCAL_SENTINEL_TEST'))
          if (remote) {
            for (const t of [
              'rw_read_file',
              'rw_stat',
              'rw_list_dir',
              'rw_search',
              'rw_write_file',
              'rw_edit',
              'rw_exec',
            ])
              assert(tools.includes(t))
            for (const t of ['read', 'glob', 'grep', 'edit', 'write', 'bash', 'rw_sync', 'rw_push'])
              assert(!tools.includes(t))
            if (!ptc) {
              assert.equal(ctx.workingDirectory.get(a.session), mirror + '/work')
              assert(has(list.at(-1), 'Current working directory: "' + mirror + '/work"'))
              assert(JSON.stringify(calls.at(-1)).includes(remotePath))
            }
          }
          pairs.push({ tools, wire: b.tools })
        }
        assert.deepEqual(pairs[0].tools, pairs[1].tools)
        assert.deepEqual(pairs[0].wire, pairs[1].wire)
        groups[key] = pairs[0].tools
        ok(key + ' tool parity and readback')
      }
    const a = await create(),
      b = await create()
    const v = await choose(a)
    assert.deepEqual(v.linked, ['product-a'])
    const av = await op(a, 'select', { ids: ['device'], excluded: ['product-a'] })
    assert.equal(av.sources.device, '手动选择')
    await choose(b, ['req'])
    const [first] = await send(a)
    assert.deepEqual(roles(first), native)
    assert(has(first, 'CONTEXT_DEVICE_TEST') && !has(first, 'DEFAULT_LAB'))
    assert.deepEqual(names(first), groups['standard-local'])
    await assert.rejects(choose(a, ['req']), /首轮/)
    mounted(a, 'standard')
    assert.deepEqual((await op(a, 'view')).ids, ['device'])
    await ctx.workingDirectory.set(a, local + '/sub', new AbortController().signal)
    assert.equal(ctx.workingDirectory.get(b.session), local)
    const [second] = await send(b)
    assert.deepEqual(roles(second), alpha)
    assert(!has(second, 'CONTEXT_DEVICE_TEST') && has(second, 'DEFAULT_LAB'))
    await assert.rejects(choose(b, ['arch-b']), /首轮/)
    await assert.rejects(choose(b, []), /首轮/)
    await assert.rejects(p.select(b, 'standard'), (e) => e.code === 'agent-preset/locked')
    await choose(b, ['req', planId])
    assert((await admit(b)).includes('skill'))
    mounted(b, 'dsh-studio')
    ok('context only / default opt-out / two sessions / post-turn lock')
    const fresh = await create()
    const inherit = await op(fresh, 'inherit', { source: b.id, version: v.version })
    assert.equal(inherit.project, v.project)
    assert.equal(inherit.version, v.version)
    assert.deepEqual(inherit.ids, [])
    assert(!fresh.session.deriveMessages().length)
    await choose(fresh, ['arch-b'])
    const un = await choose(fresh, [])
    assert(un.preset.consistent)
    mounted(fresh, 'standard')
    await assert.rejects(choose(fresh, ['req', 'arch-b']))
    await assert.rejects(choose(fresh, ['standard', 'design']))
    const bind = cache.bind
    cache.bind = () => {
      throw Error('simulated transaction failure')
    }
    await assert.rejects(choose(fresh, ['req']), /transaction/)
    cache.bind = bind
    mounted(fresh, 'standard')
    assert.deepEqual((await op(fresh, 'view')).ids, [])
    ok('new session, restore, invalid input and rollback')
    const todos = (a) => ctx.sessionProjections.stateOf(a.session, 'todos')
    const flow = await create(),
      otherFlow = await create()
    const initial = await choose(flow, ['standard'])
    await choose(otherFlow, ['standard'])
    assert.equal(initial.flow.state, 'ready')
    assert.equal(initial.flow.steps.length, 4)
    assert(initial.flow.steps[1].approval)
    const dbg = await op(flow, 'debug', { enabled: true })
    assert.match(dbg.debug.preview.workflow, /design.md/)
    assert.equal(todos(flow), null)
    const listAt = (n) =>
      initial.flow.steps.map(({ content }, i) => ({
        content,
        status: i < n ? 'completed' : i === n ? 'in_progress' : 'pending',
      }))
    queue.push(['todo_write', { todos: listAt(1) }])
    const [startFlow, updateFlow] = await send(flow)
    assert.equal(count(content(startFlow), '【工作流·标准特性开发】'), 1)
    assert.equal(count(content(updateFlow), '【工作流·标准特性开发】'), 1)
    assert.deepEqual(names(startFlow), groups['standard-local'])
    assert.deepEqual(roles(startFlow), native)
    assert.deepEqual(todos(flow), listAt(1))
    assert.equal(todos(otherFlow), null)
    assert.equal((await op(flow, 'view')).debug.actual.workflow, dbg.debug.preview.workflow)
    const writes = () => flow.session.snapshotEvents().filter((e) => e.type === 'todo/write')
    assert.equal(writes().length, 2)
    assert.deepEqual(writes()[0].data.todos, listAt(0))
    await choose(flow, ['standard', 'device'])
    await send(flow, '继续')
    assert.deepEqual(todos(flow), listAt(1))
    assert.equal(writes().length, 3)
    queue.push(['todo_write', { todos: listAt(4) }])
    await send(flow)
    assert.equal((await op(flow, 'view')).flow.state, 'completed')
    await send(flow, '另一个问题')
    assert.equal(todos(flow), null)
    assert.equal((await op(flow, 'view')).debug.actual.workflow, '')
    await choose(flow, [])
    await choose(flow, ['standard'])
    await send(flow)
    assert.deepEqual(todos(flow), listAt(0))
    ok('workflow selection, runtime context, native progress, isolation, resume, completion and restart')
    queue.push(['todo_write', { todos: [{ content: 'unrelated', status: 'completed' }] }])
    await send(otherFlow)
    assert.equal((await op(otherFlow, 'view')).flow.state, 'detached')
    await send(otherFlow)
    assert.equal(todos(otherFlow), null)
    ok('foreign lists detach instead of being overwritten')
    for (const mode of ['standard', 'ptc']) {
      const combined = await create(mirror, mode)
      await choose(combined, ['design', 'req', planId, 'device'])
      const [request] = await send(combined)
      assert(
        has(request, '【工作流·独立方案设计】') &&
          has(request, 'CONTEXT_DEVICE_TEST') &&
          has(request, 'executing-plans'),
      )
      assert.deepEqual(roles(request), [0, 1, 0])
      assert.deepEqual(names(request), mode === 'ptc' ? ['run_code'] : groups['standard-ssh'])
      assert.equal(todos(combined).length, 2)
      ok(mode + ' workflow with SSH, expert, context and skill')
    }
    // Exercise the exact RPC used by the slash menu. Keep a second session
    // warm in the same directory and simulate a client caching both results.
    const slash = await create(),
      neighbor = await create()
    await choose(slash, [])
    const menus = new Map()
    async function menu(agent) {
      if (!menus.has(agent.id)) {
        const { skills } = await ctx.sessionSkillCatalog.list(
          { sessionId: agent.id },
          new AbortController().signal,
        )
        menus.set(
          agent.id,
          skills.map((skill) => skill.name),
        )
      }
      return menus.get(agent.id)
    }
    const dispose = ctx.on('agent-preset/selected', (id) => {
      menus.delete(id)
    })
    const originalMenu = await menu(slash)
    const originalNeighbor = await menu(neighbor)
    assert(originalMenu.includes('native-probe') && !originalMenu.includes('cpp-code-review'))
    await send(slash)
    const selectedMenu = await choose(slash, ['review', 'private', 'modelonly'])
    assert.deepEqual(selectedMenu.slashNames, ['cpp-code-review', 'private-plan'])
    const loaded = await menu(slash)
    assert(
      loaded.includes('native-probe') &&
        loaded.includes('cpp-code-review') &&
        loaded.includes('private-plan'),
    )
    assert(!loaded.includes('model-only'))
    assert.equal(await menu(neighbor), originalNeighbor)
    await assert.rejects(choose(slash, ['extra']), /冲突/)
    assert.equal(await menu(slash), loaded)
    await choose(slash, ['review', 'private', 'modelonly', 'device'])
    assert.equal(await menu(slash), loaded)
    await choose(slash, [])
    assert.deepEqual(await menu(slash), originalMenu)
    assert(!slash.session.snapshotEvents().some((e) => e.type === 'agent-preset/selected'))
    mounted(slash, 'standard')
    dispose()
    ok('warm slash menu refresh, ZIP, visibility flags, session isolation and locked preset')
    const skill = await create()
    await op(skill, 'project', { project: v.project })
    await op(skill, 'select', { ids: [planId], excluded: ['product-a'] })
    const preview = await op(skill, 'debug', { enabled: true })
    assert(preview.tools.includes('skill') && !preview.tools.includes('studio_read_skill'))
    assert(!JSON.stringify(preview.debug.preview).includes('SKILL_BODY_TEST'))
    queue.push(['skill', { name: 'executing-plans' }])
    const [sq, sr] = await send(skill)
    assert.deepEqual(roles(sq), native)
    assert(!has(sq, 'DEFAULT_LAB') && !content(sq).includes('SKILL_BODY_TEST'))
    assert(content(sr).includes('SKILL_BODY_TEST'))
    const catalog = (q) =>
      q.messages
        .flatMap((m) => m.content)
        .filter((x) => x.text?.includes('<available_skills>'))
        .at(-1)?.text || ''
    assert(!sq.system.includes('executing-plans'))
    assert(catalog(sq).includes('executing-plans') && catalog(sq).includes('native-probe'))
    assert.equal(count(catalog(sq), 'executing-plans'), 1)
    assert(catalog(sq).includes('executing-plans`: Use when executing an implementation plan.'))
    assert(!catalog(sq).includes('studio-') && !JSON.stringify(sq).includes(planId.slice(6)))
    assert(!catalog(first).includes('executing-plans'))
    assert(!catalog(second).includes('executing-plans'))
    assert.deepEqual(names(sq), groups['standard-local'])
    assert.equal((await op(skill, 'view')).debug.actual.reads[0].text, 'SKILL_BODY_TEST')
    await choose(skill, [])
    assert(!(await ctx.skills.get('executing-plans', { scope: skill, cwd: local })))
    const [removed] = await send(skill)
    assert(!catalog(removed).includes('executing-plans') && catalog(removed).includes('native-probe'))
    ok('skill only, lazy fetch, tool removal')
    const restricted = await create()
    await choose(restricted, ['private'])
    const [hidden] = await send(restricted)
    assert(!has(hidden, 'private-plan') && !has(hidden, 'PRIVATE_PLAN_BODY'))
    const [explicit] = await send(restricted, '使用 /private-plan')
    assert(has(explicit, 'PRIVATE_PLAN_BODY'))
    ok('user-only skill stays out of the model catalog until explicit invocation')
    const comb = await create(mirror)
    const cv = await choose(comb, ['arch-b', 'device', planId, 'product-a', 'console', 'check'])
    assert.equal(new Set(cv.linked).size, 5)
    assert.equal(cv.linked.length, 5)
    assert.match(cv.sources.device, /关联、手动选择/)
    assert.match(cv.sources['product-a'], /项目默认、手动选择/)
    const [cb] = await send(comb)
    assert.deepEqual(roles(cb), beta)
    assert.equal(count(content(cb), 'CONTEXT_DEVICE_TEST'), 1)
    assert.equal(count(content(cb), 'DEFAULT_LAB'), 1)
    assertRemote(cb)
    assert.deepEqual(names(cb), groups['standard-ssh'])
    ok('agent plus multiple context and skill dependencies, deduplication and sources')
    // Share one workspace and one provider across native and Studio sessions.
    assert.equal(await ctx.skills.get('executing-plans', { cwd: local }), undefined)
    const twin = await create()
    await choose(twin, [planId])
    const [other] = await send(twin, '使用 /executing-plans')
    assert(has(other, 'SKILL_BODY_TEST') && has(other, '<skill_content name="executing-plans">'))
    assert.equal(await ctx.skills.get('executing-plans', { scope: skill, cwd: local }), undefined)
    await assert.rejects(choose(twin, [planId, 'duplicate']), /冲突/)
    await assert.rejects(choose(twin, ['extra']), /冲突/)
    assert.deepEqual((await op(twin, 'view')).ids, [planId])
    assert.match((await ctx.skills.get('extra', { scope: twin, cwd: local })).content, /NATIVE_BODY_614/)
    ok('explicit slash, collision rejection, same-workspace isolation and no global exposure')
    const stale = await op(twin, 'view')
    await choose(twin, ['stream'])
    await assert.rejects(op(twin, 'select', { ids: [planId], selection: stale.selection }), /选择已更新/)
    assert.deepEqual((await op(twin, 'view')).ids, ['stream'])
    ok('stale panel cannot overwrite a newer selection')
    for (const mode of ['standard', 'ptc']) {
      for (const expert of [false, true]) {
        const joint = await create(mirror, mode)
        await choose(joint, expert ? ['arch-b', planId, 'device'] : [planId, 'device'])
        const arg = { name: 'executing-plans' }
        queue.push(
          mode === 'ptc'
            ? [
                'run_code',
                {
                  code: 'return await tools.skill(' + JSON.stringify(arg) + ')',
                  description: 'Load Studio skill through DSH',
                },
              ]
            : ['skill', arg],
        )
        const [x, y] = await send(joint)
        assertRemote(x)
        assert.deepEqual(roles(x), expert ? beta : native)
        assert.equal(count(catalog(x), 'executing-plans'), 1)
        assert(catalog(x).includes('native-probe'))
        assert(!x.system.includes('executing-plans') && !has(x, 'SKILL_BODY_TEST'))
        assert.equal(count(content(x), 'CONTEXT_DEVICE_TEST'), 1)
        assert(JSON.stringify(results(y)).includes('SKILL_BODY_TEST'))
        assert.deepEqual(names(x), mode === 'ptc' ? ['run_code'] : groups['standard-ssh'])
        ok(mode + ' SSH / ' + (expert ? 'expert' : 'native') + ' / shared catalog and on-demand body')
      }
    }
    const zip = await create()
    await choose(zip, ['review'])
    const tool = 'studio_read_resource'
    queue.push(
      ['skill', { name: 'cpp-code-review' }],
      [tool, { name: 'cpp-code-review', path: 'cpp-code-review/references/checklist.md' }],
      [tool, { name: 'cpp-code-review', path: '../other' }],
      [tool, { name: 'cpp-code-review', path: 'cpp-code-review/SKILL.md' }],
    )
    const [z0, z1, z2, z3, z4] = await send(zip)
    assert(names(z0).includes(tool) && !has(z0, '审查步骤'))
    assert.match(JSON.stringify(results(z1)), /审查步骤/)
    assert(!content(z1).includes('审查清单'))
    assert.match(JSON.stringify(results(z2)), /审查清单/)
    assert(results(z3).at(-1).is_error && results(z4).at(-1).is_error)
    await choose(zip, [])
    assert(!(await admit(zip)).includes(tool))
    ok('real ZIP, lazy attachments, traversal and entry bypass denied, helper removed')
    const literal = await create()
    await choose(literal, ['qa'])
    const [raw] = await send(literal)
    assert(raw.system.includes('QA {{model}} {{literal}}') && !raw.system.includes('coding agent powered'))
    ok('native persona receives literal text without nested interpolation')
    const ro = await create(mirror)
    ctx.permissionPresets.set(ro.session, 'read-only')
    await choose(ro, ['req'])
    assert.equal(ctx.permissionPresets.current(ro.session), 'read-only')
    queue.push(['rw_exec', { command: 'pwd' }])
    const denied = results((await send(ro)).at(-1))[0]
    assert(denied.is_error && JSON.stringify(denied).includes('read-only'))
    ok('SSH read-only denial')
    await ctx.workingDirectory.set(ro, mirror + '/work', new AbortController().signal)
    const roNew = await create(mirror)
    await op(roNew, 'inherit', { source: ro.id, version: v.version })
    assert.equal(ctx.permissionPresets.current(roNew.session), 'read-only')
    assert.equal(ctx.workingDirectory.get(roNew.session), mirror + '/work')
    assert.equal(roNew.session.header.cwd, mirror)
    ok('new session retains read-only and cwd while keeping SSH anchor')
    const plan = await create()
    p.serviceFor(plan, 'planMode').set(plan, true)
    await choose(plan, ['req', 'standard'])
    const [pb] = await send(plan)
    assert(has(pb, 'You are in plan mode') && names(pb).includes('exit_plan_mode'))
    assert.equal(todos(plan), null)
    assert(!has(pb, '【工作流·'))
    ok('plan mode retained')
    const m = await create(local, 'minimal')
    await assert.rejects(choose(m, ['req']), /不支持/)
    await assert.rejects(choose(m, [planId]), /skill/)
    mounted(m, 'minimal')
    ok('minimal remains restricted')
    const cold = mirror + '-cold'
    cpSync(mirror, cold, { recursive: true })
    const remoteExpert = await create(cold)
    await choose(remoteExpert, ['req'])
    queue.push(['rw_read_file', { path: 'probe.txt' }], ['rw_exec', { command: 'pwd' }])
    const coldList = await send(remoteExpert)
    for (const q of coldList) {
      assert.deepEqual(
        roles(q).map((x) => Number(x > 0)),
        alpha,
      )
      assert(!has(q, 'coding agent powered'))
    }
    ok('cold SSH index refresh only one distinct expert')
    const alt = await create()
    await choose(alt, ['req'])
    alt.ctx.systemPrompt.section({ name: 'test:persona', order: 42, text: 'OTHER_ROLE' })
    const before = requests.length
    await assert.rejects(send(alt))
    assert.equal(requests.length, before)
    const takeover = await create()
    await choose(takeover, ['req'])
    takeover.ctx.systemPrompt.section({ name: 'test:complete', order: 42, text: 'COMPLETE', complete: true })
    await assert.rejects(send(takeover))
    assert.equal(requests.length, before)
    ok('conflicting role and complete override block before model endpoint')
    const duplicate = await create()
    await choose(duplicate, ['req'])
    const inspected = await op(duplicate, 'debug', { enabled: true })
    duplicate.ctx.systemPrompt.section({
      name: 'test:duplicated',
      order: 50,
      text: inspected.debug.preview.section,
      interpolate: false,
    })
    await assert.rejects(send(duplicate))
    assert.equal(requests.length, before)
    assert.equal((await op(duplicate, 'view')).promptCheck?.matched, false)
    ok('repeated Studio section blocked and reported before model endpoint')
  }
  {
    // Use the real Web picker endpoints against the temporary loopback SSH server.
    const origin = ctx.webServer.getOrigin()
    const login = await fetch(ctx.connection.authenticatedUrl(origin), { redirect: 'manual' })
    assert.equal(login.status, 303)
    const cookie = login.headers.get('set-cookie').split(';')[0]
    const request = async (route, body) => {
      const response = await fetch(origin + '/dsh-remote/' + route, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok)
        throw Error(route + ' ' + response.status + ' ' + (await response.text()).slice(0, 160))
      return response.json()
    }
    const checkout = root + '/mapped checkout'
    mkdirSync(checkout + '/sub', { recursive: true })
    const earlier = await create(checkout)
    const machineId = 'machine'
    const { mapping } = await request('mappings', {
      action: 'save',
      localPath: checkout,
      remotePath,
      machineId,
    })
    const picked = await request('mirror', {
      machineId,
      path: remotePath,
      mappingId: mapping.id,
      mappingRevision: mapping.revision,
    })
    assert.equal(picked.localMirror, checkout)
    assert.equal((await ctx.workspaceRegistry.resolveByPath(checkout)).path, checkout)
    assert(!(await admit(earlier)).includes('rw_read_file'))
    for (const preset of ['standard', 'ptc']) {
      const mapped = await create(picked.localMirror, preset)
      if (preset === 'ptc') await chooseAgent(mapped, ['req'], 'dsh-studio-ptc')
      assert.equal(mapped.session.header.cwd, checkout)
      assert.equal(ctx.workingDirectory.get(mapped.session), checkout)
      const status = await request('resolve-mirror?sessionId=' + mapped.id)
      assert.equal(status.remotePath, remotePath)
      assert.equal(status.mirror.dir, checkout)
      assert((await admit(mapped)).includes('rw_read_file'))
      if (preset === 'standard') {
        queue.push(['working_directory', { cd: 'sub' }], ['rw_exec', { command: 'pwd' }])
      }
      const steps = await send(mapped)
      assert(has(steps[0], 'Current working directory: "' + checkout + '"'))
      for (const step of steps) {
        assert(has(step, 'Remote working directory: "' + remotePath + '"'))
        assert(has(step, 'Local mirror checkout: "' + checkout + '"'))
      }
      if (preset === 'standard') {
        assert.equal(ctx.workingDirectory.get(mapped.session), checkout + '/sub')
        assert(JSON.stringify(results(steps.at(-1)).at(-1)).includes(remotePath))
      }
    }
    ok('mapped workspace uses the real checkout and keeps its SSH root across cwd and preset changes')
  }
  await (
    await import('./mcp.mjs')
  ).exerciseMcp({ ctx, post, op, create, send, admit, queue, mirror, local, ok, has, names, results })
  console.log('Passed', passed, 'checks with', requests.length, 'requests')
  await close()
  await ctx.fiber.dispose()
  process.exit(0)
} catch (e) {
  console.error(e, e.cause, e.errors?.slice(0, 3))
  process.exit(1)
}
