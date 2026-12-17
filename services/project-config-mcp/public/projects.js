const Projects=(()=>{
const BUILTIN_STAGES = ['design', 'develop', 'test', 'debug'];
const COMMAND_CATEGORIES = ['build', 'lint', 'test', 'run', 'logs', 'custom'];
const TOKEN_STORAGE_KEY = 'dshProjectConfigAdminToken';

const state = {
  projects: [],
  selectedId: null,
  isNew: false,
  dirty: false,
  draft: null,
  search: '',
  activeTab: 'basics',
  authRequired: false,
  mcpAuthRequired: false,
  adminToken: sessionStorage.getItem(TOKEN_STORAGE_KEY) || '',
  pendingImport: null,
};

const el = id => document.getElementById(id);

function emptyDraft() {
  return {
    id: '',
    name: '',
    summary: '',
    revision: '',
    matchers: { remotePaths: [], localPaths: [], repoNames: [] },
    profile: { stack: '', environment: '', layout: [], conventions: [], forbiddenPaths: [] },
    commands: [],
    stages: {},
    docs: [],
  };
}

function cloneProject(project) {
  return JSON.parse(JSON.stringify({
    ...emptyDraft(),
    ...project,
    matchers: {
      remotePaths: [...(project.matchers?.remotePaths ?? [])],
      localPaths: [...(project.matchers?.localPaths ?? [])],
      repoNames: [...(project.matchers?.repoNames ?? [])],
    },
    profile: {
      stack: project.profile?.stack ?? '',
      environment: project.profile?.environment ?? '',
      layout: [...(project.profile?.layout ?? [])],
      conventions: [...(project.profile?.conventions ?? [])],
      forbiddenPaths: [...(project.profile?.forbiddenPaths ?? [])],
    },
    commands: [...(project.commands ?? [])].map(c => ({ ...c, stages: [...(c.stages ?? [])] })),
    stages: { ...(project.stages ?? {}) },
    docs: [...(project.docs ?? [])],
  }));
}

function showToast(message, kind = 'info') {
  const container = el('toastContainer');
  const node = document.createElement('div');
  node.className = `toast toast-${kind}`;
  node.textContent = message;
  container.appendChild(node);
  setTimeout(() => node.remove(), 3400);
}

function setDirty(flag) {
  state.dirty = flag;
  const badge = el('dirtyBadge');
  badge.textContent = flag ? '有未保存更改' : '已同步';
  badge.className = `badge ${flag ? 'badge-dirty' : 'badge-clean'}`;
}

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (state.adminToken) {
    headers.Authorization = `Bearer ${state.adminToken}`;
  }
  const response = await fetch(url, { ...options, headers });
  if (response.status === 401) {
    state.authRequired = true;
    lockConsole();
    el('btnAuth').classList.remove('hidden');
    throw new Error('管理接口需要有效的 Admin Token');
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!response.ok) {
    throw new Error(data?.error || `请求失败 (${response.status})`);
  }
  return data;
}

function buildDshSnippet() {
  const mcpUrl = `${window.location.origin}/mcp`;
  const lines = [
    '- id: wk4lt-software-workflow',
    '  config:',
    '    mcp:',
    '      - serverName: project-config',
    '        transport: streamable-http',
    `        url: ${mcpUrl}`,
  ];
  if (state.mcpAuthRequired) {
    lines.push(
      '        headers:',
      '          Authorization: "Bearer ${PROJECT_CONFIG_MCP_TOKEN}"',
    );
  }
  lines.push(
    '        tools:',
    '          - mcp__project-config__resolve_project',
    '          - mcp__project-config__list_projects',
    '          - mcp__project-config__get_project_doc',
  );
  return lines.join('\n');
}

function confirmDiscardIfDirty() {
  if (!state.dirty) return true;
  return window.confirm('当前项目有未保存的更改，确定放弃这些更改并切换吗？');
}

function createTextInput(value, placeholder, onInput, { readOnly = false } = {}) {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = value ?? '';
  input.placeholder = placeholder || '';
  input.readOnly = readOnly;
  input.addEventListener('input', () => {
    onInput(input.value);
    setDirty(true);
  });
  return input;
}

function createRemoveButton(onClick, label = '移除') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-ghost btn-sm';
  btn.textContent = label;
  btn.addEventListener('click', () => {
    onClick();
    setDirty(true);
  });
  return btn;
}

