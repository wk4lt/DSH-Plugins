window.__ModuleLoader__.load({
  id: '@wk4lt/dsh-software-workflow',
  factory(require) {
    const { createElement: h, useState, useEffect, useRef } = require('react')
    async function request(body) {
      const res = await fetch('/api/dsh-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const value = await res.json()
      if (!res.ok) throw Error(value.error || '操作失败')
      return value
    }
    const button = (text, click, disabled = false, accent = false) =>
      h(
        'button',
        {
          type: 'button',
          onClick: click,
          disabled,
          style: {
            color: accent ? 'white' : 'inherit',
            background: accent ? '#06795f' : 'transparent',
            border: '1px solid #8886',
            borderRadius: 7,
            maxWidth: '100%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            padding: '6px 12px',
            font: 'inherit',
            cursor: 'pointer',
            opacity: disabled && !accent ? 0.55 : 1,
          },
        },
        text,
      )
    const row = { display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }
    const grid = { display: 'grid', gap: 12, minWidth: 0 }
    const field = {
      padding: 9,
      color: 'inherit',
      background: 'transparent',
      border: '1px solid #8886',
      borderRadius: 7,
      width: '100%',
    }
    function McpCredential() {
      const [url, setUrl] = useState(''),
        [token, setToken] = useState(''),
        [msg, say] = useState(''),
        [busy, lock] = useState(false)
      async function update(clear) {
        lock(true)
        try {
          await request({ action: 'mcpCredential', url: url.trim(), token: clear ? '' : token.trim(), clear })
          setToken('')
          say((clear ? '已清除' : '已保存') + '。已连接的会话需在 Studio 中点「重新连接」。')
        } catch (e) {
          say(e.message)
        } finally {
          lock(false)
        }
      }
      return h(
        'details',
        null,
        h('summary', { style: { cursor: 'pointer' } }, '本机 MCP 凭据（可选）'),
        h(
          'div',
          { style: { ...grid, marginTop: 12 } },
          h(
            'small',
            null,
            '令牌以明文保存在 DSH 主机，仅用于完全匹配的服务地址。不同项目共用同一地址时也会共用令牌。',
          ),
          h(
            'label',
            null,
            'MCP 服务地址',
            h('input', {
              style: field,
              value: url,
              disabled: busy,
              placeholder: 'https://host.example/mcp',
              onChange: (e) => {
                setUrl(e.target.value)
                say('')
              },
            }),
          ),
          h(
            'label',
            null,
            'Bearer 令牌',
            h('input', {
              style: field,
              value: token,
              type: 'password',
              autoComplete: 'new-password',
              disabled: busy,
              onChange: (e) => setToken(e.target.value),
            }),
          ),
          h(
            'div',
            { style: row },
            button('保存凭据', () => update(false), busy || !url.trim() || !token.trim()),
            button('清除该地址凭据', () => update(true), busy || !url.trim()),
          ),
          h('div', { role: 'status' }, msg),
        ),
      )
    }
    function ProjectSettings() {
      const [c, set] = useState(null),
        [msg, say] = useState(''),
        [busy, lock] = useState(false)
      useEffect(() => {
        request({ action: 'settings' })
          .then(set)
          .catch((e) => say(e.message))
      }, [])
      async function act(action) {
        lock(true)
        try {
          const v = await request({ ...c, action })
          if (action === 'save') {
            set(v)
            say('已保存，请重新打开当前对话中的 Studio。')
          } else say('连接成功，可用项目 ' + v.count + ' 个')
        } catch (e) {
          say(e.message)
        } finally {
          lock(false)
        }
      }
      if (!c) return h('p', null, msg || '正在读取设置…')
      return h(
        'section',
        { style: { ...grid, maxWidth: 580 } },
        h('h3', null, 'DSH Studio'),
        h(
          'label',
          null,
          h('input', {
            type: 'checkbox',
            checked: c.enabled,
            onChange: (e) => set({ ...c, enabled: e.target.checked }),
          }),
          ' 启用项目资产',
        ),
        h(
          'label',
          null,
          '服务地址',
          h('input', {
            style: field,
            value: c.url,
            onChange: (e) => set({ ...c, url: e.target.value }),
            placeholder: 'http://服务器地址:3900',
          }),
        ),
        h(
          'label',
          null,
          '读取密钥',
          h('input', {
            style: field,
            type: 'password',
            disabled: !!c.clear,
            value: c.token || '',
            autoComplete: 'new-password',
            placeholder: c.saved ? '留空沿用同一地址的密钥' : '服务未配置密钥时留空',
            onChange: (e) => set({ ...c, token: e.target.value }),
          }),
        ),
        c.saved &&
          h(
            'label',
            null,
            h('input', {
              type: 'checkbox',
              checked: !!c.clear,
              onChange: (e) => set({ ...c, clear: e.target.checked }),
            }),
            ' 清除已保存密钥',
          ),
        h(
          'div',
          { style: row },
          button('测试连接', () => act('test'), busy),
          button('保存设置', () => act('save'), busy, true),
        ),
        h('div', { role: 'status' }, msg),
        h('small', null, '在对话中选择项目，按需读取所选资产。现有对话保留已选版本。'),
        h(McpCredential),
      )
    }
    const raw = (text) =>
      h(
        'pre',
        {
          style: {
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            maxHeight: 300,
            overflow: 'auto',
            background: '#8881',
            padding: 12,
            borderRadius: 8,
            margin: 0,
            fontSize: 12,
            userSelect: 'text',
          },
        },
        text,
      )
    function Inspector({ debug, act, busy }) {
      const [actual, choose] = useState(false)
      const d = actual ? debug.actual : debug.preview
      const c = debug.cache
      return h(
        'section',
        { style: { ...grid, borderTop: '1px solid #8885', paddingTop: 12 } },
        h(
          'div',
          { style: row },
          button('注入预览', () => choose(false), false, !actual),
          button('最近回调', () => choose(true), false, actual),
          button('刷新记录', () => act('view'), busy),
        ),
        h(
          'small',
          null,
          '仅展示 Studio 交给 DSH 的内容。宿主提示词、历史对话和其他插件内容不在此列。关闭开发者模式会清除本次记录。',
        ),
        !d
          ? actual
            ? '开启后发送一条消息，再来查看。'
            : '先选择一个项目。'
          : h(
              'div',
              { style: { ...grid, gap: 7 } },
              h(
                'b',
                null,
                d.project +
                  ' · v' +
                  d.revision +
                  (d.turn ? ' · 第 ' + d.turn + ' 轮 / 第 ' + d.modelStep + ' 次请求' : '') +
                  (d.at ? ' · ' + new Date(d.at).toLocaleTimeString() : ''),
              ),
              actual &&
                debug.preview &&
                JSON.stringify(d.ids) !== JSON.stringify(debug.preview.ids) &&
                h('b', null, '选择已更改。这里保留上次交给 DSH 的内容。'),
              ...d.blocks.map((b) =>
                h(
                  'details',
                  { key: b.id },
                  h(
                    'summary',
                    null,
                    (b.type === 'Skill' ? 'Skill · 原生目录' : b.type) + ' / ' + b.name + ' · ' + b.source,
                  ),
                  raw(b.text),
                ),
              ),
              ...[
                ['原生角色 · persona', d.section],
                ['工作流 · context', d.workflow],
                ['参考资料 · context', d.knowledge],
              ]
                .filter((x) => x[1])
                .map(([name, t]) =>
                  h('div', { key: name }, h('b', null, name + ' · ' + t.length + ' 字符'), raw(t)),
                ),
              ...(d.reads || []).map((r, i) =>
                h(
                  'details',
                  { key: 'read' + i },
                  h('summary', null, 'Skill 加载记录 · ' + r.path + ' / 偏移 ' + r.offset),
                  raw(r.text),
                ),
              ),
              !d.blocks.length && '当前没有注入内容',
            ),
        h(
          'details',
          null,
          h(
            'summary',
            null,
            '当前连接缓存 · ' + c.count + ' 个对象 · ' + (c.size / 1024).toFixed(1) + ' KiB',
          ),
          h('p', null, '本项目最近读取记录，同一服务和读取密钥下的会话共享。'),
          ...c.events.map((x, i) =>
            h(
              'div',
              { key: i },
              new Date(x.at).toLocaleTimeString() +
                ' · ' +
                (x.hit ? '命中' : '下载') +
                ' / ' +
                x.name +
                ' · ' +
                x.size +
                ' B · ' +
                x.sha,
            ),
          ),
          button('清理所有连接未占用的缓存', () => act('prune'), busy),
        ),
      )
    }
    function Studio({ sessionId, compact, host }) {
      const [view, set] = useState(null),
        [open, toggle] = useState(false),
        [busy, lock] = useState(false),
        [error, fail] = useState('')
      const [q, search] = useState('')
      const preset = view?.preset
      const modal = useRef(null),
        requestId = useRef(0)
      const [remember, rememberSet] = useState(false)
      async function act(action, extra = {}) {
        if (!sessionId) return
        const seq = ++requestId.current
        lock(true)
        fail('')
        try {
          const payload = {
            action,
            sessionId,
            version: view?.version,
            selection: view?.selection,
            ...extra,
          }
          let v = await request(payload)
          if (seq !== requestId.current) return
          if (v.confirmMcp) {
            const list = v.confirmMcp.map((m) => m.key + '  ' + m.url).join('\n')
            if (
              !window.confirm(
                '允许此会话连接以下 MCP 服务？服务将提供工具和指令，并收到调用参数。仅连接你信任的地址。\n\n' +
                  list,
              )
            )
              return
            v = await request({ ...payload, approve: v.approve })
            if (v.confirmMcp) throw Error('服务已更新，请重新选择')
          }
          if (seq !== requestId.current) return
          set(v)
          if (action === 'list' || action === 'project' || action === 'remember') rememberSet(v.remember)
          if (v.warning) fail(v.warning)
          if (action === 'project') {
            search('')
          }
        } catch (e) {
          if (seq === requestId.current) fail(e.message)
        } finally {
          if (seq === requestId.current) lock(false)
        }
      }
      useEffect(() => {
        act('view')
      }, [sessionId])
      if (!sessionId) return null
      const assets = view?.assets || [],
        ids = view?.ids || [],
        excluded = view?.excluded || []
      const selected = assets.filter((a) => ids.includes(a.id) || view.linked?.includes(a.id))
      const agent = selected.find((a) => a.type === 'Agent')
      function choose(a) {
        if (a.auto) {
          const off = excluded.includes(a.id)
          return act('select', {
            ids: ids.filter((id) => id !== a.id),
            excluded: off ? excluded.filter((id) => id !== a.id) : [...excluded, a.id],
          })
        }
        const previous = ['Agent', 'Workflow'].includes(a.type)
          ? selected.find((x) => x.type === a.type)
          : null
        const next = ids.filter((id) => id !== a.id && id !== previous?.id)
        if (!ids.includes(a.id)) next.push(a.id)
        act('select', { ids: next })
      }
      async function fresh() {
        lock(true)
        try {
          const sessions = host.get('sessions'),
            ui = host.get('uiWorkspace')
          if (!sessions || !ui) throw Error('当前客户端无法创建会话，请使用 DSH 的新建会话按钮。')
          const workspace = host
            .get('workspaces')
            ?.list.getSnapshot()
            .items.find((x) => x.sessionIds.includes(sessionId))
          const id = await sessions.create({
            ...(workspace ? { workspaceId: workspace.workspaceId } : { cwd: preset.initial }),
            agentPreset: preset.origin,
          })
          if (id === sessionId) throw Error('旧会话仍在使用，请从工作区新建会话。')
          if (preset.model) {
            const result = await host.get('remote').session.selectModel({ sessionId: id, ...preset.model })
            if (!result.ok) throw Error('已创建空会话，但未能沿用模型。请在新会话中选择模型。')
          }
          if (view.project)
            await request({ action: 'inherit', sessionId: id, source: sessionId, version: view.version })
          modal.current.close()
          ui.openSession(id)
        } catch (e) {
          fail(e.message)
        } finally {
          lock(false)
        }
      }
      const title = view?.name
        ? view.name +
          ' · v' +
          view.revision +
          (selected.length && !compact ? ' / ' + selected.map((a) => a.name).join('、') : '')
        : 'DSH Studio'
      const project = view?.project || '',
        projects = view?.projects || []
      const bind = (id) => act('project', { project: id, remember })
      const latest = projects.find((a) => a.id === project)?.published
      return h(
        'div',
        { style: { fontSize: 13, textAlign: 'left', maxWidth: '100%' } },
        button(
          title + ' ▾',
          () => {
            modal.current.showModal()
            toggle(true)
            act('list')
          },
          false,
          !!project,
        ),
        h(
          'dialog',
          {
            ref: modal,
            onClose: () => toggle(false),
            style: {
              margin: 'auto',
              padding: 0,
              color: 'CanvasText',
              background: 'Canvas',
              width: 'min(640px,92vw)',
              maxHeight: '83vh',
              border: '1px solid #8886',
              borderRadius: 15,
              boxShadow: '0 12px 60px #0003',
              whiteSpace: 'normal',
              lineHeight: 1.6,
            },
          },
          open &&
            h(
              'section',
              { style: { ...grid, padding: 20, overflowWrap: 'anywhere' } },
              h(
                'div',
                {
                  style: {
                    ...row,
                    position: 'sticky',
                    top: 0,
                    zIndex: 1,
                    padding: '8px 0',
                    background: 'Canvas',
                    justifyContent: 'space-between',
                  },
                },
                h('b', { style: { fontSize: 17 } }, 'DSH Studio'),
                button('完成', () => modal.current.close(), busy),
              ),
              error && h('div', { role: 'alert', style: { color: '#cb5641' } }, error),
              view?.disabled
                ? h('p', null, '请先在设置 → DSH Studio 启用并保存服务地址。')
                : h(
                    'div',
                    { style: grid },
                    h(
                      'select',
                      {
                        style: field,
                        value: project,
                        disabled: busy || (preset?.locked && !!agent),
                        'aria-label': '选择项目',
                        onChange: (e) => bind(e.target.value),
                      },
                      h('option', { value: '' }, '不使用项目'),
                      project &&
                        !projects.some((a) => a.id === project) &&
                        h('option', { value: project }, view.name),
                      ...projects.map((a) =>
                        h(
                          'option',
                          { key: a.id, value: a.id },
                          a.name + (a.summary ? ' · ' + a.summary : ''),
                        ),
                      ),
                    ),
                    preset &&
                      h(
                        'div',
                        {
                          style: {
                            ...grid,
                            gap: 4,
                            padding: '10px 13px',
                            background: '#67869912',
                            borderRadius: 9,
                          },
                        },
                        h(
                          'div',
                          { style: { ...row, justifyContent: 'space-between' } },
                          h('strong', null, preset.consistent ? preset.role || 'DSH 原生角色' : '预设未匹配'),
                          h('small', null, '生效预设 · ' + (preset.effective || '未挂载')),
                        ),
                        preset.consistent &&
                          preset.role &&
                          h(
                            'small',
                            { style: { color: view.promptCheck?.matched === false ? '#bd512e' : undefined } },
                            view.promptCheck
                              ? new Date(view.promptCheck.at).toLocaleTimeString() +
                                  (view.promptCheck.matched
                                    ? ' · 发送前核对通过，当前系统提示词含一份完整的专家正文。'
                                    : ' · 发送前核对失败，Studio 指令缺失或重复，已拦截。')
                              : '当前选择暂无发送前核对记录。发送后重新打开面板查看。',
                          ),
                        preset.consistent &&
                          preset.role &&
                          h(
                            'small',
                            null,
                            '查看首轮正文请打开「轨迹 → 初始系统提示词 → 系统提示词」，宿主标识下是专家正文。',
                          ),
                        !!view.skillNames?.length &&
                          h(
                            'small',
                            { style: { overflowWrap: 'anywhere' } },
                            '已挂载技能 · ' +
                              view.skillNames
                                .map((name) =>
                                  view.slashNames?.includes(name) ? '/' + name : name + '（不可手动调用）',
                                )
                                .join('、'),
                          ),
                        h('small', null, '当前目录 · ' + (preset.cwd || '未知')),
                        !preset.consistent &&
                          h(
                            'small',
                            { style: { color: '#bd512e' } },
                            '目标预设 ' + (preset.target || '未知') + '。请在首轮前重新选择，或新建会话。',
                          ),
                        !preset.available &&
                          h('small', null, '当前环境不支持替换专家。可使用 standard 或 ptc 预设。'),
                        preset.locked &&
                          h(
                            'div',
                            { style: { ...row, justifyContent: 'space-between' } },
                            h('small', null, '本会话角色已锁定，可继续调整流程、资料和技能。'),
                            button('同工作区新建会话', fresh, busy),
                          ),
                        preset.locked &&
                          h('small', null, '沿用模型与项目版本，不复制历史。请在新会话中选择专家。'),
                        view.tools &&
                          h(
                            'details',
                            null,
                            h('summary', null, '当前可用工具 · ' + view.tools.length + ' 项（执行能力）'),
                            h('small', null, view.tools.join(' · ')),
                          ),
                      ),
                    view?.offline && h('small', null, '服务离线，使用本地缓存。未下载的材料需要恢复连接。'),
                    view?.canRemember &&
                      h(
                        'label',
                        null,
                        h('input', {
                          type: 'checkbox',
                          checked: remember,
                          disabled: busy,
                          onChange: (e) => {
                            rememberSet(e.target.checked)
                            if (project) act('remember', { remember: e.target.checked })
                          },
                        }),
                        ' 在此工作区的新对话中默认使用此项目',
                      ),
                    !project
                      ? h(
                          'small',
                          null,
                          busy
                            ? '正在读取项目…'
                            : projects.length
                              ? '选择项目后只加载目录与默认资料。'
                              : '暂无已发布项目。',
                        )
                      : h(
                          'div',
                          { style: grid },
                          h(
                            'div',
                            { style: row },
                            h('b', null, view.name + ' · v' + view.revision),
                            latest > view.revision &&
                              button(
                                '切到 v' + latest + ' 并清空选择',
                                () => bind(project),
                                busy || (preset?.locked && !!agent),
                              ),
                            button(
                              preset?.locked && agent ? '清空可选项' : '清空选择',
                              () =>
                                act('select', {
                                  ids: preset?.locked && agent ? [agent.id] : [],
                                  excluded: assets.filter((a) => a.auto).map((a) => a.id),
                                }),
                              busy || !selected.length,
                            ),
                          ),
                          h('input', {
                            type: 'search',
                            style: field,
                            value: q,
                            placeholder: '搜索名称或目录',
                            onChange: (e) => search(e.target.value),
                          }),
                          ...['Agent', 'Workflow', 'Context', 'Skill', 'MCP'].map((t) => {
                            const items = assets.filter(
                              (a) =>
                                a.type === t && (a.name + a.folder).toLowerCase().includes(q.toLowerCase()),
                            )
                            return items.length
                              ? h(
                                  'div',
                                  { key: t, style: row },
                                  h(
                                    'b',
                                    { style: { minWidth: 70 } },
                                    t + (['Agent', 'Workflow'].includes(t) ? ' · 单选' : ' · 多选'),
                                  ),
                                  ...items.map((a) =>
                                    h(
                                      'span',
                                      { key: a.id, title: a.folder + ' / ' + a.id },
                                      button(
                                        (items.some((b) => a.name === b.name && a.id !== b.id)
                                          ? a.folder + ' / '
                                          : '') +
                                          a.name +
                                          (view.required.includes(a.id)
                                            ? a.type === 'MCP'
                                              ? ' · 依赖'
                                              : ' · 专家必需'
                                            : a.auto
                                              ? excluded.includes(a.id)
                                                ? ' · 默认已关'
                                                : ' · 项目默认'
                                              : ''),
                                        () => choose(a),
                                        busy ||
                                          view.required.includes(a.id) ||
                                          (a.type === 'Agent' && (preset.locked || !preset.available)),
                                        ids.includes(a.id) || view.linked.includes(a.id),
                                      ),
                                    ),
                                  ),
                                )
                              : null
                          }),
                          !!view.mcps?.length &&
                            h(
                              'section',
                              { style: { borderTop: '1px solid #8884', paddingTop: 8 } },
                              h(
                                'div',
                                { style: row },
                                h('b', null, '本会话的 MCP 服务'),
                                button('刷新', () => act('view'), busy),
                                button('重新连接', () => act('reconnect'), busy),
                              ),
                              ...view.mcps.map((m) =>
                                h(
                                  'details',
                                  { key: m.id, style: { marginTop: 8, overflowWrap: 'anywhere' } },
                                  h(
                                    'summary',
                                    { style: { cursor: 'pointer' } },
                                    m.name +
                                      ' · ' +
                                      ({
                                        connected: '已连接',
                                        connecting: '连接中',
                                        reconnecting: '重连中',
                                        failed: '连接失败',
                                      }[m.state] || '未连接') +
                                      ' · ' +
                                      m.tools.length +
                                      ' 个工具',
                                  ),
                                  h('p', null, m.source + ' · ' + m.url),
                                  ...m.tools.map((t) => h('div', { key: t }, h('code', null, t))),
                                ),
                              ),
                            ),
                          view.flow &&
                            h(
                              'details',
                              { style: { lineHeight: 1.6 } },
                              h(
                                'summary',
                                { style: { cursor: 'pointer' } },
                                '流程 · ' +
                                  view.flow.steps.length +
                                  ' 步 · ' +
                                  {
                                    ready: '发送消息后启动',
                                    active: '下次发送时继续',
                                    completed: '清单已完成',
                                    detached: '清单已变更，暂停跟踪',
                                  }[view.flow.state],
                              ),
                              h('small', null, '全程使用当前 Agent。确认步骤由模型提示，任务栏只记录进度。'),
                              ...view.flow.steps.map((s) =>
                                h(
                                  'div',
                                  { key: s.content },
                                  s.content +
                                    (s.approval ? ' · 需确认' : '') +
                                    (s.status === 'completed'
                                      ? ' · 已完成'
                                      : s.status === 'in_progress'
                                        ? ' · 进行中'
                                        : ''),
                                ),
                              ),
                              h('small', null, '取消选择可停止跟踪。重新选择将从第一步开始。'),
                            ),
                          h(
                            'small',
                            null,
                            '选中即生效。专家依赖随专家挂载，Skill 正文按需读取。取消选择不会抹去历史消息。',
                          ),
                          h(
                            'label',
                            null,
                            h('input', {
                              type: 'checkbox',
                              checked: !!view.debug,
                              disabled: busy,
                              onChange: (e) => act('debug', { enabled: e.target.checked }),
                            }),
                            ' 开发者模式 · 查看上下文拼接',
                          ),
                          view.debug && h(Inspector, { debug: view.debug, act, busy }),
                        ),
                  ),
            ),
        ),
      )
    }
    return {
      inject: ['slots', 'sessions', 'remote', 'remote.session'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            { name: 'settings.section', id: 'wk4lt-studio', order: 41, label: () => 'DSH Studio' },
            ProjectSettings,
          ),
        )
        for (const name of ['conversation.hero.options', 'conversation.session.header.utilities']) {
          ctx.slots.inject(name, () =>
            ctx.slots.register({ name, id: 'wk4lt-software-workflow', order: 1000 }, (props) =>
              h(Studio, {
                host: ctx,
                key: props.sessionId,
                sessionId: props.sessionId,
                compact: name.includes('header'),
              }),
            ),
          )
        }
      },
    }
  },
})
