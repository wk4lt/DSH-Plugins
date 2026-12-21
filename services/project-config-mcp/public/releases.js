let releases = []
const releaseAction = (text, action, n) =>
  btn(
    text,
    `releaseDialog('${action}',${n})`,
    'btn btn-sm ' + (action === 'delete' ? 'btn-danger' : 'btn-secondary'),
  )

async function versions() {
  const panel = $('versions')
  panel.textContent = '正在读取版本记录…'
  const result = await api('releases')
  if (page !== 'versions') return
  releases = result.releases
  published = releases[0]?.revision || 0
  project.publishedDraft = releases[0]?.draft
  const rows = releases
    .map((r) => {
      const n = r.revision,
        current = n === published
      return `<tr>
      <td><strong>v${n}</strong> ${esc(r.label || '')}${r.from ? `<small>回滚自 v${r.from}</small>` : ''}</td>
      <td class="releaseNotes">${esc(r.notes || '—')}</td>
      <td><time>${new Date(r.time).toLocaleString('zh-CN', { hour12: false })}</time></td>
      <td>${current ? '<b class="liveVersion">当前版本</b>' : '历史版本'}</td>
      <td><div class="releaseActions">
        ${btn('查看', `releaseView(${n})`, 'btn btn-secondary btn-sm')}
        ${releaseAction('编辑', 'annotate', n)}
        ${releaseAction('恢复到草稿', 'restore', n)}
        ${current ? '' : releaseAction('回滚', 'rollback', n) + releaseAction('删除', 'delete', n)}
      </div></td></tr>`
    })
    .join('')
  panel.innerHTML = `<article class="sheet">
    <div class="releaseHead"><h2>草稿修订 ${rev}</h2>
      ${project.publishedDraft === rev ? '<b class="liveVersion">已发布</b>' : btn('发布版本', 'publishAssets()', 'btn btn-primary')}
    </div>
    <p>${types.map((t) => t + ' × ' + by(t).length).join('　')}</p></article>
    <article class="sheet"><div class="releaseHead"><h2>发布记录</h2>
      ${releases.length > 1 ? btn('对比版本', 'releaseView()', 'btn btn-secondary') : ''}</div>
    ${
      rows
        ? `<div class="historyScroll"><table class="historyTable">
      <thead><tr><th>版本</th><th>发布说明</th><th>发布时间</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`
        : '<p>暂无已发布版本</p>'
    }</article>`
}

function publishAssets() {
  if (changed()) return toast('请先保存 ' + filter + ' 中的修改，再发布版本。', 'error')
  if (project.publishedDraft === rev)
    return toast('当前草稿已发布为 v' + published + '，可在版本管理中编辑发布说明。')
  releaseDialog('publish')
}

function releaseDialog(action, n) {
  const r = releases.find((x) => x.revision === n)
  const [title, description, submit] = {
    publish: [
      '发布 v' + (published + 1),
      '发布已保存的草稿 #' + rev + '。已有会话仍使用原版本。',
      '确认发布',
    ],
    annotate: ['编辑 v' + n, '仅更新版本名称和发布说明。已发布的内容与版本号保持不变。', '保存'],
    restore: [
      '恢复 v' + n + ' 到草稿',
      '项目名称、简介和全部草稿资产将被覆盖，未发布的修改会丢失。当前发布版本保持不变。',
      '确认恢复',
    ],
    rollback: [
      '回滚到 v' + n,
      `将 v${n} 的内容发布为 v${published + 1}。原版本和当前草稿都会保留。`,
      '确认回滚',
    ],
    delete: ['删除 v' + n, '删除后无法再查看或恢复此版本。旧会话仍可按摘要读取已分发的文件。', '确认删除'],
  }[action]
  const edit = action === 'annotate',
    fields = edit || action === 'publish' || action === 'rollback'
  const request = { revision: rev, published, target: n, edit: r?.edit || 0 }
  show(
    head(title) +
      `<form id="releaseForm" class="projectForm">
    <p>${esc(project.name)} · ${esc(description)}</p>
    ${
      fields
        ? `<label>版本名称（选填）<input name="versionLabel" maxlength="120" value="${esc(edit ? r.label || '' : '')}"></label>
      <label>发布说明（选填）<textarea name="notes" maxlength="4000">${esc(edit ? r.notes || '' : '')}</textarea></label>`
        : ''
    }
    <footer>${btn('取消', 'dismiss()', 'flat')}<button class="${action === 'delete' ? 'removeVersion' : 'green'}">${submit}</button></footer>
    </form>`,
  )
  const form = $('releaseForm')
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (fields)
      Object.assign(request, { label: form.elements.versionLabel.value, notes: form.elements.notes.value })
    const button = form.querySelector('footer button:last-child')
    button.disabled = true
    try {
      const result = await api(action, request)
      dismiss()
      if (action === 'restore') {
        const id = project.id
        projects = (await send('')).projects
        if (id === project.id) await switchProject(id)
      } else if (page === 'versions') await versions()
      else if (action === 'publish') {
        published = result.revision
        project.publishedDraft = result.draft
        if (page === 'projects') overview()
        else if (types.includes(page)) render()
      }
      toast(
        { restore: '已恢复到草稿，尚未发布', annotate: '已更新版本信息', delete: '已删除 v' + n }[action] ||
          '已发布 v' + result.revision,
        'success',
      )
    } finally {
      button.disabled = false
    }
  }
}

