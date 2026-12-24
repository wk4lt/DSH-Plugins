const sampleZip =
  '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'
const $ = (id) => document.getElementById(id),
  esc = (s) =>
    String(s)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
const icons = {
  plug: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4',
  logo: 'M2 7 12 2l10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
  plus: 'M12 4v16M4 12h16',
  chat: 'M4 4h16v13H9l-5 4z',
  work: 'M3 4h18v16H3zM3 9h18M9 9v11',
  box: 'M12 2 2 7v10l10 5 10-5V7zM2 7l10 5 10-5M12 12v10',
  tick: 'M4 12l5 5L20 6',
  file: 'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h5',
  send: 'M12 20V4M5 11l7-7 7 7',
  back: 'M4 10h11a6 6 0 0 1 0 12M10 4l-6 6 6 6',
  next: 'M9 5l7 7-7 7',
  folder: 'M2 5h8l2 3h10v12H2z',
  menu: 'M3 5h18M3 12h18M3 19h18',
  down: 'M12 3v13M6 10l6 6 6-6M3 17v4h18v-4',
  close: 'M5 5l14 14M5 19 19 5',
  search: 'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6',
  arch: 'M8 2h8v6H8zM3 16h7v6H3zM14 16h7v6h-7zM12 8v4M6 16v-4h12v4',
  code: 'M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18',
  test: 'M12 2l9 4v6q0 6-9 10-9-4-9-10V6zM8 12l3 3 5-6',
  copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  refresh: 'M21 11a9 9 0 1 0-2 7M21 4v7h-7',
  settings: 'M4 7h4m4 0h8M4 17h9m4 0h3M8 5h4v4H8zM13 15h4v4h-4z',
}
const ic = (k) =>
  k
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="' +
      icons[k] +
      '"/></svg>'
    : ''
const btn = (l, fn, c = '', i = '', title = '') =>
  '<button type="button" class="' +
  c +
  '" onclick="' +
  fn +
  '" ' +
  (title ? 'aria-label="' + title + '" title="' + title + '"' : '') +
  '>' +
  ic(i) +
  l +
  '</button>'
let db = [],
  rev = 0,
  draft,
  filter = 'Workflow',
  q = ''
const types = ['Workflow', 'Agent', 'Skill', 'Context', 'MCP'],
  iconsBy = ['arch', 'chat', 'code', 'file', 'plug'],
  desc = ['编排步骤与交接', '绑定知识与技能', '提供操作方法', '提供项目知识', '连接项目工具']
const get = (id) => db.find((a) => a.id === id),
  by = (t) => db.filter((a) => a.type === t),
  admin = () => location.hash !== '#skill-preview'
const label = (a) =>
  '<span class="tag t' +
  types.indexOf(a.type) +
  '">' +
  ic(iconsBy[types.indexOf(a.type)]) +
  a.type +
  '</span>'
const folder = (f) => f || '默认'
const show = (h) => {
  $('modal').innerHTML = h
  $('modal').showModal()
}
const head = (t) =>
  '<div class="row between"><h2>' + t + '</h2>' + btn('', 'dismiss()', 'flat', 'close', '关闭') + '</div>'
function dismiss() {
  if ($('stored')) {
    pack = null
    reading++
    $('modal').innerHTML = ''
  }
  $('modal').close()
}

let published = 0,
  page = '',
  initial = '',
  ready = false
const areas = [
  ['projects', '项目概览', 'work', '项目资料与资产统计'],
  ['Workflow', 'Workflow', 'arch', '编排执行步骤与交付内容'],
  ['Agent', 'Agent', 'chat', '维护专家指令和关联资产'],
  ['Context', 'Context', 'file', '管理项目知识与开发规范'],
  ['Skill', 'Skill', 'box', '查看技能包、脚本和模板'],
  ['MCP', 'MCP', 'plug', '管理项目工具服务与连接地址'],
  ['versions', '版本管理', 'refresh', '发布草稿、对比历史内容或恢复指定版本'],
  ['settings', '系统设置', 'settings', '服务连接与访问控制'],
]
const changed = () => draft && JSON.stringify(draft) !== initial
let project,
  projects = [],
  loading = false,
  timer
