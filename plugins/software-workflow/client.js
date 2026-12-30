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
            color: 'var(--dsw-alias-label-primary, inherit)',
            background: accent ? 'var(--dsw-alias-interactive-bg-hover, #8882)' : 'transparent',
            border: '1px solid #8886',
            borderRadius: 7,
            maxWidth: '100%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            padding: '6px 12px',
            font: 'inherit',
            fontWeight: accent ? 600 : 400,
            cursor: 'pointer',
            opacity: disabled && !accent ? 0.55 : 1,
          },
        },
        text,
      )
    const row = { display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }
    const grid = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, minWidth: 0 }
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
    function TrainingNode() {
      const [state, setState] = useState(null),
        [code, setCode] = useState(''),
        [id, choose] = useState(''),
        [ok, confirm] = useState(false),
        [error, warn] = useState(''),
        [busy, lock] = useState(false)
      useEffect(() => {
        let open = true
        const load = () =>
          request({ action: 'trainingStatus' })
            .then((v) => {
              if (open) setState(v)
            })
            .catch((e) => {
              if (open) warn(e.message)
            })
        load()
        const timer = setInterval(load, 2500)
        return () => {
          open = false
          clearInterval(timer)
        }
      }, [])
      const selected = state?.machine || id
      async function act(action) {
        lock(true)
        warn('')
        try {
          const v = await request({
            action,
            url: state.url,
            confirm: ok,
            machine: selected,
            code: code.trim(),
          })
          setState(v)
          setCode('')
          confirm(false)
        } catch (e) {
          warn(e.message)
        } finally {
          lock(false)
        }
      }
      const label = state?.message
        ? '连接异常'
        : state?.active
          ? '执行中'
          : state?.job
            ? '验收或优化中'
            : state?.running
              ? '等待任务'
              : state?.paired
                ? '已暂停'
                : '未配对'
      return h(
        'section',
        { style: { ...grid, borderTop: '1px solid #8884', paddingTop: 16 } },
        h(
          'div',
          { style: { ...row, justifyContent: 'space-between' } },
          h('strong', null, '训练节点'),
          h('span', { role: 'status' }, label),
        ),
        state?.url
          ? h('small', null, state.url + ' · ' + (state.paired || '在后台的训练中心生成一次性配对码'))
          : h('small', null, '请先启用并保存 Studio 连接。'),
        state?.url &&
          h(
            'select',
            {
              style: field,
              value: selected,
              disabled: busy || !!state.paired,
              onChange: (e) => {
                choose(e.target.value)
                confirm(false)
              },
            },
            h('option', { value: '' }, '选择 Remote 隔离机'),
            ...state.machines.map((m) => h('option', { key: m.id, value: m.id }, m.label)),
          ),
        state?.url &&
          !state.machines.length &&
          h('small', null, '请在 Remote 中用 SSH 私钥连接专用测试机并核对主机指纹。'),
        state?.url &&
          !state.paired &&
          h('input', {
            type: 'password',
            autoComplete: 'off',
            placeholder: '10 分钟内有效的配对码',
            value: code,
            style: field,
            onChange: (e) => setCode(e.target.value),
          }),
        state?.url &&
          !state.running &&
          h(
            'label',
            null,
            h('input', { type: 'checkbox', checked: ok, onChange: (e) => confirm(e.target.checked) }),
            ' 我确认这是可丢弃的隔离环境，允许该后台分派任务并由 DSH 在远端执行命令。命令与输出会传回后台。',
          ),
        state?.job && h('small', null, '任务 ' + state.job + ' · 详细过程见后台训练中心'),
        h(
          'div',
          { style: row },
          state?.running
            ? button('停止接单并中止当前训练', () => act('trainingStop'), busy)
            : state?.url &&
                button(
                  state.paired ? '启动节点' : '配对并启动',
                  () => act(state.paired ? 'trainingStart' : 'trainingPair'),
                  busy || !ok || !selected || (!state.paired && !code.trim()),
                  true,
                ),
          state?.paired && !state.running && button('清除本机配对', () => act('trainingForget'), busy),
        ),
        h('small', null, '重启 DSH 后需手动启动。更换电脑前，请同时在后台解除配对。'),
        (error || state?.message) && h('div', { role: 'alert' }, error || state.message),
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
        h(TrainingNode),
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
    const studioStyles = `
      .wk-studio {
        --studio-fg: var(--dsw-alias-label-primary, CanvasText);
        --studio-caption: var(--dsw-alias-label-caption, GrayText);
        --studio-hover: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12));
        --studio-paper: var(--dsw-alias-bg-base, Canvas);
        --studio-line: var(--dsw-alias-border-l1, rgba(128,128,128,.22));
        min-width: 54px; max-width: 100%; font-size: 13px; text-align: left;
      }
      .wk-studio .wk-trigger, .wk-studio .wk-choice {
        display: inline-flex; align-items: center; gap: 4px; box-sizing: border-box;
        border: none; background: transparent; color: var(--studio-fg);
        border-radius: var(--dsw-radius-sm, 6px); cursor: pointer;
        font: inherit; font-size: 13px; line-height: 20px; font-weight: 500;
        min-width: 0; min-height: 28px; padding: 0 8px;
      }
      .wk-studio .wk-trigger { max-width: min(100%, 240px); white-space: nowrap; vertical-align: middle }
      .wk-studio .wk-trigger span { min-width: 0; overflow: hidden; text-overflow: ellipsis }
      .wk-studio .wk-trigger svg { flex: none }
      .wk-studio .wk-trigger svg:last-child, .wk-studio .wk-choice small { color: var(--studio-caption) }
      .wk-studio .wk-trigger[aria-expanded=true], .wk-studio .wk-choice[aria-pressed=true],
      .wk-studio .wk-choice:focus-visible { background: var(--studio-hover) }
      @media (hover: hover) {
        .wk-studio .wk-trigger:hover, .wk-studio .wk-choice:enabled:hover { background: var(--studio-hover) }
      }
      .wk-studio dialog { accent-color: var(--studio-fg); box-sizing: border-box; white-space: normal }
      .wk-studio dialog input, .wk-studio dialog select { box-sizing: border-box }
      .wk-studio dialog select, .wk-studio dialog option { background: var(--studio-paper); color: var(--studio-fg) }
      .wk-studio .wk-browser { display: grid; grid-template-columns: 132px minmax(0, 1fr); gap: 10px; min-width: 0 }
      .wk-studio .wk-nav { border-right: 1px solid var(--studio-line); padding-right: 10px }
      .wk-studio .wk-choice {
        width: 100%; justify-content: space-between; text-align: left;
        padding: 6px 9px; margin-bottom: 2px; font-weight: 400; white-space: normal;
      }
      .wk-studio .wk-choice:disabled { cursor: default }
      .wk-studio .wk-choice:disabled[aria-pressed=false] { opacity: .55 }
      .wk-studio .wk-choice small { display: block; font-size: 12px; line-height: 16px; margin-top: 2px }
      .wk-studio .wk-items { min-width: 0; overflow-y: auto; max-height: min(34vh, 320px); padding: 3px }
      .wk-studio .wk-skill-row button:disabled { pointer-events: none }
      .wk-studio .wk-skill-tip {
        position: fixed; inset: auto; margin: 0; box-sizing: border-box; pointer-events: none;
        width: max-content; max-width: min(360px, 100vw - 24px); padding: 10px 13px;
        border: 1px solid var(--studio-line); border-radius: var(--dsw-radius-md, 9px);
        background: var(--studio-paper); color: var(--studio-fg); box-shadow: 0 4px 20px #0002;
        white-space: normal; overflow-wrap: anywhere; font: inherit; line-height: 1.6;
      }
      .wk-studio .wk-note { color: var(--studio-caption); font-size: 12px; padding: 3px 9px 6px }
      @media (max-width: 540px) {
        .wk-studio .wk-browser { grid-template-columns: minmax(0, 1fr) }
        .wk-studio .wk-nav { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); border: none; padding: 0 }
        .wk-studio .wk-nav .wk-choice { justify-content: center; padding: 5px 2px; flex-wrap: wrap }
      }
    `
    function glyph(kind) {
      const size = kind === 'chevron' ? 14 : 16
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('path', {
          d: {
            studio: 'M8 1.5 15 5 8 8.5 1 5Z M1 8l7 3.5L15 8 M1 11l7 3.5 7-3.5',
            chevron: 'M3.5 6 8 10.5 12.5 6',
            check: 'M2.5 8.5 6 12l7.5-8',
          }[kind],
        }),
      )
    }

    // One top-layer hint for the whole picker, outside the scrolling list.
    function useSkillHint(view, category, term) {
      const tip = useRef(null)
      const timer = useRef(null)
      const supported = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype
      function hide() {
        clearTimeout(timer.current)
        timer.current = null
        if (tip.current?.matches(':popover-open')) tip.current.hidePopover()
      }
      useEffect(() => {
        if (!supported) return
        function escape(e) {
          if (e.key === 'Escape' && tip.current?.matches(':popover-open')) {
            e.preventDefault()
            hide()
          }
        }
        window.addEventListener('scroll', hide, true)
        window.addEventListener('resize', hide)
        window.addEventListener('keydown', escape, true)
        return () => {
          hide()
          window.removeEventListener('scroll', hide, true)
          window.removeEventListener('resize', hide)
          window.removeEventListener('keydown', escape, true)
        }
      }, [view, category, term])
      function show(anchor, description) {
        hide()
        timer.current = setTimeout(() => {
          const el = tip.current
          if (!el?.isConnected || !anchor.isConnected) return
          el.textContent = description
          el.showPopover()
          const rect = anchor.getBoundingClientRect()
          const above = rect.top - 18
          const below = window.innerHeight - rect.bottom - 18
          el.style.maxHeight = Math.max(above, below, 40) + 'px'
          el.style.left = Math.max(12, Math.min(rect.left, window.innerWidth - el.offsetWidth - 12)) + 'px'
          const down = below >= el.offsetHeight || below >= above
          el.style.top = (down ? rect.bottom + 6 : rect.top - el.offsetHeight - 6) + 'px'
        }, 350)
      }
      return {
        element:
          supported && h('div', { className: 'wk-skill-tip', role: 'tooltip', popover: 'manual', ref: tip }),
        wrap(id, description, button) {
          if (!supported) return h('div', { key: id, className: 'wk-skill-row', title: description }, button)
          return h(
            'div',
            {
              key: id,
              className: 'wk-skill-row',
              onMouseEnter: (e) => show(e.currentTarget, description),
              onFocus: (e) => {
                if (e.target.matches(':focus-visible')) show(e.currentTarget, description)
              },
              onMouseLeave: hide,
              onBlur: hide,
              onPointerDown: hide,
            },
            button,
          )
        },
      }
    }

    function AssetPicker({ view, selected, choose, busy }) {
      const [query, search] = useState('')
      const [category, pick] = useState('')
      const types = ['Agent', 'Context', 'Skill', 'Workflow', 'MCP']
      const groups = new Map(types.map((t) => [t, view.assets.filter((a) => a.type === t)]))
      groups.set('已选', selected)
      const active = new Set(selected.map((a) => a.id))
      const required = new Set(view.required)
      const current = category || types.find((t) => groups.get(t).length) || '已选'
      const term = query.trim().toLowerCase()
      const hint = useSkillHint(view, current, term)
      const items = term
        ? view.assets.filter((a) =>
            [a.type, a.name, a.folder].some((s) => s && String(s).toLowerCase().includes(term)),
          )
        : groups.get(current)
      const mixed = term || current === '已选'
      const note = term
        ? '搜索结果 · ' + items.length
        : current === '已选'
          ? '当前会话已选'
          : current + (['Agent', 'Workflow'].includes(current) ? ' · 单选' : ' · 多选')
      return h(
        'div',
        { style: grid },
        hint.element,
        h('input', {
          type: 'search',
          style: field,
          value: query,
          placeholder: '搜索全部资产的名称、目录或类型',
          'aria-label': '搜索全部资产',
          onChange: (e) => search(e.target.value),
        }),
        h(
          'div',
          { className: 'wk-browser' },
          h(
            'nav',
            { className: 'wk-nav', 'aria-label': '资产分类' },
            ...Array.from(groups, ([type, group]) =>
              h(
                'button',
                {
                  key: type,
                  type: 'button',
                  className: 'wk-choice',
                  'aria-pressed': !term && current === type,
                  onClick: () => {
                    pick(type)
                    search('')
                  },
                },
                type,
                h('small', null, group.length),
              ),
            ),
          ),
          h(
            'div',
            { style: { minWidth: 0 } },
            h('div', { className: 'wk-note', 'aria-live': 'polite' }, note),
            h(
              'div',
              { className: 'wk-items', key: term || current },
              !items.length &&
                h(
                  'div',
                  { className: 'wk-note' },
                  term ? '未找到匹配的资产' : current === '已选' ? '暂未选择资产' : '此分类暂无资产',
                ),
              ...items.map((a) => {
                const locked = a.type === 'Agent' && (view.preset?.locked || !view.preset?.available)
                const status = required.has(a.id)
                  ? a.type === 'MCP'
                    ? '依赖'
                    : '专家必需'
                  : a.auto
                    ? view.excluded?.includes(a.id)
                      ? '默认已关'
                      : '项目默认'
                    : locked
                      ? view.preset?.locked
                        ? '本会话已锁定'
                        : '当前预设不可选'
                      : ''
                const detail = [mixed && a.type, a.folder, status].filter(Boolean).join(' · ')
                const description = a.type === 'Skill' ? a.description || '该技能暂未提供描述。' : undefined
                const item = h(
                  'button',
                  {
                    type: 'button',
                    key: a.id,
                    className: 'wk-choice',
                    'aria-pressed': active.has(a.id),
                    title: description ? undefined : [a.folder, a.id].filter(Boolean).join(' / '),
                    'aria-description': description,
                    disabled: busy || required.has(a.id) || locked,
                    onClick: () => choose(a),
                  },
                  h(
                    'span',
                    { style: { minWidth: 0, overflowWrap: 'anywhere' } },
                    a.name,
                    detail && h('small', null, detail),
                  ),
                  active.has(a.id) && h('span', { style: { display: 'flex', flex: 'none' } }, glyph('check')),
                )
                return description ? hint.wrap(a.id, description, item) : item
              }),
            ),
          ),
        ),
      )
    }

    function Studio({ sessionId, host }) {
      const [view, set] = useState(null),
        [open, toggle] = useState(false),
        [busy, lock] = useState(false),
        [error, fail] = useState('')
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
      const activeIds = new Set([...ids, ...(view?.linked || [])])
      const selected = assets.filter((a) => activeIds.has(a.id))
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
      const project = view?.project || '',
        projects = view?.projects || []
      const bind = (id) => act('project', { project: id, remember })
      const latest = projects.find((a) => a.id === project)?.published
      return h(
        'div',
        { className: 'wk-studio' },
        h('style', null, studioStyles),
        h(
          'button',
          {
            type: 'button',
            className: 'wk-trigger',
            'aria-haspopup': 'dialog',
            'aria-expanded': open,
            'aria-label': 'DSH Studio',
            onClick: () => {
              modal.current.showModal()
              toggle(true)
              act('list')
            },
          },
          glyph('studio'),
          h('span', null, 'DSH Studio'),
          glyph('chevron'),
        ),
        h(
          'dialog',
          {
            ref: modal,
            'aria-label': 'DSH Studio',
            onClose: () => toggle(false),
            style: {
              margin: 'auto',
              padding: 0,
              color: 'var(--studio-fg)',
              background: 'var(--studio-paper)',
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
                    background: 'var(--studio-paper)',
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
                        style: { ...field, background: 'var(--studio-paper)' },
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
                            background: 'var(--studio-hover)',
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
                            'details',
                            { style: { overflowWrap: 'anywhere' } },
                            h(
                              'summary',
                              { style: { cursor: 'pointer' } },
                              '已挂载技能 · ' + view.skillNames.length + ' 项',
                            ),
                            h(
                              'small',
                              null,
                              view.skillNames
                                .map((name) =>
                                  view.slashNames?.includes(name) ? '/' + name : name + '（不可手动调用）',
                                )
                                .join('、'),
                            ),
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
                          h(AssetPicker, {
                            key: project + ':' + view.revision,
                            view,
                            selected,
                            choose,
                            busy,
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
              }),
            ),
          )
        }
      },
    }
  },
})
