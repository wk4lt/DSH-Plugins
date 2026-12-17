import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadAgents, parseAgentFile, parseSharedMcp } from '../agent-files.js';
import { compileAgent, resolveAgentMcp } from '../agent-presets.js';
import { apply as applyPolicy } from '../mcp-policy.js';

test('the legacy fixture matrix is preserved on both platforms, with jobs and compaction enabled', async () => {
  const agents = await loadAgents({builtInDir:fileURLToPath(new URL('./fixtures/agents/',import.meta.url)), home:join(tmpdir(),'dsh-absent-agent-home')});
  for (const agent of agents) for (const platform of ['win32', 'linux']) {
    const preset = compileAgent(agent, platform);
    const find = id => preset.plugins.find(row => row.id === id);
    assert.equal(preset.id, agent.id);
    assert.equal(preset.name, agent.name);
    assert.equal(preset.description, agent.description);
    assert.equal(preset.order, agent.order);
    assert.deepEqual(find('persona').config, { prefix: agent.body });
    assert.equal(find('tool-fs').config.write, ['Design', 'Develop'].includes(agent.name));
    assert.equal(find('tool-fs').config.edit, agent.name !== 'Test');
    assert.equal(find('tool-fs').config.applyPatch, ['Develop', 'Debug'].includes(agent.name));
    assert.deepEqual(find('tool-jobs'), { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' });
    assert.deepEqual(find('compaction'), {
      id: 'compaction',
      name: 'cordis:group',
      group: true,
      isolate: { compaction: true },
      config: [
        { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
        { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
      ],
    });
    assert.equal(!!find(`tool-${platform === 'win32' ? 'pwsh' : 'bash'}`), agent.name !== 'Design');
    assert.equal(find(`tool-${platform === 'win32' ? 'bash' : 'pwsh'}`), undefined);
    assert.equal(find('mcp-policy'), undefined);
  }
});

test('explicit shells, search disabled, readImage, and project sources compile to native configuration', () => {
  const agent = parseAgentFile('---\nname: Review\ndescription: Project agent\nshell: bash\ntools: {search: false, readImage: true, write: false}\n---\nBody\n', '/project/.dsh/agents/review.md', { kind: 'project' });
  const preset = compileAgent(agent, 'win32');
  assert.equal(preset.plugins.find(row => row.id === 'tool-fs-search'), undefined);
  assert(preset.plugins.some(row => row.id === 'tool-bash'));
  assert.equal(preset.plugins.find(row => row.id === 'tool-fs').config.readImage, true);
  assert(preset.name.includes(agent.source.file));
});

test('MCP client rows omit tools/resources/stages and scoped policy enforces allowlist and allowResources', () => {
  const agent = parseAgentFile(`---
name: Checks
description: Run checks
mcp:
  - serverName: checks
    transport: streamable-http
    url: http://127.0.0.1:1234/mcp
    tools: [mcp__checks__run, mcp__checks__run]
  - serverName: lint
    transport: stdio
    command: node
    args: [server.js]
    resources: true
    tools: [mcp__lint__check]
---
Instructions
`, '/agents/checks.md');
  const preset = compileAgent(agent);
  const checksConfig = preset.plugins.find(row => row.id === 'mcp-checks').config;
  assert.equal(Object.hasOwn(checksConfig, 'tools'), false);
  assert.equal(Object.hasOwn(checksConfig, 'resources'), false);
  assert.equal(Object.hasOwn(checksConfig, 'stages'), false);
  const policy = preset.plugins.find(row => row.id === 'mcp-policy');
  assert.deepEqual(policy.config, { mcpTools: ['mcp__checks__run', 'mcp__lint__check'], allowResources: true });

  let guard;
  applyPolicy({ tools: { guard: callback => { guard = callback; } } }, { mcpTools: ['mcp__checks__run'] });
  assert.equal(guard({ name: 'mcp__checks__run' }), undefined);
  assert.equal(guard({ name: 'write' }), undefined);
  assert.match(guard({ name: 'mcp__checks__delete' }), /allowlist/);
  assert.match(guard({ name: 'read_mcp_resource' }), /allowlist/);
  assert.match(guard({ name: 'list_mcp_resources' }), /allowlist/);

  applyPolicy({ tools: { guard: callback => { guard = callback; } } }, policy.config);
  assert.equal(guard({ name: 'read_mcp_resource' }), undefined);
  assert.equal(guard({ name: 'list_mcp_resources' }), undefined);
  assert.equal(guard({ name: 'list_mcp_resource_templates' }), undefined);
  assert.match(guard({ name: 'mcp__checks__delete' }), /allowlist/);

  agent.mcp[0].tools = []; agent.mcp[1].tools = []; agent.mcp[1].resources = false;
  applyPolicy({ tools: { guard: callback => { guard = callback; } } }, compileAgent(agent).plugins.find(row => row.id === 'mcp-policy').config);
  assert.match(guard({ name: 'mcp__checks__run' }), /allowlist/);
});

test('shared MCP injects into workflow stages by default, filters stages, and lets file-level MCP override', async () => {
  const agents = await loadAgents({builtInDir:fileURLToPath(new URL('./fixtures/agents/',import.meta.url)), home:join(tmpdir(),'dsh-absent-agent-home')});
  const ordinary = parseAgentFile('---\nname: Helper\ndescription: Ordinary helper\nworkflow: false\n---\nHelp\n', '/agents/helper.md');
  const customWorkflow = parseAgentFile(`---
name: Custom
description: Custom workflow with override
workflow: true
mcp:
  - serverName: project-config
    transport: streamable-http
    url: http://127.0.0.1:4999/mcp
    tools: [mcp__project-config__list_projects]
---
Custom body
`, '/agents/custom.md');

  const sharedMcp = parseSharedMcp([
    {
      serverName: 'project-config',
      transport: 'streamable-http',
      url: 'http://127.0.0.1:3900/mcp',
      tools: ['mcp__project-config__resolve_project'],
    },
    {
      serverName: 'stage-checks',
      transport: 'streamable-http',
      url: 'http://127.0.0.1:3901/mcp',
      stages: ['Develop'],
      tools: ['mcp__stage-checks__mutate'],
    },
    {
      serverName: 'stage-checks',
      transport: 'streamable-http',
      url: 'http://127.0.0.1:3901/mcp',
      stages: ['test', 'wk4lt-workflow-debug'],
      tools: ['mcp__stage-checks__verify'],
    },
  ]);

  assert.deepEqual(resolveAgentMcp(ordinary, sharedMcp), []);

  const designPreset = compileAgent(agents[0], 'linux', { sharedMcp });
  assert.equal(designPreset.plugins.find(row => row.id === 'mcp-project-config').config.url, 'http://127.0.0.1:3900/mcp');
  assert.equal(designPreset.plugins.find(row => row.id === 'mcp-stage-checks'), undefined);
  assert.deepEqual(designPreset.plugins.find(row => row.id === 'mcp-policy').config, {
    mcpTools: ['mcp__project-config__resolve_project'],
  });

  const developPreset = compileAgent(agents[1], 'linux', { sharedMcp });
  assert.deepEqual(developPreset.plugins.find(row => row.id === 'mcp-policy').config.mcpTools, [
    'mcp__project-config__resolve_project',
    'mcp__stage-checks__mutate',
  ]);

  const testPreset = compileAgent(agents[2], 'linux', { sharedMcp });
  assert.deepEqual(testPreset.plugins.find(row => row.id === 'mcp-policy').config.mcpTools, [
    'mcp__project-config__resolve_project',
    'mcp__stage-checks__verify',
  ]);

  const debugPreset = compileAgent(agents[3], 'linux', { sharedMcp });
  assert.deepEqual(debugPreset.plugins.find(row => row.id === 'mcp-policy').config.mcpTools, [
    'mcp__project-config__resolve_project',
    'mcp__stage-checks__verify',
  ]);

  const customPreset = compileAgent(customWorkflow, 'linux', { sharedMcp });
  assert.equal(customPreset.plugins.find(row => row.id === 'mcp-project-config').config.url, 'http://127.0.0.1:4999/mcp');
  assert.deepEqual(customPreset.plugins.find(row => row.id === 'mcp-policy').config.mcpTools, [
    'mcp__project-config__list_projects',
  ]);
});
