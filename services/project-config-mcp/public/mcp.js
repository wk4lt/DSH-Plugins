function mcpEditor(a) {
  return (
    '<div class="mcpEditor">' +
    field('逻辑名', 'draft.key', a.key) +
    '<small>例如 code。Skill 通过 metadata.mcp 引用，逻辑名在同一项目内唯一。</small>' +
    field('服务地址 · Streamable HTTP', 'draft.url', a.url) +
    '<small>填写含路径的完整地址，例如 https://code.example.org/mcp。请勿填写令牌，认证信息仅在 DSH 本机配置。</small>' +
    field('用途说明（选填）', 'draft.content', a.content) +
    '<div class="row">' +
    btn('测试连接并查看工具', 'probeEndpoint(this)', 'btn btn-secondary', 'test') +
    '<small>由 Studio 后台读取工具目录，首次测试需授权</small></div>' +
    '<div id="discovery" role="status" aria-live="polite"></div></div>'
  )
}

const probePermissions = (change) => adminRequest('/api/admin/mcp-probes', change)

async function probeEndpoint(button) {
  const el = $('discovery'),
    url = draft.url
  const current = () => el === $('discovery') && page === 'MCP' && draft?.url === url
  button.disabled = true
  el.className = ''
  el.textContent = '正在从 Studio 后台连接…'
  try {
    const r = await api('probe', { url })
    if (!current()) return
    if (r.needsApproval) {
      el.innerHTML =
        '<strong>允许 Studio 后台测试此地址？</strong><p><code>' +
        esc(r.url) +
        '</code></p><p>仅授权这个完整地址，所有项目共用。可在「系统设置」撤销。测试不携带密钥，也不调用业务工具。</p>' +
        '<div class="row"><button class="green" type="button">允许并测试</button><button type="button">取消</button></div>'
      const [approve, cancel] = el.querySelectorAll('button')
      cancel.onclick = () => el.replaceChildren()
      approve.onclick = async () => {
        if (!current()) return
        button.disabled = true
        el.textContent = '正在保存授权…'
        try {
          await probePermissions({ action: 'allow', url: r.url })
          if (current()) await probeEndpoint(button)
        } catch (e) {
          if (current()) showProbeError(el, e)
        } finally {
          button.disabled = false
        }
      }
      return
    }
    const { tools, truncated } = r
    el.innerHTML =
      '<strong>后台连接成功 · ' +
      tools.length +
      ' 个工具' +
      (truncated ? '（已截断）' : '') +
      '</strong>' +
      tools.map((t) => '<div><b>' + esc(t.name) + '</b><p>' + esc(t.description) + '</p></div>').join('')
  } catch (e) {
    if (current()) showProbeError(el, e)
  } finally {
    button.disabled = false
  }
}

function showProbeError(el, error) {
  el.className = 'failed'
  el.textContent =
    error instanceof TypeError ? '浏览器无法联系 Studio 后台，请检查管理台连接后重试。' : error.message
}

async function loadProbeSettings() {
  const form = $('probeForm'),
    list = $('probeList')
  form.hidden = true
  list.textContent = '正在读取…'
  const renderList = ({ addresses }) => {
    list.className = ''
    form.hidden = false
    list.replaceChildren()
    if (!addresses.length) list.textContent = '暂无授权地址。也可以在 MCP 页面首次测试时授权。'
    for (const { url, fixed } of addresses) {
      const row = document.createElement('div')
      row.innerHTML =
        '<code>' +
        esc(url) +
        '</code>' +
        (fixed
          ? '<small>环境变量管理</small>'
          : '<button type="button" class="btn btn-sm btn-danger">撤销</button>')
      if (!fixed)
        row.querySelector('button').onclick = async () => {
          if (!confirm('撤销此地址的后台测试权限？将对所有项目生效。\n\n' + url)) return
          renderList(await probePermissions({ action: 'revoke', url }))
          toast('已撤销测试权限', 'success')
        }
      list.append(row)
    }
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    const input = $('probeUrl')
    renderList(await probePermissions({ action: 'allow', url: input.value.trim() }))
    input.value = ''
    toast('地址已允许测试', 'success')
  }
  try {
    renderList(await probePermissions())
  } catch (e) {
    showProbeError(list, e)
  }
}
