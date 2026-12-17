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
      const [index, pick] = useState(0)
      const records = [debug.actual, ...(debug.history || [])]
      const d = actual ? records[index] || debug.actual : debug.preview
      const c = debug.cache
      return h(
        'section',
        { style: { ...grid, borderTop: '1px solid #8885', paddingTop: 12 } },
        h(
          'div',
          { style: row },
          button('注入预览', () => choose(false), false, !actual),
          button(
            '最近实际注入',
            () => {
              pick(0)
              choose(true)
            },
            false,
            actual,
          ),
          button('刷新记录', () => act('view'), busy),
        ),
        h(
          'small',
          null,
          '仅展示 Studio 交给 DSH 的内容。宿主提示词、历史对话和其他插件内容不在此列。关闭开发者模式会清除本次记录。',
        ),
        actual &&
          records.length > 1 &&
          h(
            'div',
            { style: row },
            ...records.map((r, i) =>
              h(
                'span',
                { key: i },
                button((i ? '' : '最近 · ') + (r?.step || '对话'), () => pick(i), false, i === index),
              ),
            ),
          ),
        !d
          ? actual
            ? '开启后发送一条消息或运行流程，再来查看。'
            : debug.steps
              ? h(
                  'div',
                  null,
                  '执行时逐步加载，主对话不注入工作流。',
                  ...debug.steps.map((s, i) =>
                    h(
                      'details',
                      { key: i },
                      h('summary', null, i + 1 + ' · ' + s.title + ' / ' + s.agent),
                      raw(
                        s.instruction +
                          '\n输入 ' +
                          s.inputs.join('、') +
                          '\n交付 ' +
                          (s.output || '最终回复'),
                      ),
                    ),
                  ),
                )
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
                  (d.step ? ' / ' + d.step : '') +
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
                  h('summary', null, b.type + ' / ' + b.name + ' · ' + b.source),
                  raw(b.text),
                ),
              ),
              ...[
                ['系统指令 · section', d.section],
                ['参考资料 · context', d.knowledge],
                ['子会话输入 · user', d.input],
              ]
                .filter((x) => x[1])
                .map(([name, t]) =>
                  h('div', { key: name }, h('b', null, name + ' · ' + t.length + ' 字符'), raw(t)),
                ),
              ...(d.reads || []).map((r, i) =>
                h(
                  'details',
                  { key: 'read' + i },
                  h('summary', null, 'Skill 工具返回正文 · ' + r.path + ' / 偏移 ' + r.offset),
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
    function Studio({ sessionId, compact }) {
      const [view, set] = useState(null),
        [open, toggle] = useState(false),
        [busy, lock] = useState(false),
        [error, fail] = useState('')
      const [task, type] = useState(''),
        [review, edit] = useState(null),
        [q, search] = useState('')
      const run = view?.run,
        running = run?.status === 'running',
        waiting = run?.status === 'waiting',
        failed = run?.status === 'failed'
      const pending = running || failed || waiting
      const modal = useRef(null),
        requestId = useRef(0)
      const [remember, rememberSet] = useState(false)
      async function act(action, extra = {}) {
        if (!sessionId) return
        const seq = ++requestId.current
        lock(true)
        fail('')
        try {
          const v = await request({
            action,
            sessionId,
            version: view?.version,
            runId: run?.id,
            index: run?.index,
            ...extra,
          })
          if (seq !== requestId.current) return
          set(v)
          if (action === 'list' || action === 'project' || action === 'remember') rememberSet(v.remember)
          if (v.warning) fail(v.warning)
          if (action !== 'view') edit(null)
          if (action === 'project') {
            type('')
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
      useEffect(() => {
        if (running && !busy && open) {
          const timer = setTimeout(() => act('view'), 1200)
          return () => clearTimeout(timer)
        }
      }, [running, busy, open])
      if (!sessionId) return null
      const assets = view?.assets || [],
        ids = view?.ids || [],
        selected = assets.filter((a) => ids.includes(a.id))
      function choose(a) {
        const next = ids.includes(a.id)
          ? ids.filter((i) => i !== a.id)
          : a.type === 'Workflow'
            ? [a.id]
            : [
                ...selected
                  .filter((x) => x.type !== 'Workflow' && (a.type !== 'Agent' || x.type !== 'Agent'))
                  .map((x) => x.id),
                a.id,
              ]
        act('select', { ids: next })
      }
      const area = (value, change, placeholder) =>
        h('textarea', {
          value,
          onChange: (e) => change(e.target.value),
          placeholder,
          style: {
            width: '100%',
            minHeight: 96,
            padding: 10,
            background: 'transparent',
            color: 'inherit',
            border: '1px solid #8887',
            borderRadius: 8,
          },
        })
      const title = view?.name
        ? view.name +
          ' · v' +
          view.revision +
          (selected.length && !compact ? ' / ' + selected.map((a) => a.name).join('、') : '')
        : 'DSH Studio'
      const output = run?.results?.[run.index]?.text || ''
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
                button('完成', () => modal.current.close()),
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
                        disabled: busy || pending,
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
                    view?.offline && h('small', null, '服务离线，使用本地缓存。未下载的材料需要恢复连接。'),
                    view?.canRemember &&
                      h(
                        'label',
                        null,
                        h('input', {
                          type: 'checkbox',
                          checked: remember,
                          disabled: pending || busy,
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
                              button('切到 v' + latest + ' 并清空选择', () => bind(project), busy || pending),
                            button(
                              '清空选择',
                              () => act('select', { ids: [] }),
                              busy || pending || !ids.length,
                            ),
                          ),
                          h('input', {
                            type: 'search',
                            style: field,
                            value: q,
                            placeholder: '搜索名称或目录',
                            onChange: (e) => search(e.target.value),
                          }),
                          ...['Workflow', 'Agent', 'Context', 'Skill'].map((t) => {
                            const items = assets.filter(
                              (a) =>
                                a.type === t && (a.name + a.folder).toLowerCase().includes(q.toLowerCase()),
                            )
                            return items.length
                              ? h(
                                  'div',
                                  { key: t, style: row },
                                  h('b', { style: { minWidth: 70 } }, t),
                                  ...items.map((a) =>
                                    h(
                                      'span',
                                      { key: a.id, title: a.folder + ' / ' + a.id },
                                      button(
                                        (items.some((b) => a.name === b.name && a.id !== b.id)
                                          ? a.folder + ' / '
                                          : '') +
                                          a.name +
                                          (a.auto
                                            ? ' · 默认'
                                            : view.linked.includes(a.id) && !ids.includes(a.id)
                                              ? ' · 关联'
                                              : ''),
                                        () => choose(a),
                                        busy ||
                                          pending ||
                                          a.auto ||
                                          (view.linked.includes(a.id) && !ids.includes(a.id)),
                                        ids.includes(a.id) || view.linked.includes(a.id),
                                      ),
                                    ),
                                  ),
                                )
                              : null
                          }),
                          view?.count
                            ? h(
                                'div',
                                { style: { display: 'grid', gap: 8 } },
                                h('b', null, '独立流程 · ' + view.count + ' 步'),
                                !pending && area(task, type, '在这里输入流程任务'),
                                !pending &&
                                  button(
                                    '运行流程',
                                    () => act('start', { task }),
                                    busy || !task.trim(),
                                    true,
                                  ),
                                run &&
                                  h(
                                    'div',
                                    null,
                                    run.task,
                                    ' · ',
                                    {
                                      running: '执行中',
                                      waiting: '待确认',
                                      failed: '失败',
                                      completed: '已完成',
                                      cancelled: '已取消',
                                    }[run.status],
                                    pending ? ' · ' + view.step : '',
                                    run.error ? ' · ' + run.error : '',
                                  ),
                                ...(run?.results || []).map((r, i) =>
                                  h(
                                    'details',
                                    { key: i },
                                    h('summary', null, r.title + ' · ' + (r.output || '执行结果')),
                                    h('pre', { style: { whiteSpace: 'pre-wrap' } }, r.text),
                                  ),
                                ),
                                waiting && area(review ?? output, edit, '确认交付的内容'),
                                waiting &&
                                  button(
                                    '确认交付',
                                    () => act('approve', { text: review ?? output }),
                                    busy,
                                    true,
                                  ),
                                failed && button('检查修改后重试本步', () => act('retry'), busy),
                                pending && button('取消流程', () => act('cancel'), busy),
                              )
                            : h(
                                'small',
                                null,
                                '选中即生效，使用原生输入框发送任务。Skill 正文按工具调用读取。',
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
      inject: ['slots'],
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