function renderEmptyListMessage(container, text) {
  const empty = document.createElement('div');
  empty.className = 'dynamic-empty';
  empty.textContent = text;
  container.appendChild(empty);
}

function renderStringList(containerId, items, placeholder, emptyText) {
  const container = el(containerId);
  container.replaceChildren();
  if (!items.length) {
    renderEmptyListMessage(container, emptyText);
    return;
  }
  items.forEach((value, idx) => {
    const row = document.createElement('div');
    row.className = 'row-card';
    const line = document.createElement('div');
    line.className = 'row-inline';
    line.appendChild(createTextInput(value, placeholder, next => { items[idx] = next; }));
    line.appendChild(createRemoveButton(() => {
      items.splice(idx, 1);
      renderStringList(containerId, items, placeholder, emptyText);
    }));
    row.appendChild(line);
    container.appendChild(row);
  });
}

function renderRemoteMatchers() {
  const container = el('remoteMatchersList');
  container.replaceChildren();
  const list = state.draft.matchers.remotePaths;
  if (!list.length) {
    renderEmptyListMessage(container, '暂无远端路径规则（点击右上角添加）');
    return;
  }
  list.forEach((rule, idx) => {
    const row = document.createElement('div');
    row.className = 'row-card';
    const grid = document.createElement('div');
    grid.className = 'row-grid-remote';
    grid.appendChild(createTextInput(rule.host || '', 'SSH host（可选，如 dev-01）', val => {
      rule.host = val;
    }));
    grid.appendChild(createTextInput(rule.pathPrefix || '', '远端目录前缀，如 /srv/workspace/app', val => {
      rule.pathPrefix = val;
    }));
    grid.appendChild(createRemoveButton(() => {
      list.splice(idx, 1);
      renderRemoteMatchers();
    }));
    row.appendChild(grid);
    container.appendChild(row);
  });
}

function renderLayoutList() {
  const container = el('layoutList');
  container.replaceChildren();
  const list = state.draft.profile.layout;
  if (!list.length) {
    renderEmptyListMessage(container, '暂无核心目录记录');
    return;
  }
  list.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'row-card';
    const grid = document.createElement('div');
    grid.className = 'row-grid-layout';
    grid.appendChild(createTextInput(item.path, '相对目录，如 internal/domain', val => { item.path = val; }));
    grid.appendChild(createTextInput(item.description, '模块职责说明', val => { item.description = val; }));
    grid.appendChild(createRemoveButton(() => {
      list.splice(idx, 1);
      renderLayoutList();
    }));
    row.appendChild(grid);
    container.appendChild(row);
  });
}

function renderCommandsList() {
  const container = el('commandsList');
  container.replaceChildren();
  const list = state.draft.commands;
  if (!list.length) {
    renderEmptyListMessage(container, '暂无工程命令，点击右上角添加 build / lint / test / logs 等命令');
    return;
  }
  list.forEach((cmd, idx) => {
    const card = document.createElement('div');
    card.className = 'row-card';

    const top = document.createElement('div');
    top.className = 'row-grid-command';
    top.appendChild(createTextInput(cmd.key, '标识 key (如 test)', val => { cmd.key = val; }));

    const select = document.createElement('select');
    COMMAND_CATEGORIES.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      select.appendChild(opt);
    });
    select.value = COMMAND_CATEGORIES.includes(cmd.category) ? cmd.category : 'custom';
    select.addEventListener('change', () => {
      cmd.category = select.value;
      setDirty(true);
    });
    top.appendChild(select);
    top.appendChild(createTextInput(cmd.command, '执行命令，例如 go test -race ./...', val => { cmd.command = val; }));
    top.appendChild(createRemoveButton(() => {
      list.splice(idx, 1);
      renderCommandsList();
    }, '删除命令'));
    card.appendChild(top);

    const bottom = document.createElement('div');
    bottom.className = 'command-meta-row';
    bottom.appendChild(createTextInput(cmd.cwd || '', '子目录 cwd（可选）', val => { cmd.cwd = val; }));
    bottom.appendChild(createTextInput(cmd.description || '', '命令用途说明（可选）', val => { cmd.description = val; }));

    const stagesWrap = document.createElement('div');
    stagesWrap.className = 'stage-checks';
    const title = document.createElement('span');
    title.textContent = '阶段:';
    stagesWrap.appendChild(title);
    BUILTIN_STAGES.forEach(stage => {
      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Array.isArray(cmd.stages) && cmd.stages.includes(stage);
      cb.addEventListener('change', () => {
        const current = new Set(cmd.stages ?? []);
        if (cb.checked) current.add(stage);
        else current.delete(stage);
        cmd.stages = [...current];
        setDirty(true);
      });
      label.appendChild(cb);
      label.append(stage);
      stagesWrap.appendChild(label);
    });
    bottom.appendChild(stagesWrap);
    card.appendChild(bottom);

    container.appendChild(card);
  });
}

