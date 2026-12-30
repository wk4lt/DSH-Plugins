// The center only references preconfigured node and suite IDs. No credentials in the page.
const Training = (() => {
  const status = {
    queued: '排队中',
    running: '训练中',
    stopping: '正在停止',
    cancelled: '已停止',
    failed: '未完成',
    review: '待审核',
    published: '已发布',
    unchanged: '保留原版',
    rejected: '已驳回',
  }
  const events = {
    command: '命令',
    output: '返回',
    failure: '报错',
    score: '验收',
    candidate: '优化',
    trial: '会话',
    phase: '阶段',
    assistant: '回复',
  }
  const active = (s) => ['running', 'queued', 'stopping'].includes(s)
  const percent = (n) =>
    Number(n * 100)
      .toFixed(1)
      .replace(/\.0$/, '') + '%'
  const time = (n) => new Date(n).toLocaleTimeString('zh-CN', { hour12: false })
  const badge = (s) => `<span class="tr-badge tr-${s}">${status[s]}</span>`
  const button = (name, act, cls = 'secondary', icon = '') =>
    `<button class="btn btn-${cls}" type="button" data-do="${act}">${ic(icon)}${name}</button>`
  const on = (root, act, fn) => {
    const el = root.querySelector('[data-do="' + act + '"]')
    if (el) el.onclick = fn
  }
  const submit = (el, fn) =>
    (el.onsubmit = async (e) => {
      e.preventDefault()
      const submitter = e.submitter || el.querySelector('[type="submit"]')
      submitter.disabled = true
      try {
        await fn(Object.fromEntries(new FormData(el)))
      } catch (err) {
        toast(err.message, 'error')
      } finally {
        submitter.disabled = false
      }
    })
  let gen = 0,
    tick,
    list,
    detail,
    rows,
    idx,
    selected,
    tab,
    follow,
    filterLog,
    projectId,
    after,
    request
  function leave() {
    gen++
    clearTimeout(tick)
    const panel = document.getElementById('training')
    if (panel) panel.replaceChildren()
    list = detail = null
    rows = []
    after = 0
    tab = null
  }
  function enter() {
    projectId = project.id
    selected = sessionStorage.getItem('training-' + projectId) || ''
    const epoch = gen
    request = async (route = '', body) => {
      const val = await adminRequest('/api/admin/training/' + projectId + route, body)
      if (epoch !== gen || projectId !== project?.id) throw Error('当前项目已切换')
      return val
    }
    $('training').innerHTML =
      `<div class="tr-top"><div><h2>训练中心</h2><small id="tr-online"></small></div><div class="tr-actions">${button('执行节点', 'nodes', 'secondary', 'node')}${button('新建训练', 'create', 'primary', 'plus')}</div></div>
    <div class="tr-wrap"><aside class="tr-sheet"><div class="tr-aside">训练任务 <span id="tr-count"></span><input id="tr-search" type="search" placeholder="搜索任务" aria-label="搜索任务名称或专家"></div><div id="tr-list"></div></aside><section class="tr-sheet" id="tr-main" aria-label="任务详情"></section></div>`
    on($('training'), 'nodes', () => nodes())
    on($('training'), 'create', () => create())
    $('tr-search').oninput = () => {
      if (list) drawList()
    }
    idx = 0
    return poll(epoch)
  }
  function select(id) {
    selected = id
    sessionStorage.setItem('training-' + projectId, id)
    detail = null
    rows = []
    after = 0
    tab = null
    follow = true
    filterLog = 'all'
    $('tr-main').textContent = '正在读取任务…'
    drawList()
  }
  function refresh(id = selected) {
    select(id)
    clearTimeout(tick)
    poll(gen)
  }
  function drawList() {
    const online = list.nodes.filter((n) => n.online)
    Dashboard.status(online.length, list.jobs.filter((j) => j.state === 'review').length)
    const running = list.jobs.filter((j) => active(j.state)).length
    $('tr-online').textContent = running ? running + ' 个任务进行中' : ''
    const keyword = $('tr-search').value.trim().toLowerCase()
    const visible = list.jobs.filter((j) => (j.name + ' ' + j.expert).toLowerCase().includes(keyword))
    $('tr-count').textContent = visible.length
    const view =
      visible
        .map(
          (j) =>
            `<button class="tr-item" aria-pressed="${selected === j.id}" data-job="${j.id}"><strong>${esc(j.name)}</strong><span>${esc(j.kind || 'Agent')} · ${esc(j.expert)}</span><div>${badge(j.state)}<small>${new Date(j.created).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}</small></div></button>`,
        )
        .join('') ||
      (keyword ? '<p class="tr-muted">没有匹配的任务</p>' : '<p class="tr-muted">当前项目还没有训练任务</p>')
    if ($('tr-list').innerHTML !== view) {
      $('tr-list').innerHTML = view
      for (const b of $('tr-list').querySelectorAll('button')) b.onclick = () => refresh(b.dataset.job)
    }
  }
  function empty() {
    $('tr-main').innerHTML = `<div class="tr-empty"><div>${ic('train')}</div><h2>开始第一次训练</h2>
    <p>用历史研发任务验证 Agent 或 Skill，审核通过后再发布到项目。</p>
    <ol><li>配对运行 DSH 的电脑，选择专用 Remote 隔离机。</li><li>选择训练目标、任务数据集和运行预算。</li><li>查看命令和验收结果，对比修改前后的正文。</li></ol>
    ${!by('Agent').length ? '<a class="btn btn-secondary" href="#agent">先添加 Agent</a>' : list.nodes.some((n) => n.online) ? button('配置训练任务', 'go', 'primary') : button('配对执行端', 'go', 'primary')}</div>`
    on($('tr-main'), 'go', () => (list.nodes.some((n) => n.online) ? create() : nodes()))
  }
  async function poll(epoch) {
    const count = ++idx
    clearTimeout(tick)
    let delay = 2200
    try {
      const next = await request()
      if (count !== idx || epoch !== gen) return
      list = next
      if (!list.jobs.length) {
        selected = ''
        drawList()
        empty()
        return
      }
      if (!list.jobs.some((j) => j.id === selected)) select(list.jobs[0].id)
      if (!detail && !tab) {
        follow = true
        filterLog = 'all'
      }
      drawList()
      const summary = list.jobs.find((j) => j.id === selected)
      if (detail && !detail.more && !active(detail.state) && summary.state === detail.state) return
      const d = await request('/' + selected + '?after=' + after)
      if (count !== idx || epoch !== gen) return
      const first = !detail,
        transition = detail?.state !== d.state
      detail = d
      rows.push(...d.events)
      after = rows.at(-1)?.seq || 0
      delay = d.more ? 20 : active(d.state) ? 750 : 2500
      if (first || transition) {
        if (first) tab = d.report ? 'diff' : 'log'
        render()
      } else if (tab === 'log' && d.events.length) append(d.events)
    } catch (e) {
      if (epoch === gen && $('tr-online')) $('tr-online').textContent = '连接中断，正在重试 · ' + e.message
    } finally {
      if (epoch === gen && count === idx) tick = setTimeout(() => poll(epoch), delay)
    }
  }
  function nodes() {
    if (!list) return
    show(
      head('执行节点') +
        `<section class="tr-dialog">
    <p>节点只领取本项目的任务。在 DSH 设置 → DSH Studio → 训练节点中选择专用 Remote 隔离机。GEPA、模型和验收由后台管理。<br>项目 ID <code>${esc(projectId)}</code></p>
    ${list.nodes.map((n) => `<div class="tr-node"><span><i class="tr-dot ${n.online ? 'on' : ''}"></i>${esc(n.name)} · ${n.online ? '在线' : '离线'}<small>${n.desktop ? 'Studio 插件' : '独立执行端'} · ${esc(n.model || '')} · ${n.suites?.length || 0} 个数据集</small></span>${button('解除配对', n.id, 'ghost')}</div>`).join('')}
    <form class="projectForm" id="tr-pair"><label>新节点名称<input name="name" placeholder="例如　研发训练机 01" maxlength="50" required></label><button class="green" type="submit">生成一次性配对码</button></form>
    <div id="tr-code"></div></section>`,
    )
    for (const n of list.nodes)
      on($('modal'), n.id, async () => {
        if (!confirm('解除该节点与本项目的配对？')) return
        try {
          await request('/revoke', { node: n.id })
          dismiss()
          poll(gen)
        } catch (e) {
          toast(e.message, 'error')
        }
      })
    submit($('tr-pair'), async (b) => {
      const v = await request('/pair', b)
      $('tr-code').innerHTML =
        `<p>把配对码粘贴到 DSH Studio 的训练节点设置，10 分钟内有效。Windows 无需安装 Python。</p><code>${esc(v.key)}</code><small>配对后保持执行端运行，关闭此窗口即可选择节点。</small>`
    })
  }
  function create(prior) {
    if (!list) return
    if (!by('Agent').length) return toast('请先在项目中保存一份 Agent', 'error')
    const pool = list.nodes.filter((n) => n.online)
    if (!pool.length) return nodes()
    const num = (k, title, value, max) =>
      `<label>${title}<input type="number" name="${k}" min="1" max="${max}" required value="${value}"></label>`
    show(
      head('新建训练任务') +
        `<form id="tr-create" class="projectForm">
    <label>任务名称<input name="name" required maxlength="80" value="${esc(prior?.name || '')}" placeholder="例如　接口异常处理与回归验证"></label>
    <div class="tr-fields"><label>训练目标<select name="kind"><option value="Agent">Agent 指令</option><option value="Skill" ${prior?.kind === 'Skill' ? 'selected' : ''}>Skill 正文</option></select></label>
    <label id="tr-skill">目标 Skill<select name="skill">${options(by('Skill'), prior?.skill)}</select></label></div>
    <div class="tr-fields"><label><span id="tr-actor">项目 Agent</span><select name="agent">${options(by('Agent'), prior?.agent)}</select></label>
    <label>执行节点<select name="node">${options(pool, pool.find((n) => n.name === prior?.node)?.id)}</select></label></div>
    <label>数据集<select name="suite"></select></label><div id="tr-desc" class="tr-hint"></div>
    <div class="tr-fields">${num('rounds', '最大优化轮数', prior?.rounds || 1, 50)}${num('batch', '每批训练题数', prior?.batch || 1, 5000)}${num('steps', '单题最大步数', 1, 10000)}${num('seconds', '单题超时（秒）', 1, 86400)}</div>
    <small>基于已保存的草稿 #${rev}。<span id="tr-mode"></span>不挂载个人技能或 MCP，完成后等待人工审核。</small>
    <footer>${btn('取消', 'dismiss()', 'flat')}<button type="submit" class="green">开始训练</button></footer></form>`,
    )
    const f = $('tr-create'),
      fields = f.elements
    function sync(reset) {
      const n = pool.find((n) => n.id === fields.node.value)
      const enabled = n.desktop && by('Skill').length > 0
      fields.kind.options[1].disabled = !enabled
      if (!enabled) fields.kind.value = 'Agent'
      const skill = fields.kind.value === 'Skill'
      $('tr-skill').style.display = skill ? '' : 'none'
      fields.skill.disabled = !skill
      $('tr-actor').textContent = skill ? '固定执行 Agent' : '目标 Agent'
      $('tr-mode').textContent = skill
        ? '每题启用选定技能，仅优化 SKILL.md 正文，保留文件头和附件。'
        : '仅优化 Agent 指令。' +
          (!n.desktop ? '训练 Skill 需要 Studio 插件节点。' : !enabled ? '请先添加 Skill。' : '')
      if (reset)
        fields.suite.innerHTML = options(
          n.suites.map((x) => ({ id: x.name, name: x.name })),
          prior?.suite,
        )
      const s = n.suites.find((x) => x.name === fields.suite.value)
      $('tr-desc').textContent =
        `训练 ${s.train} 题　验证 ${s.val} 题　留出 ${s.test} 题　·　执行模型 ${n.model}　·　优化模型 ${n.teacher}`
      for (const [k, m] of [
        ['steps', n.maxSteps],
        ['seconds', n.maxSeconds],
        ['batch', s.train],
      ]) {
        fields[k].max = m
        fields[k].value = Math.min(m, reset ? prior?.[k] || (k === 'batch' ? 1 : m) : Number(fields[k].value))
      }
    }
    fields.kind.onchange = () => sync(false)
    fields.node.onchange = () => sync(true)
    fields.suite.onchange = () => sync(false)
    sync(true)
    submit(f, async (b) => {
      for (const key of ['rounds', 'batch', 'steps', 'seconds']) b[key] = Number(b[key])
      const r = await request('/create', { ...b, revision: rev, published })
      dismiss()
      refresh(r.id)
    })
  }
  function render() {
    const d = detail,
      r = d.report
    const panel = $('tr-main')
    panel.innerHTML = `<div class="tr-title"><div><div class="tr-row"><h2>${esc(d.name)}</h2>${badge(d.state)}</div>
      <p>${esc(d.kind || 'Agent')} · ${esc(d.expert)}${d.kind === 'Skill' ? '　·　固定 Agent ' + esc(d.actor) : ''}　·　${esc(d.suite)}　·　${esc(d.node)}</p></div>
      <div class="tr-actions">${active(d.state) ? (d.state === 'stopping' ? '' : button('停止训练', 'cancel')) : button('再次训练', 'again', 'secondary', 'refresh')}</div></div>
      <div class="tr-info">GEPA　·　${esc(d.model)}　 /　最多 ${d.rounds} 轮　 /　每批 ${d.batch} 题　 /　每题 ${d.steps} 步、${d.seconds} 秒　 /　草稿 #${d.revision}</div>
      ${d.plugin && d.state === 'unchanged' && d.candidate?.trim() !== d.original?.trim() ? '<div class="tr-warning">留出通过率未提高或存在退化，已保留原版。</div>' : ''}
      ${d.reason ? '<div class="tr-warning">' + esc(d.reason) + '</div>' : ''}
      ${r ? `<div class="tr-metrics"><div>验证通过率<b>${percent(r.valBefore)} → ${percent(r.valAfter)}</b></div><div>留出通过率<b>${percent(r.before)} → ${percent(r.after)}</b></div><div>候选数 / 会话数<b>${r.proposals} / ${r.evaluations}</b></div></div>` : ''}
      <div class="tr-tabs">${[
        ['log', '执行实况'],
        ['diff', '正文对比'],
        ['test', '留出验收'],
      ]
        .map(
          ([t, l]) =>
            `<button data-do="${t}" aria-pressed="${t === tab}" ${t !== 'log' && !r ? 'disabled' : ''}>${ic({ log: 'term', diff: 'split', test: 'tick' }[t])}${l}</button>`,
        )
        .join('')}</div>
      <div id="tr-body"></div>
      ${d.state === 'review' ? `<footer class="tr-review"><span>${d.whole ? '确认后将发布整个项目草稿' : '确认后发布为 v' + (d.published + 1)}</span><div class="tr-actions">${button('驳回', 'reject', 'ghost')}${button(tab === 'diff' ? '审核并发布' : '查看差异', 'publish', 'primary', tab === 'diff' ? 'tick' : 'next')}</div></footer>` : d.result ? `<footer class="tr-review">已发布 v${d.result} <a href="#versions">查看版本记录 →</a></footer>` : ''}`
    for (const t of ['diff', 'log', 'test'])
      on(panel, t, () => {
        tab = t
        render()
      })
    on(panel, 'again', () => create(d))
    on(panel, 'cancel', () => act('cancel', '停止训练？执行端会在安全退出后清理工作目录。'))
    on(panel, 'reject', () => act('reject', '驳回候选并保留原版？此任务的历史记录仍会保留。'))
    on(panel, 'publish', () => {
      if (tab !== 'diff') {
        tab = 'diff'
        render()
      } else publish(d)
    })
    const body = $('tr-body')
    if (tab === 'log') {
      body.innerHTML = `<div class="tr-logbar"><select id="tr-filter" aria-label="筛选事件"><option value="all">全部事件</option><option value="cmd">命令与回显</option><option value="failure">仅报错</option><option value="score">验收结果</option></select><small id="tr-total"></small><label><input type="checkbox" id="tr-follow" ${follow ? 'checked' : ''}> 跟随最新</label></div><div class="tr-console" id="tr-stream" tabindex="0"></div>`
      $('tr-filter').value = filterLog
      $('tr-filter').onchange = (e) => {
        filterLog = e.target.value
        render()
      }
      $('tr-follow').onchange = (e) => {
        follow = e.target.checked
        append([])
      }
      append(rows)
    } else if (tab === 'diff') {
      const warning = r.after <= r.before || r.test.some((x) => x.after < x.before)
      body.innerHTML =
        (warning ? `<div class="tr-warning">留出均分未提升或存在退化题，请核对验收结果。</div>` : '') +
        (d.state === 'unchanged' ? '<p>验证集未选出不同的正文，原版已保留。</p>' : '') +
        diff(d.original, d.candidate)
    } else {
      body.innerHTML = `<table class="tr-tests"><thead><tr><th>独立任务</th><th>原版</th><th>候选</th><th>判定</th></tr></thead><tbody>${r.test.map((x) => `<tr><td>${esc(x.id)}</td><td>${percent(x.before)}</td><td>${percent(x.after)}</td><td>${x.after > x.before ? '提升' : x.after < x.before ? '<strong>退化</strong>' : '持平'}</td></tr>`).join('')}</tbody></table>`
    }
  }
  function append(batch) {
    const box = $('tr-stream')
    box.querySelector('.tr-wait')?.remove()
    for (const e of batch) {
      if (
        filterLog === 'cmd'
          ? !['command', 'failure', 'output'].includes(e.kind)
          : filterLog !== 'all' && filterLog !== e.kind
      )
        continue
      const line = document.createElement('div')
      line.className = 'tr-line ' + e.kind
      line.innerHTML = `<time>${time(e.stamp)}</time><b>${events[e.kind]}</b><code>${esc(e.detail)}</code>`
      box.append(line)
    }
    if (!box.childElementCount)
      box.innerHTML =
        '<p class="tr-wait">' +
        (detail.state === 'queued' ? '等待执行端领取任务…' : '暂无匹配的记录') +
        '</p>'
    $('tr-total').textContent =
      rows.length + ' 条事件 · ' + rows.filter((x) => x.kind === 'failure').length + ' 次报错'
    if (follow) box.scrollTop = box.scrollHeight
  }
  // Align Markdown lines with a bounded longest-common-subsequence table.
  function diff(original, candidate) {
    const a = original.split(/\r?\n/),
      b = candidate.split(/\r?\n/),
      m = a.length,
      n = b.length
    const header = (minus = '', plus = '') =>
      `<div class="tr-pair"><b>原版 ${esc(detail.kind || 'Agent')} <span>${minus}</span></b><b>候选 ${esc(detail.kind || 'Agent')} <span>${plus}</span></b></div>`
    if (m * n > 1200000 || m + n > 5000)
      return (
        '<div class="tr-diff">' +
        header() +
        `<div class="tr-pair"><pre>${esc(original)}</pre><pre>${esc(candidate)}</pre></div></div>`
      )
    const cell = (value, num, cls = '') =>
      value === undefined
        ? '<pre class="tr-gap"></pre>'
        : `<pre class="${cls}" data-number="${num}">${esc(value)}</pre>`
    const t = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
    for (let i = m - 1; i >= 0; i--)
      for (let j = n - 1; j >= 0; j--)
        t[i][j] = a[i] === b[j] ? 1 + t[i + 1][j + 1] : Math.max(t[i + 1][j], t[i][j + 1])
    let i = 0,
      j = 0,
      minus = 0,
      plus = 0,
      html = ''
    while (i < m || j < n) {
      if (i < m && j < n && a[i] === b[j]) {
        html += '<div class="tr-pair">' + cell(a[i], i + 1) + cell(b[j], j + 1) + '</div>'
        i++
        j++
        continue
      }
      const left = i,
        right = j
      while ((i < m || j < n) && !(i < m && j < n && a[i] === b[j])) {
        if (j === n || (i < m && t[i + 1][j] >= t[i][j + 1])) i++
        else j++
      }
      minus += i - left
      plus += j - right
      for (let k = 0; k < Math.max(i - left, j - right); k++) {
        const l = left + k,
          r = right + k
        html +=
          '<div class="tr-pair">' +
          cell(l < i ? a[l] : undefined, l + 1, 'tr-old') +
          cell(r < j ? b[r] : undefined, r + 1, 'tr-new') +
          '</div>'
      }
    }
    return '<div class="tr-diff">' + header('− ' + minus + ' 行', '+ ' + plus + ' 行') + html + '</div>'
  }
  async function act(action, label) {
    if (!confirm(label)) return
    const id = selected
    try {
      await request('/' + id + '/' + action, {})
      refresh(id)
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  function publish(d) {
    const caution = d.report.after <= d.report.before || d.report.test.some((x) => x.after < x.before)
    show(
      head('确认发布 v' + (d.published + 1)) +
        `<form class="projectForm" id="tr-publish">
    <p>${esc(project.name)} · ${esc(d.expert)}<br>${d.whole ? '将发布整个项目草稿，包括其他尚未发布的资产。' : '只更新该 ' + esc(d.kind || 'Agent') + ' 的正文，其他已发布资产保持不变。'}现有会话仍使用原版本。</p>
    ${caution ? '<div class="tr-warning">候选存在退化或未提升，请谨慎确认。</div>' : ''}
    <label>版本名称<input name="label" maxlength="120" required value="${esc(('训练 · ' + d.name).slice(0, 120))}"></label>
    <label>发布说明<textarea name="notes" maxlength="3000"></textarea></label>
    <label class="tr-confirm"><input type="checkbox" required> 我已核对正文差异、验收结果及发布范围</label>
    <footer>${btn('取消', 'dismiss()', 'flat')}<button type="submit" class="green">确认发布</button></footer></form>`,
    )
    submit($('tr-publish'), async (b) => {
      const res = await request('/' + d.id + '/publish', { ...b, confirm: d.id, whole: d.whole })
      dismiss()
      await switchProject(projectId)
      toast('已发布 v' + res.version, 'success')
    })
  }
  return { enter, leave, badge }
})()