function toast(msg, kind = '') {
  if ($('modal').open && kind === 'error') {
    let error = $('modal').querySelector('.dialogError')
    if (!error) {
      error = document.createElement('p')
      error.className = 'dialogError'
      error.setAttribute('role', 'alert')
      $('modal').append(error)
    }
    error.textContent = msg
    return
  }
  const n = $('notice')
  n.hidden = false
  n.textContent = msg
  n.className = kind
  clearTimeout(timer)
  timer = setTimeout(() => (n.hidden = true), 4200)
}
function send(path, b) {
  return adminRequest('/api/admin/projects' + path, b)
}
async function adminRequest(path, b) {
  const res = await fetch(path, {
    method: b ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(b),
  })
  const v = await res.json()
  if (res.status === 401 && path !== '/api/admin/login') {
    showLogin('登录已失效，请重新登录')
  }
  if (!res.ok) throw Error(v.error || '服务请求失败')
  return v
}
function api(path, b) {
  const id = project.id
  return send('/' + id + (path ? '/' + path : ''), b).then((v) => {
    if (project?.id !== id || loading) throw Error('已切换项目，请刷新后检查')
    return v
  })
}
function showLogin(message = '') {
  ready = false
  dismiss()
  document.body.classList.add('locked')
  $('contents').hidden = true
  $('switcher').hidden = true
  $('login').hidden = false
  $('key').value = ''
  $('loginError').textContent = message
  $('passwordForm').reset()
}
async function unlock() {
  const button = $('login').querySelector('button')
  button.disabled = true
  $('loginError').textContent = ''
  try {
    await adminRequest('/api/admin/login', { username: $('username').value.trim(), password: $('key').value })
    $('key').value = ''
    await bootstrap()
  } catch (e) {
    showLogin(e.message)
  } finally {
    button.disabled = false
  }
}
async function logout() {
  if (changed() && !confirm('退出会丢弃未保存的修改，继续？')) return
  await adminRequest('/api/admin/logout', {})
  draft = null
  location.reload()
}
async function changePassword() {
  const newPassword = $('newPassword').value
  if (newPassword !== $('confirmPassword').value) return toast('两次输入的新密码不一致', 'error')
  const button = $('passwordForm').querySelector('button')
  button.disabled = true
  try {
    await adminRequest('/api/admin/password', { password: $('oldPassword').value, newPassword })
    $('passwordSettings').open = false
    showLogin()
    toast('密码已修改，请使用新密码登录', 'success')
  } finally {
    button.disabled = false
  }
}
async function bootstrap() {
  sessionStorage.removeItem('studioKey')
  const session = await adminRequest('/api/admin/session')
  if (!session.user)
    return showLogin(session.configured ? '' : '请在服务器本机初始化管理员密码，详见后台安装说明。')
  const health = await (await fetch('/api/health')).json()
  $('access').textContent = '管理员 · ' + session.user
  $('readAuth').textContent = health.readAuthRequired ? '已启用读取鉴权' : '未启用，已发布资产可匿名读取'
  $('origin').textContent = location.origin
  projects = (await send('')).projects
  document.body.classList.remove('locked')
  $('login').hidden = true
  $('contents').hidden = false
  $('switcher').hidden = false
  const last = sessionStorage.getItem('studioProject')
  await switchProject(projects.find((x) => x.id === last)?.id || projects[0]?.id)
}
function options(list, selected) {
  return list
    .map(
      (p) =>
        '<option value="' +
        esc(p.id) +
        '" ' +
        (p.id === selected ? 'selected' : '') +
        '>' +
        esc(p.name) +
        '</option>',
    )
    .join('')
}
async function switchProject(id) {
  const picker = $('picker')
  if (loading || (changed() && !confirm('切换项目将放弃未保存的编辑，继续？'))) {
    picker.value = project?.id || ''
    return
  }
  loading = true
  picker.disabled = true
  $('panel').inert = true
  try {
    const next = id ? await send('/' + id) : null
    project = next
    db = next?.assets || []
    rev = next?.revision || 0
    published = next?.published || 0
    draft = null
    initial = ''
    incoming = null
    q = ''
    ready = true
    sessionStorage.setItem('studioProject', id || '')
    picker.innerHTML = projects.length ? options(projects, id) : '<option>暂无项目</option>'
  } finally {
    loading = false
    picker.disabled = !projects.length
    $('panel').inert = false
    picker.value = project?.id || ''
  }
  await navigate()
}
function overview() {
  const target = $('projects')
  if (!project) {
    target.innerHTML =
      '<article class="sheet welcome"><h2>创建第一个项目</h2><p>每个项目独立管理工作流、专家、知识、技能和 MCP 服务。只需填写名称即可开始。</p>' +
      btn('新建项目', 'projectForm(true)', 'btn btn-primary', '') +
      '</article>'
    return
  }
  target.innerHTML =
    '<article class="sheet"><div class="releaseHead"><h2>' +
    esc(project.name) +
    '</h2>' +
    btn('编辑信息', 'projectForm(false)', 'btn btn-secondary') +
    '</div><p>' +
    esc(project.summary || '暂无项目简介') +
    '</p><div class="overviewGrid">' +
    areas
      .filter(([t]) => types.includes(t))
      .map(
        ([t, _, icon, hint]) =>
          '<a href="#' +
          t.toLowerCase() +
          '">' +
          ic(icon) +
          '<strong>' +
          t +
          '</strong><b>' +
          by(t).length +
          '</b><span>' +
          hint +
          '</span></a>',
      )
      .join('') +
    '</div></article>' +
    '<article class="sheet"><div class="releaseHead"><h2>' +
    (published ? '已发布 v' + published : '尚未发布') +
    '</h2>' +
    btn('发布版本', 'publishAssets()', 'btn btn-primary') +
    '</div><p>' +
    (project.publishedDraft === rev
      ? '客户端可读取当前版本。'
      : '修改已保存在项目草稿中，发布后新对话才会使用。') +
    '</p><div class="releaseHead"><div>' +
    btn('从其他项目复制', 'copyForm()', 'btn btn-secondary') +
    ' ' +
    btn('导入资产', 'guide()', 'btn btn-secondary') +
    ' ' +
    btn('导出草稿', 'download()', 'btn btn-secondary') +
    '</div><a href="#versions">查看发布记录 →</a></div></article>'
}
function projectForm(create) {
  const a = create ? {} : project
  show(
    head(create ? '新建项目' : '编辑项目') +
      '<form class="projectForm" onsubmit="event.preventDefault();submitProject(' +
      create +
      ',this)"><label>项目名称<input id="pname" maxlength="120" required placeholder="例如：设备网关" value="' +
      esc(a.name || '') +
      '"></label><label>项目简介（选填）<textarea id="summary" maxlength="1024" placeholder="用于区分项目，不会注入对话">' +
      esc(a.summary || '') +
      '</textarea></label><footer>' +
      btn('取消', 'dismiss()', 'flat') +
      '<button class="green">' +
      (create ? '创建项目' : '保存') +
      '</button></footer></form>',
  )
  $('pname').focus()
}
async function submitProject(create, form) {
  if (create && changed() && !confirm('新建项目后将放弃未保存的编辑，继续？')) return
  const info = { name: $('pname').value, summary: $('summary').value }
  const submit = form.querySelector('.green')
  submit.disabled = true
  try {
    const a = create ? await send('', info) : await api('', { ...info, revision: rev })
    projects = (await send('')).projects
    draft = null
    dismiss()
    history.replaceState(null, '', '#projects')
    await switchProject(a.id)
  } finally {
    submit.disabled = false
  }
}
function copyForm() {
  const list = projects.filter((a) => a.id !== project.id)
  if (!list.length) return toast('请先创建另一个项目')
  show(
    head('从其他项目复制') +
      '<div class="projectForm"><label>来源项目<select id="source" onchange="copyList()">' +
      options(list) +
      '</select></label><label>选择资产<select id="item"></select></label><p>会一并复制依赖项并生成独立 ID。复制的 Context 默认不自动加载。专家及技能依赖的 MCP 按目标项目逻辑名匹配。</p>' +
      btn('复制到当前草稿', 'copyAsset()', 'green') +
      '</div>',
  )
  copyList()
}
async function copyList() {
  const id = $('source').value,
    item = $('item')
  item.innerHTML = ''
  const v = await send('/' + id)
  if (!item.isConnected || $('source').value !== id) return
  item.dataset.rev = v.revision
  item.innerHTML =
    options(v.assets.map((a) => ({ ...a, name: a.type + ' · ' + a.folder + ' / ' + a.name }))) ||
    '<option value="">暂无资产</option>'
}
async function copyAsset() {
  if (!$('item').value) return
  const x = await api('copy', {
    revision: rev,
    from: $('source').value,
    asset: $('item').value,
    sourceRevision: Number($('item').dataset.rev),
  })
  db = x.assets
  rev = x.revision
  dismiss()
  overview()
  toast('已复制到当前项目')
}
addEventListener('unhandledrejection', (e) => toast(e.reason.message, 'error'))
addEventListener('beforeunload', (e) => {
  if (changed()) {
    e.preventDefault()
    e.returnValue = ''
  }
})