function renderCustomStages() {
  const container = el('customStagesList');
  container.replaceChildren();
  const customKeys = Object.keys(state.draft.stages).filter(key => !BUILTIN_STAGES.includes(key));
  if (!customKeys.length) return;
  customKeys.forEach(key => {
    const card = document.createElement('div');
    card.className = 'row-card';
    const header = document.createElement('div');
    header.className = 'row-inline';
    const badge = document.createElement('strong');
    badge.textContent = `自定义阶段: ${key}`;
    header.appendChild(badge);
    header.appendChild(createRemoveButton(() => {
      delete state.draft.stages[key];
      renderCustomStages();
    }));
    card.appendChild(header);

    const textarea = document.createElement('textarea');
    textarea.rows = 3;
    textarea.value = state.draft.stages[key] || '';
    textarea.placeholder = `输入 ${key} 阶段指引`;
    textarea.addEventListener('input', () => {
      state.draft.stages[key] = textarea.value;
      setDirty(true);
    });
    card.appendChild(textarea);
    container.appendChild(card);
  });
}

function renderDocsList() {
  const container = el('docsList');
  container.replaceChildren();
  const docs = state.draft.docs;
  if (!docs.length) {
    renderEmptyListMessage(container, '暂无扩展参考文档');
    return;
  }
  docs.forEach((doc, idx) => {
    const card = document.createElement('div');
    card.className = 'row-card';

    const top = document.createElement('div');
    top.className = 'row-grid-layout';
    top.appendChild(createTextInput(doc.slug, 'slug (如 arch-notes)', val => { doc.slug = val; }));
    top.appendChild(createTextInput(doc.title, '文档标题', val => { doc.title = val; }));
    top.appendChild(createRemoveButton(() => {
      docs.splice(idx, 1);
      renderDocsList();
    }, '删除文档'));
    card.appendChild(top);

    card.appendChild(createTextInput(doc.summary || '', '摘要（将在 resolve_project 中展示给模型判断是否需要全文读取）', val => {
      doc.summary = val;
    }));

    const contentArea = document.createElement('textarea');
    contentArea.rows = 5;
    contentArea.value = doc.content || '';
    contentArea.placeholder = 'Markdown 正文内容';
    contentArea.addEventListener('input', () => {
      doc.content = contentArea.value;
      setDirty(true);
    });
    card.appendChild(contentArea);
    container.appendChild(card);
  });
}

function renderProjectList() {
  const container = el('projectList');
  container.replaceChildren();
  const q = state.search.trim().toLowerCase();
  const filtered = state.projects.filter(project => {
    if (!q) return true;
    const text = [
      project.id,
      project.name,
      project.summary,
      project.profile?.stack,
      ...(project.matchers?.localPaths ?? []),
      ...(project.matchers?.remotePaths ?? []).map(r => `${r.host || ''}:${r.pathPrefix}`),
      ...(project.matchers?.repoNames ?? []),
    ].join('\n').toLowerCase();
    return text.includes(q);
  });

  if (!filtered.length) {
    renderEmptyListMessage(container, state.projects.length ? '没有匹配搜索条件的项目' : '暂无已保存项目');
    return;
  }

  filtered.forEach(project => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `project-item ${!state.isNew && state.selectedId === project.id ? 'active' : ''}`;
    btn.addEventListener('click', () => {
      if (!state.isNew && state.selectedId === project.id) return;
      if (!confirmDiscardIfDirty()) return;
      selectProject(project.id);
    });

    const top = document.createElement('div');
    top.className = 'project-item-top';
    const nameEl = document.createElement('span');
    nameEl.className = 'project-item-name';
    nameEl.textContent = project.name;
    const idEl = document.createElement('span');
    idEl.className = 'project-item-id';
    idEl.textContent = project.id;
    top.append(nameEl, idEl);

    const meta = document.createElement('div');
    meta.className = 'project-item-meta';
    const matchCount = (project.matchers?.remotePaths?.length || 0)
      + (project.matchers?.localPaths?.length || 0)
      + (project.matchers?.repoNames?.length || 0);
    const cmdCount = project.commands?.length || 0;
    meta.textContent = `${project.profile?.stack || '未填技术栈'} · ${matchCount} 匹配 · ${cmdCount} 命令`;

    btn.append(top, meta);
    container.appendChild(btn);
  });
}

