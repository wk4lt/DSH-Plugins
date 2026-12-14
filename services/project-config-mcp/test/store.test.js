import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConflictError, NotFoundError, ValidationError, createProjectStore } from '../lib/store.js';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'project-config-store-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const sample = (overrides = {}) => ({
  id: 'acme-gateway',
  name: 'Acme Gateway',
  summary: 'Payment gateway service',
  matchers: {
    remotePaths: [{ host: 'dev-01', pathPrefix: '/srv/acme-gateway' }],
    localPaths: ['D:/Work/acme-gateway'],
    repoNames: ['acme-gateway'],
  },
  profile: {
    stack: 'Go 1.23 + PostgreSQL',
    environment: 'Requires local Postgres on 5432',
    layout: [{ path: 'internal/domain', description: 'Core domain logic' }],
    conventions: ['Use internal error codes'],
    forbiddenPaths: ['api/gen/**'],
  },
  commands: [
    { key: 'build', category: 'build', command: 'go build ./...', description: 'Compile', stages: ['develop', 'debug'] },
    { key: 'test', category: 'test', command: 'go test ./...', description: 'Run tests' },
  ],
  stages: {
    design: 'Document protocol compatibility.',
    test: 'Check race detector output.',
  },
  docs: [
    { slug: 'arch', title: 'Architecture', summary: 'Overview', content: '# Overview\nDetails.' },
  ],
  ...overrides,
});

test('CRUD lifecycle persists atomically and enforces revision optimistic locking', async t => {
  const dir = await tempDir(t);
  const store = createProjectStore({ dataDir: dir });
  assert.deepEqual(store.list(), []);

  const created = store.create(sample());
  assert.equal(created.id, 'acme-gateway');
  assert.ok(created.revision);
  assert.deepEqual(await readdir(dir), ['projects.json']);

  assert.throws(() => store.create(sample()), ConflictError);

  const reopened = createProjectStore({ dataDir: dir });
  assert.equal(reopened.get('acme-gateway').name, 'Acme Gateway');

  const updated = reopened.update('acme-gateway', sample({ name: 'Acme Gateway v2' }), created.revision);
  assert.equal(updated.name, 'Acme Gateway v2');
  assert.notEqual(updated.revision, created.revision);

  assert.throws(
    () => reopened.update('acme-gateway', sample({ name: 'Stale' }), created.revision),
    ConflictError,
  );

  assert.deepEqual(reopened.remove('acme-gateway'), { deleted: true, id: 'acme-gateway' });
  assert.equal(reopened.get('acme-gateway'), undefined);
  assert.throws(() => reopened.remove('acme-gateway'), NotFoundError);
});

test('validation rejects malformed ids, duplicate command keys, duplicate doc slugs, and mismatched ids', async t => {
  const dir = await tempDir(t);
  const store = createProjectStore({ dataDir: dir });
  assert.throws(() => store.create(sample({ id: 'Invalid ID!' })), ValidationError);
  assert.throws(() => store.create(sample({ name: '   ' })), ValidationError);
  assert.throws(() => store.create(sample({
    commands: [
      { key: 'test', category: 'test', command: 'go test' },
      { key: 'test', category: 'lint', command: 'golangci-lint run' },
    ],
  })), ValidationError);
  assert.throws(() => store.create(sample({
    commands: [{ key: 'x', category: 'unknown', command: 'echo hi' }],
  })), ValidationError);
  assert.throws(() => store.create(sample({
    docs: [
      { slug: 'guide', title: 'A', content: '1' },
      { slug: 'guide', title: 'B', content: '2' },
    ],
  })), ValidationError);

  store.create(sample());
  assert.throws(() => store.update('acme-gateway', sample({ id: 'other-id' })), ValidationError);
});

test('exportAll and importAll support merge and replace modes safely', async t => {
  const dir = await tempDir(t);
  const store = createProjectStore({ dataDir: dir });
  store.create(sample({ id: 'proj-a', name: 'Project A' }));
  store.create(sample({ id: 'proj-b', name: 'Project B' }));

  const exported = store.exportAll();
  assert.equal(exported.version, 1);
  assert.equal(exported.projects.length, 2);

  assert.throws(
    () => store.importAll([sample({ id: 'dup' }), sample({ id: 'dup' })], { mode: 'merge' }),
    ValidationError,
  );

  const merged = store.importAll([
    sample({ id: 'proj-b', name: 'Project B Updated' }),
    sample({ id: 'proj-c', name: 'Project C' }),
  ], { mode: 'merge' });
  assert.equal(merged.total, 3);
  assert.equal(store.get('proj-a').name, 'Project A');
  assert.equal(store.get('proj-b').name, 'Project B Updated');

  const replaced = store.importAll([sample({ id: 'proj-only', name: 'Only' })], { mode: 'replace' });
  assert.equal(replaced.total, 1);
  assert.equal(store.get('proj-a'), undefined);
  assert.equal(store.get('proj-only').name, 'Only');
});