addEventListener('hashchange', navigate)
function navigation() {
  $('sections').innerHTML = areas
    .map(
      ([id, title, icon], i) =>
        (i === 1 ? '<small>研发资产</small>' : id === 'versions' ? '<small>管理</small>' : '') +
        '<a href="#' +
        id.toLowerCase() +
        '" ' +
        (page === id || (page === 'skill-preview' && id === 'Skill') ? 'aria-current="page"' : '') +
        '>' +
        ic(icon) +
        title +
        '</a>',
    )
    .join('')
}
async function navigate() {
  if (!ready || $('contents').hidden || loading) return
  const hash = !project && location.hash !== '#settings' ? 'projects' : location.hash.slice(1)
  const pick =
    hash === 'skill-preview'
      ? ['skill-preview', 'Skill 预览', 'box', '仅在浏览器中查看示例或本地文件']
      : areas.find(([id]) => id.toLowerCase() === hash) || (hash === 'assets' ? areas[1] : areas[0])
  const next = pick[0]
  if (next !== page && changed() && !confirm('放弃当前资产未保存的修改？')) {
    history.replaceState(null, '', '#' + page.toLowerCase())
    return
  }
  if (next !== page && next !== filter) {
    draft = null
    initial = ''
  }
  page = next
  dismiss()
  document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'))
  navigation()
  $('heading').textContent = pick[1]
  document.title = pick[1] + ' · DSH Studio'
  $('caption').textContent = pick[3]
  $('assetButtons').hidden = true
  $('assetButtons').innerHTML = ''
  for (const id of ['projects', 'settings', 'versions', 'root']) $(id).hidden = id !== page
  $('panel').scrollTop = 0
  if (page === 'projects') return overview()
  if (page === 'settings') return loadProbeSettings()
  $('root').innerHTML = ''
  if (page === 'skill-preview') {
    $('root').hidden = false
    return previewSample()
  }
  if (page === 'versions') return versions()
  if (filter !== page || !draft) choose(page, by(page)[0]?.id, true)
  else render()
}
async function removeAsset() {
  if (!confirm('从草稿中删除 ' + draft.name + '？')) return
  await save(db.filter((a) => a.id !== draft.id))
}
function render() {
  if (page !== filter) return
  $('root').hidden = false
  $('assetButtons').hidden = false
  $('assetButtons').innerHTML =
    '<small>草稿 #' +
    rev +
    ' · ' +
    (published ? '已发布 v' + published : '未发布') +
    '</small>' +
    (filter === 'Skill'
      ? '<a href="#skill-preview" class="btn btn-secondary">预览示例包</a><button class="btn btn-secondary" onclick="uploadSkill()">上传 Skill ZIP</button><button class="btn btn-secondary" onclick="pickDirectory()">上传文件夹</button><input type="file" id="skillDirectory" webkitdirectory multiple hidden onchange="previewDirectory(this)">'
      : '<button class="btn btn-ghost" onclick="guide()">导入</button><button class="btn btn-ghost" onclick="download()">导出</button><button class="btn btn-secondary" onclick="choose(filter)">新增 ' +
        filter +
        '</button>') +
    '<button class="btn btn-primary" onclick="publishAssets()">发布版本</button>'
  $('root').innerHTML = management()
  if (filter === 'MCP')
    $('root').querySelector('.mcpEditor').oninput = () => {
      $('discovery').replaceChildren()
      $('discovery').className = ''
    }
}
function matches(a) {
  return [a.name, a.id, folder(a.folder), a.type, a.key, a.url]
    .join(' ')
    .toLowerCase()
    .includes(q.toLowerCase())
}
function choose(t, id, force = false) {
  if (!force && changed() && !confirm('放弃当前资产未保存的修改？')) return
  filter = t
  q = ''
  draft = structuredClone(
    get(id) || {
      id: t.toLowerCase() + '-' + Date.now(),
      name: '',
      folder: '默认',
      type: t,
      content: '',
      ...(t === 'MCP'
        ? { key: '', url: '' }
        : t === 'Agent'
          ? { contexts: [], skills: [], mcps: [] }
          : t === 'Workflow'
            ? { steps: [] }
            : {}),
    },
  )
  if (draft.type === 'Agent') draft.mcps ??= []
  initial = JSON.stringify(draft)
  if (page !== t) {
    location.hash = t.toLowerCase()
    return
  }
  render()
}
function management() {
  return (
    '<div class="manage"><div class="layout"><aside><input placeholder="搜索资产" value="' +
    esc(q) +
    '" oninput="q=this.value;document.getElementById(\'list\').innerHTML=listing()"><div id="list">' +
    listing() +
    '</div></aside><article>' +
    editor() +
    (get(draft.id) ? '<hr>' + btn('删除资产', 'removeAsset()', 'flat') : '') +
    '</article></div></div>'
  )
}
function listing() {
  return (
    by(filter)
      .filter(matches)
      .map((a) =>
        btn(
          '<div>' + esc(a.name) + '<small>' + esc(folder(a.folder)) + '</small></div>',
          "choose(filter,'" + a.id + "')",
          a.id === draft.id ? 'active' : '',
        ),
      )
      .join('') || '<p>暂无匹配资产</p>'
  )
}
function field(title, key, value, multi = false) {
  return (
    '<label>' +
    title +
    (multi
      ? '<textarea oninput="' + key + '=this.value">' + esc(value) + '</textarea>'
      : '<input value="' + esc(value) + '" oninput="' + key + '=this.value">') +
    '</label>'
  )
}
function checks(options, values, key) {
  return options
    .map(
      ([v, n]) =>
        '<label class="opt"><input type="checkbox" value="' +
        esc(v) +
        '" ' +
        (values.includes(v) ? 'checked' : '') +
        ' onchange="changeSet(' +
        key +
        ',this)">' +
        esc(n) +
        '</label>',
    )
    .join('')
}
function changeSet(arr, el) {
  if (el.checked) arr.push(el.value)
  else arr.splice(arr.indexOf(el.value), 1)
}
function editor() {
  let a = draft
  if (filter === 'Skill' && !get(a.id))
    return '<div class="folderStart"><h3>从文件夹添加 Skill</h3><p>选择包含 SKILL.md 的目录，核对脚本和参考文件后再上传。</p>' +
      btn('选择文件夹', 'pickDirectory()', 'green', 'folder') + '</div>' + skillZone()
  const uses = db.filter(
    (x) =>
      x.steps?.some((s) => s.agent === a.id) ||
      x.skills?.includes(a.id) ||
      x.contexts?.includes(a.id) ||
      x.mcps?.includes(a.id) ||
      x.mcpKeys?.includes(a.key),
  )
  if (filter === 'Skill')
    return (
      label(a) +
      '<h2>' +
      esc(a.name) +
      '</h2><small>' +
      esc(folder(a.folder)) +
      '</small>' +
      (a.zip || a.directory
        ? '<div class="row skillActions">' +
          btn('预览文件 · ' + a.paths.length, 'previewStored()', 'green', 'file') +
          (a.zip ? btn('下载原始 ZIP', 'downloadSkill()', '', 'down') : '<small>来源 · 文件夹</small>') +
          '</div>'
        : '') +
      (a.mcpKeys?.length
        ? '<h3>依赖的 MCP</h3>' +
          a.mcpKeys
            .map(
              (k) =>
                '<p>' +
                esc(k) +
                ' · ' +
                esc(by('MCP').find((m) => m.key === k)?.name || '待配置，发布前请补齐') +
                '</p>',
            )
            .join('')
        : '') +
      '<pre class="skillText">' +
      esc(a.content) +
      '</pre><hr><small>引用此 Skill 的 Agent</small>' +
      uses.map((x) => btn(esc(x.name), "choose('Agent','" + x.id + "')", 'chip')).join('')
    )
  return (
    '<div class="row between">' +
    label(a) +
    '<small>' +
    a.id +
    '</small>' +
    btn('保存配置', 'save()', 'green', 'tick') +
    '</div><div class="pair">' +
    field('资产名称', 'draft.name', a.name) +
    field('分组', 'draft.folder', a.folder) +
    '</div>' +
    (filter === 'MCP'
      ? mcpEditor(a)
      : field(
          { Agent: '专家提示词', Workflow: '流程说明', Context: '注入正文', Skill: '技能说明' }[filter],
          'draft.content',
          a.content,
          true,
        )) +
    (filter === 'Context'
      ? '<label class="opt"><input type="checkbox" ' +
        (a.auto ? 'checked' : '') +
        ' onchange="draft.auto=this.checked">项目默认加载</label><p>选择此项目时自动注入，对话内相同条目只加载一次。</p>'
      : filter === 'Agent'
        ? ['Context', 'Skill', 'MCP']
            .map((t, i) => {
              let k = ['contexts', 'skills', 'mcps'][i]
              return (
                '<h3>' +
                ['直接注入 Context', '可调用 Skill', '连接 MCP 服务'][i] +
                '</h3>' +
                checks(
                  by(t).map((x) => [x.id, x.key ? x.name + ' · ' + x.key : x.name]),
                  a[k],
                  'draft.' + k,
                )
              )
            })
            .join('')
        : filter === 'Workflow'
          ? '<h3>执行顺序</h3><p>每步仅接收勾选的输入。更改产物名或顺序后，请重新检查引用。</p>' +
            a.steps.map(stepEditor).join('') +
            btn('添加步骤', 'addStep()', '', 'plus')
          : '') +
    '<hr><small>被以下资产引用</small><div class="row">' +
    (uses.map((x) => btn(esc(x.name), "choose('" + x.type + "','" + x.id + "')", 'chip')).join('') ||
      '暂无') +
    '</div>'
  )
}
function stepEditor(s, i) {
  let k = 'draft.steps[' + i + ']',
    opts = [
      ['$task', '原始任务'],
      ...draft.steps
        .slice(0, i)
        .filter((x) => x.output)
        .map((x) => [x.output, x.output]),
    ]
  let missing = s.inputs.filter((v) => !opts.some((o) => o[0] === v))
  return (
    '<div class="step"><div class="row between"><b>步骤 ' +
    (i + 1) +
    '</b><div>' +
    (i ? btn('↑', 'move(' + i + ',-1)', 'flat') : '') +
    (i < draft.steps.length - 1 ? btn('↓', 'move(' + i + ',1)', 'flat') : '') +
    btn('移除', 'draft.steps.splice(' + i + ',1);render()', 'flat') +
    '</div></div><div class="pair">' +
    field('步骤名称', k + '.title', s.title) +
    '<label>执行专家<select onchange="' +
    k +
    '.agent=this.value;render()">' +
    by('Agent')
      .map(
        (a) =>
          '<option value="' +
          a.id +
          '" ' +
          (a.id === s.agent ? 'selected' : '') +
          '>' +
          esc(a.name) +
          '</option>',
      )
      .join('') +
    '</select></label></div><small>专家自带 · ' +
    esc(
      [...(get(s.agent)?.contexts || []), ...(get(s.agent)?.skills || [])]
        .map((id) => get(id)?.name || id)
        .join(' / ') || '无',
    ) +
    '</small>' +
    field('任务指令', k + '.instruction', s.instruction) +
    '<div>读取输入</div>' +
    checks([...opts, ...missing.map((v) => [v, '失效 · ' + v])], s.inputs, k + '.inputs') +
    '<label>输出文件名（可选）<input value="' +
    esc(s.output || '') +
    '" onchange="renameFile(' +
    i +
    ',this.value)"></label><label class="opt"><input type="checkbox" ' +
    (s.approval ? 'checked' : '') +
    ' onchange="' +
    k +
    '.approval=this.checked">交付前人工确认</label></div>'
  )
}
function renameFile(i, v) {
  let old = draft.steps[i].output
  draft.steps[i].output = v
  if (old && v) draft.steps.slice(i + 1).forEach((s) => (s.inputs = s.inputs.map((x) => (x === old ? v : x))))
  if (page === 'Workflow') render()
}
function addStep() {
  draft.steps.push({
    title: '新步骤',
    agent: by('Agent')[0]?.id || '',
    inputs: ['$task'],
    instruction: '',
    output: 'step-' + (draft.steps.length + 1) + '.md',
    approval: false,
  })
  render()
}
function move(i, d) {
  let arr = draft.steps
  arr.splice(i + d, 0, ...arr.splice(i, 1))
  render()
}
async function save(imported) {
  const savedId = draft?.id
  let assets = imported || [...db.filter((x) => x.id !== draft.id), draft]
  if (!imported && get(draft.id)) assets = db.map((x) => (x.id === draft.id ? draft : x))
  let x = await api('assets', { revision: rev, assets })
  db = x.assets
  rev = x.revision
  dismiss()
  draft = null
  if (page === 'projects') overview()
  else choose(filter, imported ? by(filter)[0]?.id : assets.find((a) => a.id === savedId)?.id, true)
  toast('草稿已保存', 'success')
}
function download(assets = db) {
  let a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify({ version: 2, assets }, null, 2)], { type: 'application/json' }),
  )
  a.download = 'dsh-assets-v2.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