function renderEditor() {
  if (!state.draft) {
    el('emptyState').classList.remove('hidden');
    el('editorForm').classList.add('hidden');
    return;
  }
  el('emptyState').classList.add('hidden');
  el('editorForm').classList.remove('hidden');

  const draft = state.draft;
  el('editorHeading').textContent = state.isNew ? '新建项目' : (draft.name || draft.id);
  el('btnCloneProject').classList.toggle('hidden', state.isNew);
  el('btnDeleteProject').classList.toggle('hidden', state.isNew);

  const idInput = el('fieldId');
  idInput.value = draft.id;
  idInput.readOnly = !state.isNew;

  el('fieldName').value = draft.name;
  el('fieldSummary').value = draft.summary;
  el('fieldStack').value = draft.profile.stack;
  el('fieldEnvironment').value = draft.profile.environment;

  document.querySelectorAll('.stage-textarea').forEach(textarea => {
    const stage = textarea.dataset.stage;
    textarea.value = draft.stages[stage] || '';
  });

  renderRemoteMatchers();
  renderStringList('localMatchersList', draft.matchers.localPaths, '本地路径前缀，如 D:/Projects/app', '暂无本地路径规则');
  renderStringList('repoNamesList', draft.matchers.repoNames, '仓库名，如 org/app', '暂无仓库名规则');
  renderLayoutList();
  renderStringList('conventionsList', draft.profile.conventions, '输入团队规范或架构约定', '暂无编码规范记录');
  renderStringList('forbiddenList', draft.profile.forbiddenPaths, '例如 vendor/** 或 api/proto/gen/**', '暂无禁改路径');
  renderCommandsList();
  renderCustomStages();
  renderDocsList();
}

function selectProject(id) {
  const found = state.projects.find(item => item.id === id);
  if (!found) return;
  state.selectedId = id;
  state.isNew = false;
  state.draft = cloneProject(found);
  setDirty(false);
  renderProjectList();
  renderEditor();
}

function startNewProject(seed = null) {
  if (!confirmDiscardIfDirty()) return;
  state.selectedId = null;
  state.isNew = true;
  state.draft = seed ? cloneProject(seed) : emptyDraft();
  setDirty(Boolean(seed));
  renderProjectList();
  renderEditor();
  el('fieldId').focus();
}

async function refreshAll({ keepSelection = true } = {}) {
  const health = await apiFetch('/api/health');
  state.authRequired = Boolean(health.authRequired);
  state.mcpAuthRequired = Boolean(health.mcpAuthRequired);
  el('btnAuth').classList.toggle('hidden', !state.authRequired);
  if (state.authRequired && !state.adminToken) return lockConsole();

  try {
    const data = await apiFetch('/api/projects');
    el('authBanner').classList.add('hidden');
    el('contents').hidden=false;
    state.projects = data.projects || [];
    if (keepSelection && state.selectedId && state.projects.some(p => p.id === state.selectedId)) {
      selectProject(state.selectedId);
    } else if (!state.isNew && state.projects.length > 0) {
      selectProject(state.projects[0].id);
    } else if (!state.isNew) {
      state.selectedId = null;
      state.draft = null;
      setDirty(false);
      renderProjectList();
      renderEditor();
    } else {
      renderProjectList();
    }
  } catch (error) {
    renderProjectList();
    showToast(error.message, 'error');
  }
}

