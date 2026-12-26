import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountClient } from './harness/render.js'
import { createHost, machine } from './harness/plugin-host.js'
import { startFakeSsh } from './harness/fake-ssh.js'

const response = (body, status = 200) => ({ status, ok: status === 200, json: async () => body })
const server = { id: 'dev', host: 'dev', username: 'me', port: 22 }
const success = { ok: true, user: 'me', host: 'dev', latencyMs: 0 }
const settings = probe => mountClient({ fetch: async url => {
  if (url.endsWith('/machines')) return response({ machines: [server] })
  if (url.endsWith('/mappings')) return response({ mappings: [] })
  if (url.endsWith('/test-connect')) return probe()
  throw new Error('unexpected request ' + url)
} })
const editor = (ui, tree) => ui.components(tree).find(x => x.type.name === 'SettingsEditor').props

test('SSH rejection is HTTP 200 with ok:false and reaches both settings surfaces as a failure', async t => {
  const ssh = await startFakeSsh({ rejectAll: true })
  t.after(() => ssh.close())
  const host = await createHost({ machines: [machine(ssh.machine({ id: 'fixture' }))] })
  t.after(() => host.dispose())
  const ui = mountClient({ fetch: async (url, opts) => {
    const result = await host.call(url, { method: opts.method, body: JSON.parse(opts.body || '{}') })
    return response(result.json, result.status)
  } })
  t.after(() => ui.dispose())
  const rejected = await host.call('/dsh-remote/test-connect', { body: { id: 'fixture' } })
  assert.equal(rejected.status, 200)
  assert.equal(rejected.json.ok, false)
  assert.ok(rejected.json.error)
  const check = tree => {
    const text = ui.text(tree)
    assert.match(text, /连接失败/)
    assert(text.includes(rejected.json.error), text)
    assert.doesNotMatch(text, /连接成功|undefined/)
  }
  let tree = await ui.settle()
  await ui.button(tree, /^测试连接$/).el.props.onClick()
  tree = await ui.settle()
  check(tree)
  tree = await ui.click(tree, /^编辑$/)
  await ui.button(editor(ui, tree).footer, /^测试连接$/).el.props.onClick()
  check(editor(ui, await ui.settle()).children)
})

test('a successful SSH probe displays the address returned by the host', async t => {
  const ssh = await startFakeSsh()
  t.after(() => ssh.close())
  const host = await createHost({ machines: [machine(ssh.machine({ id: 'dev' }))] })
  t.after(() => host.dispose())
  const ui = settings(async () => {
    const result = await host.call('/dsh-remote/test-connect', { body: { id: 'dev' } })
    return response(result.json, result.status)
  })
  t.after(() => ui.dispose())
  await ui.button(await ui.settle(), /^测试连接$/).el.props.onClick()
  assert.match(ui.text(await ui.settle()), /连接成功（root@127\.0\.0\.1，\d+ms）/)
})

test('only explicit successful probes show the returned address and latency, and retry replaces errors', async t => {
  let result
  const ui = settings(() => result)
  t.after(() => ui.dispose())
  let tree = await ui.settle()
  for (result of [response({}), response(null), response({ ok: true }), response({ ...success, ok: false }),
    response({ error: 'network' }, 502), response({ ...success, error: 'inconsistent' })]) {
    tree = await ui.click(tree, /^测试连接$/)
    assert.match(ui.text(tree), /连接失败/)
    assert.doesNotMatch(ui.text(tree), /连接成功|undefined/)
  }
  result = response(success)
  tree = await ui.click(tree, /^测试连接$/)
  assert.match(ui.text(tree), /连接成功（me@dev，0ms）/)
  assert.doesNotMatch(ui.text(tree), /连接失败/)
})

test('editing the host clears success and invalidates in-flight results for the previous host', async t => {
  let result = response(success)
  const ui = settings(() => result)
  t.after(() => ui.dispose())
  const form = async () => editor(ui, await ui.settle())
  const edit = async host => ui.inputs((await form()).children).find(x => x.placeholder === 'IP or hostname')
    .onChange({ target: { value: host } })
  const testButton = async () => ui.button((await form()).footer, /^测试连接$/).el.props
  await ui.click(await ui.settle(), /^编辑$/)
  await (await testButton()).onClick()
  assert.match(ui.text((await form()).children), /连接成功/)
  await edit('next')
  assert.doesNotMatch(ui.text((await form()).children), /连接成功/)
  let release
  result = new Promise(resolve => { release = resolve })
  const pending = (await testButton()).onClick()
  await edit('last')
  result = response({ ok: false, error: 'timeout' })
  await (await testButton()).onClick()
  release(response(success))
  await pending
  const text = ui.text((await form()).children)
  assert.match(text, /连接失败.*timeout/)
  assert.doesNotMatch(text, /连接成功/)
})

test('remote explorer uses the clicked row as the rc.5 menu anchor, even when clicking a child icon', async t => {
  let Tab
  function Menu() {}
  const ui = mountClient({
    menu: Menu,
    services: { betterSidebar: { registerTab(tab) { Tab = tab.component; return () => {} } } },
    fetch: async url => {
      if (url.includes('/resolve-mirror')) return response({ remotePath: '/project' })
      if (url.endsWith('/status')) return response({ connected: true, workspace: '/project' })
      if (url.includes('/ls?')) return response({ items: [{ type: 'dir', name: 'src' }, { type: 'file', name: 'a.js' }] })
      throw new Error(url)
    },
  })
  t.after(() => ui.dispose())
  const render = () => ui.settleComponent(Tab, { scope: { cwd: '/local' }, tab: {} })
  let tree = await render()
  for (const [title, top] of [['/project', 42], ['/project/src', 90], ['/project/a.js', 186]]) {
    const node = ui.elements(tree).find(el => el.props.title === title && el.props.onContextMenu)
    const row = { getBoundingClientRect: () => ({ top, height: 26, left: 790 }) }
    node.props.onContextMenu({ currentTarget: row, target: {}, clientX: 860, clientY: top + 10,
      preventDefault() {}, stopPropagation() {} })
    tree = await render()
    const menu = ui.components(tree).find(el => el.type === Menu).props
    const anchor = ui.elements(tree).find(el => el.type === 'span' && el.ref === menu.anchorRef)
    assert.equal(menu.portal, true)
    assert.equal(menu.returnFocus(), row)
    assert.equal(anchor.props.style.position, 'fixed')
    assert.equal(anchor.props.style.top, top)
    assert.equal(anchor.props.style.height, 26)
    assert.equal(anchor.props.style.left, 860)
    menu.onClose()
    tree = await render()
    assert.ok(!ui.components(tree).some(el => el.type === Menu))
  }
})
