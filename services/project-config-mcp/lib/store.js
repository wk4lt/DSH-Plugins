import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const PROJECT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const DOC_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const COMMAND_CATEGORIES = new Set(['build', 'lint', 'test', 'run', 'logs', 'custom']);

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
    this.code = 'VALIDATION_ERROR';
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
    this.status = 404;
    this.code = 'NOT_FOUND';
  }
}

export class ConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConflictError';
    this.status = 409;
    this.code = 'CONFLICT';
  }
}

function assertObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(`${label} must be an object`);
  }
  return value;
}

function assertString(value, label, { required = false, maxLength = 4096, trim = true } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new ValidationError(`${label} is required`);
    return '';
  }
  if (typeof value !== 'string') throw new ValidationError(`${label} must be a string`);
  const normalized = trim ? value.trim() : value;
  if (required && !normalized) throw new ValidationError(`${label} must not be empty`);
  if (normalized.length > maxLength) throw new ValidationError(`${label} exceeds maximum length (${maxLength})`);
  return normalized;
}

function normalizeStringList(value, label, { maxLength = 512 } = {}) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError(`${label} must be an array`);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < value.length; i++) {
    const item = assertString(value[i], `${label}[${i}]`, { maxLength });
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function normalizeMatchers(raw) {
  if (raw === undefined || raw === null) {
    return { remotePaths: [], localPaths: [], repoNames: [] };
  }
  const obj = assertObject(raw, 'matchers');
  const remoteRaw = obj.remotePaths ?? [];
  if (!Array.isArray(remoteRaw)) throw new ValidationError('matchers.remotePaths must be an array');
  const remoteSeen = new Set();
  const remotePaths = [];
  for (let i = 0; i < remoteRaw.length; i++) {
    const item = assertObject(remoteRaw[i], `matchers.remotePaths[${i}]`);
    const host = assertString(item.host, `matchers.remotePaths[${i}].host`, { maxLength: 255 });
    const pathPrefix = assertString(item.pathPrefix, `matchers.remotePaths[${i}].pathPrefix`, { required: true, maxLength: 1024 });
    const dedupeKey = `${host.toLowerCase()}\0${pathPrefix}`;
    if (remoteSeen.has(dedupeKey)) continue;
    remoteSeen.add(dedupeKey);
    remotePaths.push(host ? { host, pathPrefix } : { pathPrefix });
  }
  return {
    remotePaths,
    localPaths: normalizeStringList(obj.localPaths, 'matchers.localPaths', { maxLength: 1024 }),
    repoNames: normalizeStringList(obj.repoNames, 'matchers.repoNames', { maxLength: 255 }),
  };
}

function normalizeProfile(raw) {
  if (raw === undefined || raw === null) {
    return { stack: '', environment: '', layout: [], conventions: [], forbiddenPaths: [] };
  }
  const obj = assertObject(raw, 'profile');
  const layoutRaw = obj.layout ?? [];
  if (!Array.isArray(layoutRaw)) throw new ValidationError('profile.layout must be an array');
  const layout = [];
  for (let i = 0; i < layoutRaw.length; i++) {
    const item = assertObject(layoutRaw[i], `profile.layout[${i}]`);
    const entryPath = assertString(item.path, `profile.layout[${i}].path`, { required: true, maxLength: 512 });
    const description = assertString(item.description, `profile.layout[${i}].description`, { maxLength: 1024 });
    layout.push({ path: entryPath, description });
  }
  return {
    stack: assertString(obj.stack, 'profile.stack', { maxLength: 1024 }),
    environment: assertString(obj.environment, 'profile.environment', { maxLength: 4096 }),
    layout,
    conventions: normalizeStringList(obj.conventions, 'profile.conventions', { maxLength: 2048 }),
    forbiddenPaths: normalizeStringList(obj.forbiddenPaths, 'profile.forbiddenPaths', { maxLength: 512 }),
  };
}

function normalizeCommands(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ValidationError('commands must be an array');
  const keys = new Set();
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const item = assertObject(raw[i], `commands[${i}]`);
    const key = assertString(item.key, `commands[${i}].key`, { required: true, maxLength: 64 });
    if (keys.has(key)) throw new ValidationError(`Duplicate command key "${key}"`);
    keys.add(key);
    const category = item.category === undefined ? 'custom' : assertString(item.category, `commands[${i}].category`, { required: true, maxLength: 32 });
    if (!COMMAND_CATEGORIES.has(category)) {
      throw new ValidationError(`commands[${i}].category must be one of: ${[...COMMAND_CATEGORIES].join(', ')}`);
    }
    const command = assertString(item.command, `commands[${i}].command`, { required: true, maxLength: 4096 });
    const cwd = assertString(item.cwd, `commands[${i}].cwd`, { maxLength: 1024 });
    const description = assertString(item.description, `commands[${i}].description`, { maxLength: 1024 });
    let stages;
    if (item.stages !== undefined && item.stages !== null) {
      if (!Array.isArray(item.stages)) throw new ValidationError(`commands[${i}].stages must be an array`);
      const stageList = [];
      const stageSeen = new Set();
      for (let j = 0; j < item.stages.length; j++) {
        const s = assertString(item.stages[j], `commands[${i}].stages[${j}]`, { required: true, maxLength: 64 }).toLowerCase();
        if (!stageSeen.has(s)) {
          stageSeen.add(s);
          stageList.push(s);
        }
      }
      if (stageList.length > 0) stages = stageList;
    }
    const record = { key, category, command, description };
    if (cwd) record.cwd = cwd;
    if (stages) record.stages = stages;
    out.push(record);
  }
  return out;
}