function buildPayloadFromDraft(draft) {
  const cleanStrings = arr => arr.map(s => s.trim()).filter(Boolean);
  const remotePaths = draft.matchers.remotePaths
    .map(item => ({ host: (item.host || '').trim(), pathPrefix: (item.pathPrefix || '').trim() }))
    .filter(item => item.pathPrefix)
    .map(item => item.host ? item : { pathPrefix: item.pathPrefix });

  const stages = {};
  for (const [key, val] of Object.entries(draft.stages)) {
    const k = key.trim().toLowerCase();
    const v = (val || '').trim();
    if (k && v) stages[k] = v;
  }

  return {
    id: draft.id.trim(),
    name: draft.name.trim(),
    summary: draft.summary.trim(),
    revision: draft.revision || undefined,
    matchers: {
      remotePaths,
      localPaths: cleanStrings(draft.matchers.localPaths),
      repoNames: cleanStrings(draft.matchers.repoNames),
    },
    profile: {
      stack: draft.profile.stack.trim(),
      environment: draft.profile.environment.trim(),
      layout: draft.profile.layout
        .map(item => ({ path: (item.path || '').trim(), description: (item.description || '').trim() }))
        .filter(item => item.path),
      conventions: cleanStrings(draft.profile.conventions),
      forbiddenPaths: cleanStrings(draft.profile.forbiddenPaths),
    },
    commands: draft.commands
      .map(cmd => {
        const entry = {
          key: (cmd.key || '').trim(),
          category: cmd.category || 'custom',
          command: (cmd.command || '').trim(),
          description: (cmd.description || '').trim(),
        };
        if ((cmd.cwd || '').trim()) entry.cwd = cmd.cwd.trim();
        if (Array.isArray(cmd.stages) && cmd.stages.length > 0) entry.stages = cmd.stages;
        return entry;
      })
      .filter(cmd => cmd.key || cmd.command),
    stages,
    docs: draft.docs
      .map(doc => ({
        slug: (doc.slug || '').trim(),
        title: (doc.title || '').trim(),
        summary: (doc.summary || '').trim(),
        content: doc.content || '',
      }))
      .filter(doc => doc.slug || doc.title || doc.content),
  };
}

function openModal(id) {
  el(id).classList.remove('hidden');
}

function closeModal(id) {
  el(id).classList.add('hidden');
}

