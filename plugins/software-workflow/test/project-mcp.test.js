import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProjectConfigServer } from '../../../services/project-config-mcp/server.js';
import { projectSettings } from '../project-mcp.js';
import { loadAgents } from '../agent-files.js';
import { compileAgent } from '../agent-presets.js';

async function setup(t, token = '') {
  const home = await mkdtemp(join(tmpdir(), 'workflow-mcp-'));
  const server = await createProjectConfigServer({ host: '127.0.0.1', port: 0, dataDir: home, mcpToken: token });
  t.after(async () => { await server.close(); await rm(home, {recursive:true,force:true}); });
  const routes = new Map();
  const ctx = {
    inject: (_, fn) => fn(ctx), effect: fn => fn(),
    connection: { fetch: { register: route => routes.set(route.path, route) } },
  };
  const yaml = [{serverName: 'other'}, {serverName: 'project-config', url: 'http://old/mcp'}];
  const start = () => projectSettings(ctx, yaml, home);
  assert.deepEqual(await start(), yaml);
  async function call(data, test = false) {
    const path = '/api/dsh-software-workflow/project-mcp' + (test ? '/test' : '');
    const result = await routes.get(path).fetch(new Request('http://localhost' + path,
      data ? {method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify(data)} : {}));
    return { status: result.status, body: await result.json() };
  }
  return {home, start, yaml, call, data: {enabled:true, protocol:'http', host:'127.0.0.1', port:server.port, token}};
}

test('real project MCP probe is read-only, save and restart support legacy presets, disabling restores YAML', async t => {
  const {home, start, yaml, call, data} = await setup(t);
  assert.deepEqual((await call(data, true)).body.tools, ['resolve_project','list_projects','get_project_doc']);
  assert.equal((await call()).body.enabled, false);
  assert.equal((await call(data)).body.restart, true);
  const sharedMcp = await start();
  assert.equal((await call()).body.restart, false);
  assert.equal(sharedMcp[0].serverName, 'other');
  const agents = await loadAgents({home,builtInDir:fileURLToPath(new URL('./fixtures/agents/',import.meta.url))});
  assert.equal(agents.length, 4);
  for (const agent of agents) {
    const {plugins} = compileAgent(agent, 'win32', {sharedMcp});
    const entry = plugins.filter(p => p.id === 'mcp-project-config');
    assert.equal(entry.length, 1);
    assert.equal(entry[0].config.url, 'http://127.0.0.1:' + data.port + '/mcp');
    assert.equal(plugins.find(p => p.id === 'mcp-policy').config.mcpTools.length, 3);
  }
  await call({...data,enabled:false});
  assert.deepEqual(await start(), yaml);
});

test('auth, credential redaction, endpoint binding, validation and explicit removal', async t => {
  const {call, data, start} = await setup(t, 'token-123');
  assert.match((await call({...data,token:'wrong'}, true)).body.error, /认证/);
  assert.equal((await call(data, true)).status, 200);
  assert.equal((await call(data)).body.token, undefined);
  assert.equal((await call()).body.token, undefined);
  assert.equal((await call({...data,token:null}, true)).status, 200);
  assert.equal((await call({...data,host:'localhost',token:null},true)).status, 400);
  for (const invalid of [{host:'bad/path'}, {host:'x@y'}, {port:0}, {port:65536}, {token:'a\nb'}]) {
    assert.equal((await call({...data,...invalid})).status, 400);
  }
  assert.equal((await start())[1].headers.Authorization, 'Bearer token-123');
  assert.equal((await call({...data,token:''})).body.hasToken, false);
});
