import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProjectConfigServer } from '../server.js';

async function startServer(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'project-config-api-'));
  const instance = await createProjectConfigServer({ host: '127.0.0.1', port: 0, dataDir, ...options });
  t.after(async () => {
    await instance.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  return instance;
}

test('binds to all IPv4 interfaces by default and honors an explicit loopback host', async t => {
  const shared = await startServer(t, { host: undefined, adminToken: 'admin', mcpToken: 'reader' });
  assert.equal(shared.server.address().address, '0.0.0.0');
  assert.equal(shared.url, `http://127.0.0.1:${shared.port}`);
  assert.equal((await fetch(shared.url + '/api/health')).status, 200);
  const local = await startServer(t, { host: '127.0.0.1' });
  assert.equal(local.server.address().address, '127.0.0.1');
});

const projectPayload = {
  id: 'demo-app',
  name: 'Demo App',
  summary: 'Sample application',
  matchers: {
    remotePaths: [{ host: 'staging', pathPrefix: '/srv/demo-app' }],
    localPaths: ['/home/dev/demo-app'],
    repoNames: ['demo-app'],
  },
  profile: {
    stack: 'TypeScript',
    environment: 'Node 22',
    layout: [{ path: 'src', description: 'Source' }],
    conventions: ['Strict ESM'],
    forbiddenPaths: ['dist/**'],
  },
  commands: [{ key: 'test', category: 'test', command: 'npm test', description: 'Run tests', stages: ['test'] }],
  stages: { test: 'Run full test suite.' },
  docs: [],
};

test('serves zero-build static web console and prevents path traversal', async t => {
  const srv = await startServer(t);
  const htmlRes = await fetch(`${srv.url}/`);
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.headers.get('content-type'), /text\/html/);
  const shell = await htmlRes.text();
  assert.match(shell, /DSH Studio/);
  for(const id of ['sections','projects','root','settings','versions','authBanner']){
    assert.equal(shell.split('id="'+id+'"').length,2);
  }
  assert.doesNotMatch(shell,/<iframe/);
  for(const entry of ['/studio','/studio/','/studio/index.html','/index.html']){
    const redirect=await fetch(srv.url+entry,{redirect:'manual'});
    assert.equal(redirect.status,308);
    assert.equal(redirect.headers.get('location'),'/');
  }
  assert.equal((await fetch(srv.url+'/studio/app.js')).status,404);

  const jsRes = await fetch(`${srv.url}/app.js`);
  assert.equal(jsRes.status, 200);
  assert.match(jsRes.headers.get('content-type'), /javascript/);

  const traversalRes = await fetch(`${srv.url}/../package.json`);
  assert.notEqual(traversalRes.status, 200);
});

test('REST CRUD, If-Match optimistic locking, match, import/export, and ADMIN_TOKEN auth', async t => {
  const srv = await startServer(t, { adminToken: 'secret-admin' });

  const health = await (await fetch(`${srv.url}/api/health`)).json();
  assert.deepEqual(health, { ok: true, projectCount: 0, authRequired: true, mcpAuthRequired: false });

  const unauth = await fetch(`${srv.url}/api/projects`);
  assert.equal(unauth.status, 401);

  const authHeaders = {
    Authorization: 'Bearer secret-admin',
    'Content-Type': 'application/json',
  };

  const createdRes = await fetch(`${srv.url}/api/projects`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify(projectPayload),
  });
  assert.equal(createdRes.status, 201);
  const created = await createdRes.json();
  assert.equal(created.id, 'demo-app');

  const staleUpdate = await fetch(`${srv.url}/api/projects/demo-app`, {
    method: 'PUT',
    headers: { ...authHeaders, 'If-Match': 'wrong-revision' },
    body: JSON.stringify({ ...projectPayload, name: 'Should Fail' }),
  });
  assert.equal(staleUpdate.status, 409);

  const okUpdate = await fetch(`${srv.url}/api/projects/demo-app`, {
    method: 'PUT',
    headers: { ...authHeaders, 'If-Match': created.revision },
    body: JSON.stringify({ ...projectPayload, name: 'Demo App v2' }),
  });
  assert.equal(okUpdate.status, 200);
  assert.equal((await okUpdate.json()).name, 'Demo App v2');

  const matched = await (await fetch(`${srv.url}/api/match`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ sshHost: 'staging', remotePath: '/srv/demo-app/src', stage: 'test' }),
  })).json();
  assert.equal(matched.status, 'matched');
  assert.equal(matched.project.id, 'demo-app');

  const exported = await (await fetch(`${srv.url}/api/export`, { headers: authHeaders })).json();
  assert.equal(exported.projects.length, 1);

  const imported = await (await fetch(`${srv.url}/api/import`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ mode: 'replace', projects: [{ ...projectPayload, id: 'demo-imported', name: 'Imported' }] }),
  })).json();
  assert.equal(imported.total, 1);
  assert.equal(imported.projects[0].id, 'demo-imported');

  const delRes = await fetch(`${srv.url}/api/projects/demo-imported`, { method: 'DELETE', headers: authHeaders });
  assert.equal(delRes.status, 200);

  const oversized = await fetch(`${srv.url}/api/projects`, {
    method: 'POST',
    headers: authHeaders,
    body: 'x'.repeat(2 * 1024 * 1024 + 64),
  });
  assert.equal(oversized.status, 413);
});

test('the shared admin token protects release history and each revision appears once', async t => {
  const srv = await startServer(t, { adminToken: 'admin', mcpToken: 'reader' });
  const base = srv.url + '/api/v1/';
  assert.equal((await fetch(base + 'releases')).status, 401);
  assert.equal((await fetch(base + 'releases', { headers: { Authorization: 'Bearer reader' } })).status, 401);
  async function request(route, input) {
    const response = await fetch(base + route, {
      method: input ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer admin', 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  assert.deepEqual(await request('releases'), { releases: [] });
  const { assets, revision } = await request('assets');
  const first = await request('publish', { revision });
  const next = await request('assets', { assets, revision });
  const second = await request('publish', { revision: next.revision });
  await request('publish', { revision: next.revision });
  const { releases } = await request('releases');
  assert.deepEqual(releases.map(({ time, ...item }) => item), [second, first]);
  assert.ok(releases.every(item => item.time > 0));
});
