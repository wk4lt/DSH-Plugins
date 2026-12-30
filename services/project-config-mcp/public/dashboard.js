// Private project overview. Only summary statistics are needed here, never commands or prompts.
const Dashboard = (() => {
  let generation = 0, timer, current
  function leave() {
    generation++
    clearTimeout(timer)
    current = null
    $('projects').replaceChildren()
  }
  function fold() {
    const closed = document.body.classList.toggle('folded')
    $('fold').setAttribute('aria-expanded', String(!closed))
    $('fold').title = closed ? '展开侧栏' : '折叠侧栏'
    $('fold').setAttribute('aria-label', $('fold').title)
  }
  function enter() {
    $('fold').innerHTML = ic('panel')
    $('crumbName').textContent = project?.name || 'DSH Studio'
    $('crumbIcon').innerHTML = ic('next')
    $('projectIcon').textContent = [...(project?.name || 'P')][0].toUpperCase()
    $('nodeStatus').hidden = true
    for (const a of $('sections').querySelectorAll('a')) {
      a.title = a.querySelector('span').textContent
      a.setAttribute('aria-label', a.title)
    }
    if (project && page !== 'training') refresh(generation)
  }
  function status(online,pending) {
    $('nodeStatus').hidden = !['projects','training'].includes(page)
    $('nodeStatus').textContent = online ? online + ' 个执行节点在线' : '暂无在线节点'
    $('nodeStatus').classList.toggle('online', !!online)
    $('pendingCount').hidden = !pending
    $('pendingCount').textContent = pending
  }
  async function refresh(epoch) {
    const id = project.id
    try {
      const data = await adminRequest('/api/admin/training/' + id + '?summary=1')
      if (epoch !== generation || id !== project?.id) return
      current = data
      status(data.online,data.pending)
      if (page === 'projects') drawTraining()
    } catch {
      if (epoch === generation && $('homeTask')) $('homeTask').textContent = '无法读取训练信息，请稍后刷新'
    } finally {
      if (epoch === generation && page === 'projects') timer = setTimeout(() => refresh(epoch), 10000)
    }
  }
  function when(stamp) {
    if (!stamp) return '暂无记录'
    const minutes = Math.floor((Date.now() - stamp) / 60000)
    if (minutes < 1) return '刚刚'
    if (minutes < 60) return minutes + ' 分钟前'
    if (minutes < 1440) return Math.floor(minutes/60) + ' 小时前'
    return new Date(stamp).toLocaleDateString('zh-CN')
  }
  function home(target) {
    const drafts = rev !== project.publishedDraft
    const meta = areas.filter(([type]) => types.includes(type))
    const times = new Map(project.activity || [])
    const latest = [...db].reverse().sort((a,b) => (times.get(b.id)||0) - (times.get(a.id)||0)).slice(0,5)
    target.innerHTML = `
      <section class="projectHero">
        <div class="heroName"><h2>${esc(project.name)}</h2><span>${published ? 'v'+published+' 已发布' : '未发布'}</span></div>
        <p>${esc(project.summary || '暂无项目简介')}</p>
        <div class="projectTools">
          ${btn('编辑信息','projectForm(false)','btn btn-secondary','edit')}
          <a href="#versions">版本管理 ${ic('arrow')}</a>
          ${drafts ? btn('发布草稿 #'+rev,'publishAssets()','btn btn-primary') : ''}
        </div>
      </section>
      <div class="homeTitle"><h2>研发资产 <small>${db.length}</small></h2>
        <div class="projectTools">
          ${btn('从其他项目复制','copyForm()','btn btn-ghost','copy')}
          ${btn('导入资产','guide()','btn btn-ghost','send')}
          ${btn('导出草稿','download()','btn btn-ghost','down')}
        </div>
      </div>
      <section class="assetGrid">${meta.map(([type,_,icon,hint])=>`
        <a href="#${type.toLowerCase()}" title="${hint}">
          <span class="kind ${type}">${ic(icon)}</span><strong>${type}</strong>
          <b>${by(type).length}</b>${ic('upRight')}
        </a>`).join('')}</section>
      <div class="homeGrid">
        <section class="recent">
          <div class="homeTitle"><h2>${times.size ? '最近更新':'项目资产'}</h2><small>共 ${db.length} 项资产</small></div>
          <div class="recentRow"><span>资产名称</span><span>类型</span><span>更新时间</span></div>
          ${latest.map(a=>`<button class="recentRow" data-asset="${esc(a.id)}">
            <span><span class="kind ${a.type}">${ic(meta.find(m=>m[0]===a.type)[2])}</span>
              <strong title="${esc(a.name)}">${esc(a.name)}</strong></span><span>${a.type}</span>
            <time title="${times.has(a.id)?new Date(times.get(a.id)).toLocaleString('zh-CN'):''}">${when(times.get(a.id))}</time>${ic('next')}</button>`).join('')}
          ${db.length ? '' : '<p class="homeEmpty">还没有资产。选择上方类型新建，或导入已有资产。</p>'}
        </section>
        <section class="homeTraining">
          <a class="homeTitle" href="#training"><h2>训练中心</h2>${ic('upRight')}</a>
          <div id="homeTask">正在读取训练信息…</div>
        </section>
      </div>`
    for (const row of target.querySelectorAll('[data-asset]')) row.onclick = () => {
      const asset = get(row.dataset.asset)
      if (asset) choose(asset.type,asset.id)
    }
    if (current) drawTraining()
  }
  function drawTraining() {
    const panel = $('homeTask')
    if (!panel) return
    const job = current.latest
    if (!job) {
      panel.innerHTML = `<div class="homeEmpty">${ic('train')}<b>暂无训练任务</b>在训练中心配对节点，选择 Agent 或 Skill 开始训练。</div>
        <a href="#training" class="btn btn-primary">进入训练中心 ${ic('arrow')}</a>`
      return
    }
    const has = !!job.total
    const delta = has ? +(100*(job.after-job.before)).toFixed(1) : 0
    const percent = v => +(100*v).toFixed(1) + '%'
    const html = `<div class="homeTitle"><strong>${esc(job.name)}</strong>${Training.badge(job.state)}</div>
      <div class="taskMeta">${esc(job.expert)}　/　GEPA</div>
      ${has?`<div class="taskScore">留出通过率
        <div><b>${percent(job.before)}</b>${ic('arrow')}<b>${percent(job.after)}</b>
          <strong class="${delta<0?'regressed':''}">${delta>0?'+':''}${delta} 个百分点</strong></div>
        <div class="scoreBar"><i style="width:${percent(job.after)}"></i><i style="width:${percent(Math.min(job.before,job.after))}"></i></div>
        留出集 ${job.total} 题，候选通过 ${Math.round(job.total*job.after)} 题</div>`:
        `<p class="homeEmpty">${esc(job.suite)} · ${esc(job.node)}<br>最多 ${job.rounds} 轮，每批 ${job.batch} 题</p>`}
      <a id="homeDetail" href="#training" class="btn btn-primary">${ic(has?'split':'term')}${has?'查看对比':'查看执行记录'}</a>`
    if (panel.dataset.key === job.id+job.state) return
    panel.dataset.key = job.id+job.state
    panel.innerHTML = html
    $('homeDetail').onclick = () => sessionStorage.setItem('training-'+project.id,job.id)
  }
  return {enter,home,leave,status,fold}
})()