// Compare by immutable asset ID, including dependencies and individual package files.
function releaseContent(left, right) {
  const index = (snapshot) => new Map(snapshot?.assets.map((a) => [a.id, a]))
  const a = index(left),
    b = index(right)
  const rows = []
  const names = {
    name: '名称',
    summary: '项目简介',
    folder: '目录',
    auto: '默认加载',
    content: '正文',
    entry: '入口',
    files: '包内文件',
    contexts: '关联资料',
    skills: '关联技能',
    steps: '步骤',
    key: 'MCP 逻辑名',
    url: '服务地址',
    mcps: '关联 MCP',
    mcpKeys: '依赖的 MCP',
    type: '类型',
  }
  function renderField(k, v, map) {
    if (v == null) return '—'
    if (k === 'auto') return v ? '是' : '否'
    const ref = (id) => map.get(id)?.name || id
    if (k === 'mcpKeys') return v.join('、')
    if (k === 'skills' || k === 'contexts' || k === 'mcps') return v.map(ref).join('、') || '无'
    if (k === 'files') return v.map((f) => f.path + ' · ' + f.size + ' B · ' + f.sha.slice(0, 12)).join('\n')
    if (k === 'steps')
      return JSON.stringify(
        v.map((s) => ({ ...s, agent: ref(s.agent) })),
        null,
        2,
      )
    return v
  }
  function row(x, y, title) {
    const fields = Object.keys(names).filter((k) => JSON.stringify(x?.[k]) !== JSON.stringify(y?.[k]))
    if (!fields.length) return
    const status = !right ? '' : !x ? '新增' : !y ? '移除' : '修改'
    const values = fields
      .map(
        (k) => `<div class="compareField"><b>${names[k]}</b>
      <div class="compareGrid"><pre>${esc(renderField(k, x?.[k], a))}</pre>${right ? `<pre>${esc(renderField(k, y?.[k], b))}</pre>` : ''}</div></div>`,
      )
      .join('')
    rows.push(`<details><summary>${status}　${esc(title)}</summary>${values}</details>`)
  }
  row(left, right, '项目资料')
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const item = b.get(id) || a.get(id)
    row(a.get(id), b.get(id), item.type + ' · ' + item.name)
  }
  return rows.join('') || '<p>两个版本的项目资料及资产内容相同。</p>'
}
function releaseView(n) {
  const list = releases.map((r) => ({
    id: r.revision,
    name: ('v' + r.revision + ' ' + (r.label || '')).trim(),
  }))
  show(
    head(n ? '查看 v' + n : '对比版本') +
      `<section class="releaseView ${n ? '' : 'pairView'}">
    ${
      n
        ? ''
        : `<div class="compareGrid projectForm">
      <label>基准版本<select id="beforeVersion">${options(list, list[1].id)}</select></label>
      <label>对比版本<select id="afterVersion">${options(list, list[0].id)}</select></label></div>`
    }
    <div id="releaseResult"></div></section>`,
  )
  const result = $('releaseResult')
  let sequence = 0
  async function display() {
    const token = ++sequence
    const ids = n ? [n] : [$('beforeVersion').value, $('afterVersion').value]
    if (ids[0] === ids[1]) {
      result.textContent = '请选择两个不同的版本'
      return
    }
    result.textContent = '正在读取历史内容…'
    const snapshots = await Promise.all(ids.map((id) => api('releases/' + id)))
    if (sequence === token && result.isConnected) result.innerHTML = releaseContent(...snapshots)
  }
  if (!n) $('beforeVersion').onchange = $('afterVersion').onchange = display
  return display()
}