let incoming
function guide() {
  incoming = null
  show(
    head('导入研发资产') +
      '<ol><li>下载示例 JSON，保留 version 为 2 和 assets 数组。</li><li>按 ID 引用。Agent 用 contexts 和 skills，Workflow 用 steps，每步 inputs 填 $task 或前序文件名。目录只用于检索。</li><li>上传后先检查引用，再确认全量替换。建议先导出当前配置备份。旧版关系表无法直接导入。</li></ol>' +
      btn('下载示例 JSON', "api('sample').then(x=>download(x.assets))", '', 'down') +
      '<p>请选择 JSON 文件，请勿包含密钥或真实敏感数据。</p><input type="file" accept=".json" onchange="preview(this.files[0])"><div id="preview"></div>',
  )
}
async function preview(file) {
  $('preview').innerHTML = ''
  if (!file) return
  try {
    const x = JSON.parse(await file.text())
    if (x.version !== 2) throw Error('需要 version 2')
    incoming = (await api('validate', { assets: x.assets })).assets
    $('preview').innerHTML =
      '<p>' +
      types.map((t) => t + ' × ' + incoming.filter((a) => a.type === t).length).join(' · ') +
      '</p>' +
      btn('确认替换全部资产', 'save(incoming)', 'green')
  } catch (e) {
    $('preview').textContent = e.message
  }
}