function normalizeStages(raw) {
  if (raw === undefined || raw === null) return {};
  const obj = assertObject(raw, 'stages');
  const out = {};
  for (const [rawKey, rawVal] of Object.entries(obj)) {
    const key = rawKey.trim().toLowerCase();
    if (!key) throw new ValidationError('stages keys must not be empty');
    const text = assertString(rawVal, `stages.${key}`, { maxLength: 16384 });
    if (text) out[key] = text;
  }
  return out;
}

function normalizeDocs(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ValidationError('docs must be an array');
  const slugs = new Set();
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const item = assertObject(raw[i], `docs[${i}]`);
    const slug = assertString(item.slug, `docs[${i}].slug`, { required: true, maxLength: 64 });
    if (!DOC_SLUG_RE.test(slug)) {
      throw new ValidationError(`docs[${i}].slug must match ${DOC_SLUG_RE}`);
    }
    if (slugs.has(slug)) throw new ValidationError(`Duplicate doc slug "${slug}"`);
    slugs.add(slug);
    const title = assertString(item.title, `docs[${i}].title`, { required: true, maxLength: 160 });
    const summary = assertString(item.summary, `docs[${i}].summary`, { maxLength: 512 });
    const content = assertString(item.content, `docs[${i}].content`, { maxLength: 262144, trim: false });
    out.push({ slug, title, summary, content });
  }
  return out;
}

export function normalizeProjectInput(input, { expectedId } = {}) {
  const obj = assertObject(input, 'project');
  const bodyId = obj.id === undefined ? undefined : assertString(obj.id, 'id', { required: true, maxLength: 64 });
  if (expectedId !== undefined && bodyId !== undefined && bodyId !== expectedId) {
    throw new ValidationError(`Project id "${bodyId}" does not match URL id "${expectedId}"`);
  }
  const id = expectedId ?? bodyId;
  if (!id || !PROJECT_ID_RE.test(id)) {
    throw new ValidationError(`id must match ${PROJECT_ID_RE}`);
  }
  const name = assertString(obj.name, 'name', { required: true, maxLength: 120 });
  const summary = assertString(obj.summary, 'summary', { maxLength: 1024 });
  return {
    id,
    name,
    summary,
    revision: randomUUID(),
    updatedAt: new Date().toISOString(),
    matchers: normalizeMatchers(obj.matchers),
    profile: normalizeProfile(obj.profile),
    commands: normalizeCommands(obj.commands),
    stages: normalizeStages(obj.stages),
    docs: normalizeDocs(obj.docs),
  };
}

export function createProjectStore({ dataDir }) {
  const resolvedDir = path.resolve(dataDir);
  const filePath = path.join(resolvedDir, 'projects.json');

  function readAll() {
    let raw;
    try {
      raw = readFileSync(filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.projects)) {
      throw new Error(`Invalid projects store format at ${filePath}`);
    }
    return parsed.projects;
  }

  function writeAll(projects) {
    mkdirSync(resolvedDir, { recursive: true });
    const payload = JSON.stringify({ version: 1, projects }, null, 2) + '\n';
    const tmp = `${filePath}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, payload, { mode: 0o600, flag: 'wx' });
      renameSync(tmp, filePath);
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  const sortProjects = list => [...list].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id, 'en'));

  return {
    filePath,
    list() {
      return sortProjects(readAll());
    },
    get(id) {
      return readAll().find(project => project.id === id);
    },
    create(input) {
      const normalized = normalizeProjectInput(input);
      const current = readAll();
      if (current.some(project => project.id === normalized.id)) {
        throw new ConflictError(`Project "${normalized.id}" already exists`);
      }
      const next = sortProjects([...current, normalized]);
      writeAll(next);
      return normalized;
    },
    update(id, input, expectedRevision) {
      const current = readAll();
      const existing = current.find(project => project.id === id);
      if (!existing) throw new NotFoundError(`Project "${id}" was not found`);
      const revision = expectedRevision ?? (input && typeof input === 'object' ? input.revision : undefined);
      if (revision !== undefined && revision !== null && revision !== '' && existing.revision !== revision) {
        throw new ConflictError(`Project "${id}" was modified concurrently (revision mismatch)`);
      }
      const normalized = normalizeProjectInput(input, { expectedId: id });
      const next = sortProjects(current.map(project => project.id === id ? normalized : project));
      writeAll(next);
      return normalized;
    },
    remove(id) {
      const current = readAll();
      if (!current.some(project => project.id === id)) {
        throw new NotFoundError(`Project "${id}" was not found`);
      }
      const next = current.filter(project => project.id !== id);
      writeAll(next);
      return { deleted: true, id };
    },
    exportAll() {
      return {
        version: 1,
        exportedAt: new Date().toISOString(),
        projects: sortProjects(readAll()),
      };
    },
    importAll(projectsInput, { mode = 'merge' } = {}) {
      if (mode !== 'merge' && mode !== 'replace') {
        throw new ValidationError('import mode must be "merge" or "replace"');
      }
      if (!Array.isArray(projectsInput)) {
        throw new ValidationError('projects must be an array');
      }
      const seen = new Set();
      const normalizedList = [];
      for (const item of projectsInput) {
        const normalized = normalizeProjectInput(item);
        if (seen.has(normalized.id)) {
          throw new ValidationError(`Duplicate project id "${normalized.id}" in import payload`);
        }
        seen.add(normalized.id);
        normalizedList.push(normalized);
      }
      let next;
      if (mode === 'replace') {
        next = sortProjects(normalizedList);
      } else {
        const byId = new Map(readAll().map(project => [project.id, project]));
        for (const item of normalizedList) byId.set(item.id, item);
        next = sortProjects([...byId.values()]);
      }
      writeAll(next);
      return { mode, imported: normalizedList.length, total: next.length, projects: next };
    },
  };
}