function wireEvents() {
  el('mcpEndpointText').textContent = `${window.location.origin}/mcp`;

  el('searchInput').addEventListener('input', event => {
    state.search = event.target.value;
    renderProjectList();
  });

  el('btnNewProject').addEventListener('click', () => startNewProject());
  el('btnEmptyNew').addEventListener('click', () => startNewProject());

  const openSnippetModal = () => {
    el('snippetPreview').textContent = buildDshSnippet();
    openModal('snippetModal');
  };
  el('btnCopySnippet').addEventListener('click', openSnippetModal);
  el('btnEmptySnippet').addEventListener('click', openSnippetModal);
  el('btnCopySnippetConfirm').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(buildDshSnippet());
      showToast('已复制 DSH 配置片段', 'success');
    } catch {
      showToast('剪贴板写入受限，请手动复制上方代码', 'error');
    }
  });

  el('btnOpenMatcher').addEventListener('click', () => {
    openModal('matcherModal');
    el('matchWorkspace').focus();
  });

  el('matcherForm').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      const payload = {
        workspace: el('matchWorkspace').value,
        sshHost: el('matchSshHost').value,
        remotePath: el('matchRemotePath').value,
        repoName: el('matchRepoName').value,
        stage: el('matchStage').value,
      };
      const result = await apiFetch('/api/match', { method: 'POST', body: JSON.stringify(payload) });
      el('matcherResultBox').classList.remove('hidden');
      const badge = el('matcherStatusBadge');
      if (result.status === 'matched') {
        badge.textContent = 'matched';
        badge.className = 'badge badge-matched';
        el('matcherReasonText').textContent = `命中项目 "${result.project.id}"（方式: ${result.matchedBy.kind}）`;
      } else if (result.status === 'ambiguous') {
        badge.textContent = 'ambiguous';
        badge.className = 'badge badge-ambiguous';
        el('matcherReasonText').textContent = `存在 ${result.candidates.length} 个同等得分候选项目`;
      } else {
        badge.textContent = 'not_found';
        badge.className = 'badge badge-not-found';
        el('matcherReasonText').textContent = result.message || '未匹配到任何项目';
      }
      el('matcherJsonPreview').textContent = JSON.stringify(result, null, 2);
    } catch (error) {
      showToast(error.message, 'error');
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach(node => {
    node.addEventListener('click', () => closeModal(node.dataset.closeModal));
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      document.querySelectorAll('.modal:not(.hidden)').forEach(modal => modal.classList.add('hidden'));
    }
  });

  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      state.activeTab = target;
      document.querySelectorAll('.tab').forEach(item => item.classList.toggle('active', item.dataset.tab === target));
      document.querySelectorAll('.tab-panel').forEach(panel => panel.classList.toggle('active', panel.dataset.panel === target));
    });
  });

  // Field bindings
  el('fieldId').addEventListener('input', e => { state.draft.id = e.target.value; setDirty(true); });
  el('fieldName').addEventListener('input', e => { state.draft.name = e.target.value; setDirty(true); });
  el('fieldSummary').addEventListener('input', e => { state.draft.summary = e.target.value; setDirty(true); });
  el('fieldStack').addEventListener('input', e => { state.draft.profile.stack = e.target.value; setDirty(true); });
  el('fieldEnvironment').addEventListener('input', e => { state.draft.profile.environment = e.target.value; setDirty(true); });
  document.querySelectorAll('.stage-textarea').forEach(textarea => {
    textarea.addEventListener('input', () => {
      state.draft.stages[textarea.dataset.stage] = textarea.value;
      setDirty(true);
    });
  });

  // Dynamic list add buttons
  el('btnAddRemoteMatcher').addEventListener('click', () => {
    state.draft.matchers.remotePaths.push({ host: '', pathPrefix: '' });
    setDirty(true);
    renderRemoteMatchers();
  });
  el('btnAddLocalMatcher').addEventListener('click', () => {
    state.draft.matchers.localPaths.push('');
    setDirty(true);
    renderStringList('localMatchersList', state.draft.matchers.localPaths, '本地路径前缀，如 D:/Projects/app', '暂无本地路径规则');
  });
  el('btnAddRepoName').addEventListener('click', () => {
    state.draft.matchers.repoNames.push('');
    setDirty(true);
    renderStringList('repoNamesList', state.draft.matchers.repoNames, '仓库名，如 org/app', '暂无仓库名规则');
  });
  el('btnAddLayout').addEventListener('click', () => {
    state.draft.profile.layout.push({ path: '', description: '' });
    setDirty(true);
    renderLayoutList();
  });
  el('btnAddConvention').addEventListener('click', () => {
    state.draft.profile.conventions.push('');
    setDirty(true);
    renderStringList('conventionsList', state.draft.profile.conventions, '输入团队规范或架构约定', '暂无编码规范记录');
  });
  el('btnAddForbidden').addEventListener('click', () => {
    state.draft.profile.forbiddenPaths.push('');
    setDirty(true);
    renderStringList('forbiddenList', state.draft.profile.forbiddenPaths, '例如 vendor/** 或 api/proto/gen/**', '暂无禁改路径');
  });
  el('btnAddCommand').addEventListener('click', () => {
    state.draft.commands.push({ key: '', category: 'test', command: '', cwd: '', description: '', stages: [] });
    setDirty(true);
    renderCommandsList();
  });
  el('btnAddCustomStage').addEventListener('click', () => {
    const raw = window.prompt('输入自定义阶段名称（例如 review、security）：');
    const key = (raw || '').trim().toLowerCase();
    if (!key) return;
    if (!Object.hasOwn(state.draft.stages, key)) state.draft.stages[key] = '';
    setDirty(true);
    renderCustomStages();
  });
  el('btnAddDoc').addEventListener('click', () => {
    state.draft.docs.push({ slug: '', title: '', summary: '', content: '' });
    setDirty(true);
    renderDocsList();
  });

  // Save / Clone / Delete
  el('editorForm').addEventListener('submit', async event => {
    event.preventDefault();
    const payload = buildPayloadFromDraft(state.draft);
    try {
      let saved;
      if (state.isNew) {
        saved = await apiFetch('/api/projects', { method: 'POST', body: JSON.stringify(payload) });
      } else {
        saved = await apiFetch(`/api/projects/${encodeURIComponent(state.selectedId)}`, {
          method: 'PUT',
          headers: payload.revision ? { 'If-Match': payload.revision } : {},
          body: JSON.stringify(payload),
        });
      }
      state.selectedId = saved.id;
      state.isNew = false;
      setDirty(false);
      await refreshAll({ keepSelection: true });
      showToast(`已保存项目 "${saved.name}"`, 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  });

  el('btnCloneProject').addEventListener('click', () => {
    if (!state.draft) return;
    const copy = cloneProject(state.draft);
    copy.id = `${copy.id}-copy`;
    copy.name = `${copy.name} (副本)`;
    copy.revision = '';
    startNewProject(copy);
  });

  el('btnDeleteProject').addEventListener('click', async () => {
    if (state.isNew || !state.selectedId) return;
    if (!window.confirm(`确定删除项目 "${state.selectedId}" 吗？此操作不可撤销。`)) return;
    try {
      const removedId = state.selectedId;
      await apiFetch(`/api/projects/${encodeURIComponent(removedId)}`, { method: 'DELETE' });
      state.selectedId = null;
      state.draft = null;
      setDirty(false);
      await refreshAll({ keepSelection: false });
      showToast(`已删除项目 "${removedId}"`, 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  });

  // Export & Import
  el('btnExport').addEventListener('click', async () => {
    try {
      const data = await apiFetch('/api/export');
      const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'projects-export.json';
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      showToast(error.message, 'error');
    }
  });

  el('btnImport').addEventListener('click', () => {
    if (!confirmDiscardIfDirty()) return;
    el('importFileInput').value = '';
    el('importFileInput').click();
  });

  el('importFileInput').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const list = Array.isArray(parsed) ? parsed : parsed?.projects;
      if (!Array.isArray(list)) throw new Error('无效的导出文件：缺少 projects 数组');
      state.pendingImport = list;
      el('importSummaryText').textContent = `文件 "${file.name}" 包含 ${list.length} 个项目配置，请选择导入策略：`;
      openModal('importModal');
    } catch (error) {
      showToast(error.message, 'error');
    }
  });

  el('btnConfirmImport').addEventListener('click', async () => {
    if (!state.pendingImport) return;
    const mode = document.querySelector('input[name="importMode"]:checked')?.value || 'merge';
    try {
      const res = await apiFetch('/api/import', {
        method: 'POST',
        body: JSON.stringify({ mode, projects: state.pendingImport }),
      });
      state.pendingImport = null;
      closeModal('importModal');
      setDirty(false);
      await refreshAll({ keepSelection: true });
      showToast(`已导入 ${res.imported} 个项目（当前共 ${res.total} 个）`, 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  });

  el('btnInlineTokenSave').addEventListener('click', async () => {
    state.adminToken=el('inlineTokenInput').value.trim();
    el('inlineTokenInput').value='';
    sessionStorage.setItem(TOKEN_STORAGE_KEY,state.adminToken);
    await bootstrap();
  });
  el('inlineTokenInput').addEventListener('keydown',e=>{if(e.key==='Enter')el('btnInlineTokenSave').click()});
  el('btnAuth').addEventListener('click', () => {
    if(!confirm('清除本标签页的管理密钥并重新解锁？未保存的编辑会丢失。'))return;
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    location.reload();
  });
}
function lockConsole(){
  el('contents').hidden=true;
  el('authBanner').classList.remove('hidden');
  el('btnAuth').classList.remove('hidden');
  document.querySelectorAll('.modal').forEach(node=>node.classList.add('hidden'));
  el('modal').close();
  document.body.classList.add('locked');
  el('inlineTokenInput').focus();
}
async function bootstrap(){
  await refreshAll();
  if(!el('contents').hidden){
    document.body.classList.remove('locked');
    window.dispatchEvent(new Event('studio-ready'));
  }
}
wireEvents();
return {bootstrap,apiFetch,showToast,state};
})();
