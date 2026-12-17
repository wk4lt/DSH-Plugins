import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { loadAgents, parseSharedMcp } from '../../../plugins/software-workflow/agent-files.js';
import { compileAgent } from '../../../plugins/software-workflow/agent-presets.js';
import { apply as applyPolicy } from '../../../plugins/software-workflow/mcp-policy.js';
import { createProjectConfigServer } from '../server.js';

async function setupMcpServer(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'project-config-mcp-'));
  const instance = await createProjectConfigServer({ host: '127.0.0.1', port: 0, dataDir, ...options });
  instance.store.create({
    id: 'payment-api',
    name: 'Payment API',
    summary: 'Core billing service',
    matchers: {
      remotePaths: [{ host: 'prod-dev', pathPrefix: '/opt/services/payment-api' }],
      localPaths: ['D:/Projects/payment-api'],
      repoNames: ['payment-api'],
    },
    profile: {
      stack: 'Rust + Axum + Postgres',
      environment: 'Run docker compose up -d postgres before integration tests',
      layout: [{ path: 'src/handlers', description: 'HTTP routes' }],
      conventions: ['Use anyhow::Context for handler errors'],
      forbiddenPaths: ['migrations/**'],
    },
    commands: [
      { key: 'build', category: 'build', command: 'cargo build', description: 'Build', stages: ['develop', 'debug'] },
      { key: 'test', category: 'test', command: 'cargo test', description: 'Run unit tests', stages: ['develop', 'test', 'debug'] },
    ],
    stages: {
      design: 'Review idempotency key invariants.',
      test: 'Verify migration rollback safety.',
    },
    docs: [
      {
        slug: 'runbook',
        title: 'Debugging Runbook',
        summary: 'Log locations and common error codes',
        content: '# Debugging Runbook\nCheck `/var/log/payment-api.log`.',
      },
    ],
  });
  t.after(async () => {
    await instance.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  return instance;
}

test('real MCP StreamableHTTP client connects, lists tools/resources, calls resolve_project & get_project_doc, and integrates with software-workflow mcp-policy', async t => {
  const srv = await setupMcpServer(t, { mcpToken: 'mcp-secret-123' });

  // Unauthenticated request to /mcp is rejected.
  const denied = await fetch(srv.mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(denied.status, 401);

  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(srv.mcpUrl), {
    requestInit: { headers: { Authorization: 'Bearer mcp-secret-123' } },
  });
  await client.connect(transport);
  t.after(() => client.close());

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['resolve_project', 'list_projects', 'get_project_doc']);
  assert(tools.every(tool => tool.annotations?.readOnlyHint === true));

  // Remote session lookup (dsh-remote style sshHost + remotePath).
  const remoteRes = await client.callTool({
    name: 'resolve_project',
    arguments: { sshHost: 'deploy@prod-dev:22', remotePath: '/opt/services/payment-api/src', stage: 'test' },
  });
  const resolved = JSON.parse(remoteRes.content[0].text);
  assert.equal(resolved.status, 'matched');
  assert.equal(resolved.project.id, 'payment-api');
  assert.deepEqual(resolved.project.commands.map(c => c.key), ['test']);
  assert.equal(resolved.project.stageGuidance, 'Verify migration rollback safety.');
  assert.equal(resolved.project.docs[0].slug, 'runbook');
  assert.equal(resolved.project.docs[0].content, undefined);

  // List projects and fetch reference doc.
  const listRes = await client.callTool({ name: 'list_projects', arguments: { query: 'rust' } });
  const listed = JSON.parse(listRes.content[0].text);
  assert.equal(listed.count, 1);
  assert.equal(listed.projects[0].id, 'payment-api');

  const docRes = await client.callTool({
    name: 'get_project_doc',
    arguments: { projectId: 'payment-api', slug: 'runbook' },
  });
  const doc = JSON.parse(docRes.content[0].text);
  assert.match(doc.content, /payment-api\.log/);

  const missingDoc = await client.callTool({
    name: 'get_project_doc',
    arguments: { projectId: 'payment-api', slug: 'nope' },
  });
  assert.equal(missingDoc.isError, true);

  // Resources listing & read.
  const { resources } = await client.listResources();
  assert(resources.some(r => r.uri === 'project://payment-api/docs/runbook'));
  const readDoc = await client.readResource({ uri: 'project://payment-api/docs/runbook' });
  assert.match(readDoc.contents[0].text, /Debugging Runbook/);

  // Cross-package check: verify software-workflow shared config + mcp-policy align with the actual MCP tool names.
  const sharedMcp = parseSharedMcp([{
    serverName: 'project-config',
    transport: 'streamable-http',
    url: srv.mcpUrl,
    headers: { Authorization: 'Bearer ${MCP_TOKEN}' },
    tools: tools.map(tool => `mcp__project-config__${tool.name}`),
  }], { env: { MCP_TOKEN: 'mcp-secret-123' } });
  const agents = await loadAgents({ home: join(tmpdir(), 'absent-home-' + Date.now()) });
  for (const agent of agents) {
    const preset = compileAgent(agent, 'linux', { sharedMcp });
    const policy = preset.plugins.find(p => p.id === 'mcp-policy');
    let guard;
    applyPolicy({ tools: { guard: cb => { guard = cb; } } }, policy.config);
    for (const tool of tools) {
      assert.equal(guard({ name: `mcp__project-config__${tool.name}` }), undefined);
    }
    assert.match(guard({ name: 'mcp__project-config__unknown' }), /allowlist/);
  }

  // Verify protocol edge cases: GET /mcp -> 405, notification -> 202, shorthand workspace lookup.
  const getRes = await fetch(srv.mcpUrl, { headers: { Authorization: 'Bearer mcp-secret-123' } });
  assert.equal(getRes.status, 405);

  const notifRes = await fetch(srv.mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer mcp-secret-123' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  });
  assert.equal(notifRes.status, 202);
  assert.equal(await notifRes.text(), '');

  const shorthandRes = await client.callTool({
    name: 'resolve_project',
    arguments: { workspace: 'prod-dev:/opt/services/payment-api/src', stage: 'design' },
  });
  const shorthandParsed = JSON.parse(shorthandRes.content[0].text);
  assert.equal(shorthandParsed.status, 'matched');
  assert.equal(shorthandParsed.project.id, 'payment-api');
  assert.equal(shorthandParsed.project.stageGuidance, 'Review idempotency key invariants.');
});