function skillZone() {
  return (
    '<div class="skillZone" ondragover="event.preventDefault();this.classList.add(\'over\')" ondragleave="this.classList.remove(\'over\')" ondrop="dropSkill(event,this)">' +
    ic('box') +
    '<h3>将一个 Skill ZIP 拖到这里</h3><small>根目录或顶层文件夹内需有 SKILL.md<br>脚本和参考文件将随包保存，脚本不会运行。</small><p role="status"></p></div>'
  )
}
function uploadSkill() {
  show(head('上传 Skill ZIP') + skillZone())
}
function downloadSkill(item = draft) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(item.zip), (c) => c.charCodeAt(0))], { type: 'application/zip' }),
  )
  link.download = item.name + '.zip'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
async function readSkill(file, target) {
  const guard = (ok, msg = 'ZIP 已损坏或格式不支持') => {
    if (!ok) throw Error(msg)
  }
  guard(file && /\.zip$/i.test(file.name), '请只拖入一个 .zip 文件')
  guard(file.size <= 16 * 1024 * 1024, 'ZIP 最大 16 MiB')
  const raw = new Uint8Array(await file.arrayBuffer()),
    view = new DataView(raw.buffer)
  const u16 = (p) => view.getUint16(p, true),
    u32 = (p) => view.getUint32(p, true)
  const decode = (b) => new TextDecoder('utf-8', { fatal: true }).decode(b)
  let end = raw.length - 22
  while (end >= 0 && u32(end) !== 0x06054b50) end--
  guard(end >= 0 && end + 22 + u16(end + 20) === raw.length && u32(0) === 0x04034b50)
  let pos = u32(end + 16),
    paths = [],
    content,
    root
  for (let i = 0; i < u16(end + 10); i++) {
    guard(u32(pos) === 0x02014b50 && !(u16(pos + 8) & 1))
    const method = u16(pos + 10),
      crc = u32(pos + 16),
      size = u32(pos + 20),
      length = u32(pos + 24),
      n = u16(pos + 28),
      offset = u32(pos + 42)
    const path = decode(raw.slice(pos + 46, pos + 46 + n))
    pos += 46 + n + u16(pos + 30) + u16(pos + 32)
    guard(
      !/[\\:\x00-\x1f]/.test(path) &&
        !path
          .replace(/\/$/, '')
          .split('/')
          .some((x) => !x || x === '.' || x === '..'),
      'ZIP 内文件路径无效',
    )
    guard(u32(offset) === 0x04034b50 && u16(offset + 8) === method && [0, 8].includes(method))
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28)
    guard(
      start + size <= u32(end + 16) &&
        decode(raw.slice(offset + 30, offset + 30 + u16(offset + 26))) === path,
    )
    if (path.endsWith('/') || path.startsWith('__MACOSX/') || path.endsWith('.DS_Store')) continue
    paths.push(path)
    if (target !== undefined ? path !== target : !/^(?:[^/]+\/)?SKILL\.md$/.test(path)) continue
    guard(root === undefined, '请每次上传一个 Skill 包')
    root = path.slice(0, -8)
    guard(length <= 450000, '文件过大，请下载 ZIP 后查看')
    let bytes = raw.slice(start, start + size)
    if (method === 8) {
      const reader = new Blob([bytes])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw'))
        .getReader()
      bytes = new Uint8Array(length)
      let p = 0
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        if (p + value.length > bytes.length) {
          await reader.cancel()
          throw Error('ZIP 长度异常')
        }
        bytes.set(value, p)
        p += value.length
      }
      guard(p === length)
    }
    let sum = -1
    for (const byte of bytes) {
      sum ^= byte
      for (let j = 0; j < 8; j++) sum = (sum >>> 1) ^ (sum & 1 ? 0xedb88320 : 0)
    }
    guard(bytes.length === length && ~sum >>> 0 === crc)
    if (target !== undefined) {
      guard(!bytes.includes(0), '二进制文件不支持在线预览')
      return decode(bytes)
    }
    content = decode(bytes).trim()
  }
  guard(target === undefined, '找不到该文件')
  guard(pos === end)
  guard(content, '未找到有效的 SKILL.md，请检查压缩包目录和正文')
  guard(
    paths.every((p) => p.startsWith(root)) && new Set(paths).size === paths.length,
    '请检查是否有多个 Skill 或重复文件',
  )
  return { ...skillItem(content, root.slice(0, -1) || file.name.slice(0, -4), paths), zip: encodeFile(raw) }
}
function encodeFile(raw) {
  let binary = ''
  for (let i = 0; i < raw.length; i += 8192) binary += String.fromCharCode(...raw.subarray(i, i + 8192))
  return btoa(binary)
}
function skillItem(content, fallback, paths) {
  const meta = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]
  const name = meta?.match(/^name:[ \t]*(.+)$/m)?.[1].trim().replace(/^['"]|['"]$/g, '') || fallback
  return {
    type: 'Skill', name, content, paths, folder: '默认',
    id: 'skill-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join(''),
  }
}
function pickDirectory() {
  const input = $('skillDirectory')
  if (!('webkitdirectory' in input)) return toast('当前浏览器不支持文件夹选择，请使用 Chrome 或 Edge。', 'error')
  input.click()
}
function directoryText(raw) {
  if (raw.length > 450000) throw Error('文件超过 450000 字节，无法在线预览')
  if (raw.includes(0)) throw Error('二进制文件不支持在线预览')
  return new TextDecoder('utf-8', { fatal: true }).decode(raw)
}
async function readDirectory(files, status) {
  if (!files.length || files.length > 2048) throw Error('请选择含 1 到 2048 个文件的 Skill 文件夹')
  const root = files[0].webkitRelativePath.split('/')[0]
  const paths = files.map((f) => f.webkitRelativePath)
  if (!root || paths.some((p) => !p.startsWith(root + '/') || p.length >= 512 ||
      /[\\:\x00-\x1f\x7f]/.test(p) || p.split('/').some((part) => !part.trim() || part === '.' || part === '..')))
    throw Error('请只选择一个 Skill 文件夹，并检查文件路径')
  if (new Set(paths).size !== files.length) throw Error('文件路径重复')
  const entry = paths.indexOf(root + '/SKILL.md')
  if (entry < 0) throw Error('请直接选择包含 SKILL.md 的文件夹，入口文件必须位于根目录。')
  if (paths.some((p, i) => i !== entry && p.endsWith('/SKILL.md')))
    throw Error('检测到多个 SKILL.md，请每次选择一个 Skill')
  if (files.reduce((n, f) => n + f.size, 0) > 16 * 1024 * 1024) throw Error('文件夹总大小不能超过 16 MiB')
  const directory = []
  let content
  for (const [i, f] of files.entries()) {
    if (!status.isConnected || !$('modal').open) return
    status.textContent = '正在本地读取 ' + (i + 1) + ' / ' + files.length + ' · ' + paths[i]
    const bytes = new Uint8Array(await f.arrayBuffer())
    if (i === entry) {
      try { content = directoryText(bytes).trim() }
      catch { throw Error('SKILL.md 必须是可读取的 UTF-8 文本，最大 450000 字节。') }
      if (!content) throw Error('SKILL.md 正文不能为空')
    }
    directory.push(encodeFile(bytes))
  }
  return { ...skillItem(content, root, paths), directory }
}
async function previewDirectory(input) {
  const files = Array.from(input.files)
  input.value = ''
  if (!files.length) return
  show(head('本地预览') + '<p id="dirStatus" role="status"></p>')
  const status = $('dirStatus')
  try {
    const item = await readDirectory(files, status)
    if (!item || !status.isConnected || !$('modal').open) return
    const matches = by('Skill').filter((a) => a.name === item.name)
    if (matches.length > 1) throw Error('项目中有多个同名 Skill，请先核对名称，再上传文件夹。')
    const prior = matches[0]
    const note = prior ? '同名更新会替换该 Skill 的全部文件，保留已有引用。' : '保存后写入项目草稿，发布后客户端可见。'
    show(head('核对 Skill 文件夹') +
      '<div class="folderReview"><div><b>本地预览 · 尚未上传</b><small>' + note +
      '请确认文件均可入库，且不含密钥。</small></div><button id="confirmFolder" class="green" type="button">' +
      (prior ? '确认更新草稿' : '确认上传到草稿') + '</button></div><div id="stored"></div>')
    mountPack(item, $('stored'))
    const button = $('confirmFolder')
    button.onclick = async () => {
      if (button.disabled) return
      button.disabled = true
      const close = $('modal').querySelector('button')
      close.disabled = true
      button.textContent = '正在保存…'
      try { await saveSkill(item, prior, button) }
      catch (err) { if (button.isConnected) toast(err.message, 'error') }
      finally {
        close.disabled = false
        button.disabled = false
        button.textContent = prior ? '确认更新草稿' : '确认上传到草稿'
      }
    }
  } catch (err) {
    if (status.isConnected) status.textContent = err.message
    else if ($('modal').open) toast(err.message, 'error')
  }
}
async function saveSkill(item, prior, owner) {
  if (prior) {
    item.id = prior.id
    item.folder = prior.folder
  }
  const x = await api('assets', {
    revision: rev,
    assets: prior ? db.map((a) => (a === prior ? item : a)) : [...db, item],
  })
  db = x.assets
  rev = x.revision
  if (owner.isConnected && admin()) {
    dismiss()
    choose('Skill', item.id, true)
    toast('Skill 草稿已保存', 'success')
  }
}
async function dropSkill(e, zone) {
  e.preventDefault()
  zone.classList.remove('over')
  if (zone.dataset.busy) return
  zone.dataset.busy = '1'
  const status = zone.querySelector('p')
  status.textContent = '正在检查 ZIP…'
  try {
    const files = e.dataTransfer.files
    const item = await readSkill(files.length === 1 ? files[0] : null)
    if (!zone.isConnected || zone.closest('dialog:not([open])')) return
    const prior = by('Skill').find((a) => a.name === item.name)
    if (prior && !confirm('更新同名 Skill 的草稿？将保留现有引用。')) return
    status.textContent = '正在保存…'
    await saveSkill(item, prior, zone)
  } catch (err) {
    status.textContent = err instanceof RangeError ? 'ZIP 已损坏或格式不支持' : err.message
  } finally {
    delete zone.dataset.busy
  }
}

// All archive contents are untrusted. Only format text, never inject raw HTML.
function markdownView(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let output = '',
    code = false
  if (lines[0] === '---' && lines.indexOf('---', 1) > 0) {
    const meta = lines.splice(0, lines.indexOf('---', 1) + 1)
    const desc = meta.find((l) => l.startsWith('description:'))
    if (desc) output += '<small>' + esc(desc.slice(12).trim()) + '</small>'
  }
  for (const line of lines) {
    if (line.startsWith('```')) {
      output += code ? '</code></pre>' : '<pre><code>'
      code = !code
      continue
    }
    if (code) {
      output += esc(line) + '\n'
      continue
    }
    const m = line.match(/^(#{1,4})\s+(.+)/)
    const format = (x) =>
      esc(x)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    if (m) output += '<h' + m[1].length + '>' + format(m[2]) + '</h' + m[1].length + '>'
    else if (line.trim()) output += '<div>' + format(line.replace(/^[-*] /, '•  ')) + '</div>'
  }
  return output + (code ? '</code></pre>' : '')
}
let pack,
  reading = 0
function zipFile(zip) {
  return new File([Uint8Array.from(atob(zip), (c) => c.charCodeAt(0))], 'skill.zip')
}
async function previewSample() {
  const item = await readSkill(zipFile(sampleZip))
  if (location.hash !== '#skill-preview') return
  $('root').innerHTML =
    '<div class="library"><div class="row between"><small>示例包 · 不写入资产库</small><a href="#skill">返回 Skill →</a></div><div id="sample"></div><div class="tryZip" ondragover="event.preventDefault()" ondrop="localPreview(event)">将自己的 ZIP 拖到这里，在浏览器中预览，不上传服务器。<small id="localStatus" role="status"></small></div></div>'
  mountPack(item, $('sample'))
}
async function localPreview(e) {
  e.preventDefault()
  const status = $('localStatus')
  try {
    const files = e.dataTransfer.files
    const a = await readSkill(files.length === 1 ? files[0] : null)
    if (!status.isConnected) return
    mountPack(a, $('sample'))
    status.textContent = '已切换至本地文件，刷新可恢复示例。'
    document.querySelector('.library small').textContent = '本地预览 · 不写入资产库'
  } catch (err) {
    status.textContent = err.message
  }
}
function previewStored() {
  show(
    '<div class="row between"><small>Skill 资源包</small>' +
      btn('', 'dismiss()', 'flat', 'close', '关闭') +
      '</div><div id="stored"></div>',
  )
  mountPack(draft, $('stored'))
}
function mountPack(item, host) {
  const file = item.zip ? zipFile(item.zip) : null
  const size = file ? file.size : item.directory.reduce((n, s) =>
    n + s.length / 4 * 3 - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0), 0)
  const entry = item.paths.find((p) => /^(?:[^/]+\/)?SKILL\.md$/.test(p))
  const root = entry?.slice(0, -8) || ''
  const branch = () => ({ folders: new Map(), leaves: [] })
  const tree = branch()
  item.paths.forEach((p, i) => {
    const local = p.startsWith(root) ? p.slice(root.length) : p
    const parts = local.split('/')
    const name = parts.pop()
    let node = tree
    for (const part of parts) {
      if (!node.folders.has(part)) node.folders.set(part, branch())
      node = node.folders.get(part)
    }
    node.leaves.push(
      '<button class="leaf" data-i="' +
        i +
        '" onclick="readEntry(' +
        i +
        ')">' +
        ic(/\.(py|js|sh|json)$/i.test(local) ? 'code' : 'file') +
        esc(name) +
        '</button>',
    )
  })
  function treeHtml(node, depth = 0) {
    let html = node.leaves.join('')
    for (let [name, child] of node.folders) {
      // Compact chains while keeping sibling directories independently collapsible.
      while (!child.leaves.length && child.folders.size === 1) {
        const [part, next] = child.folders.entries().next().value
        name += '/' + part
        child = next
      }
      html += '<details' + (depth < 2 ? ' open' : '') + '><summary>' + ic('folder') +
        ' ' + esc(name) + '</summary>' + treeHtml(child, depth + 1) + '</details>'
    }
    return html
  }
  host.innerHTML =
    '<div class="row between packHead"><div><h2>' +
    esc(item.name) +
    '</h2><small>' +
    item.paths.length +
    ' 个文件 · ' +
    (size / 1024).toFixed(1) +
    ' KB · 只读预览，脚本不会运行</small></div>' +
    (file ? btn('下载 ZIP', 'downloadSkill(pack.item)', '', 'down') : '') +
    '</div><div class="browser"><div class="tree"><small>' +
    (file ? '包内文件' : esc(root)) + '</small>' +
    treeHtml(tree) +
    '</div><div class="reader"><div class="row between fileBar"><b id="filename"></b><div class="row" id="switch"></div></div><div id="pageText"></div></div></div>'
  pack = { item, file }
  readEntry(Math.max(0, item.paths.indexOf(entry)))
}
async function readEntry(i) {
  const seq = ++reading,
    p = pack.item.paths[i],
    md = /\.md$/i.test(p),
    out = $('pageText')
  document.querySelectorAll('.leaf').forEach((b) => b.classList.toggle('active', Number(b.dataset.i) === i))
  $('filename').textContent = p.split('/').pop()
  $('filename').title = p
  $('switch').innerHTML = ''
  out.textContent = '正在读取…'
  try {
    if (!pack.file && pack.item.directory[i].length > 600000)
      throw Error('文件超过 450000 字节，无法在线预览')
    const text = pack.file
      ? await readSkill(pack.file, p)
      : directoryText(Uint8Array.from(atob(pack.item.directory[i]), (c) => c.charCodeAt(0)))
    if (seq !== reading || !out.isConnected) return
    const paint = (raw) => {
      $('switch').innerHTML = md
        ? btn('预览', 'pack.paint(false)', raw ? '' : 'active') +
          btn('源码', 'pack.paint(true)', raw ? 'active' : '')
        : '<small>源码 · 只读</small>'
      out.innerHTML = raw
        ? '<pre class="source">' + esc(text) + '</pre>'
        : '<div class="md">' + markdownView(text) + '</div>'
      out.scrollTop = 0
    }
    pack.paint = paint
    paint(!md)
  } catch (err) {
    if (seq === reading)
      out.textContent = err instanceof TypeError ? '仅支持预览 UTF-8 文本。' : err.message
  }
}
$('modal').addEventListener('cancel', (event) => {
  if ($('stored') || $('dirStatus')) {
    event.preventDefault()
    if (!$('confirmFolder')?.disabled) dismiss()
  }
})
bootstrap().catch((e) => showLogin(e.message))
