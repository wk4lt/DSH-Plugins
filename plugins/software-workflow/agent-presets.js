export function resolveAgentMcp(agent, sharedMcp = []) {
  const merged = new Map();
  const fullIdLower = agent.id.toLowerCase();
  const shortIdLower = agent.id.replace(/^wk4lt-workflow-/, '').toLowerCase();
  for (const entry of sharedMcp) {
    const applies = entry.stages === undefined
      ? Boolean(agent.workflow)
      : entry.stages.some(stage => {
        const normalized = stage.trim().toLowerCase();
        return normalized === fullIdLower || (agent.workflow && normalized === shortIdLower);
      });
    if (!applies) continue;
    merged.set(entry.serverName, entry);
  }
  for (const server of agent.mcp ?? []) {
    merged.set(server.serverName, server);
  }
  return [...merged.values()];
}

export function compileAgent(agent, platform = process.platform, { sharedMcp = [] } = {}) {
  const { write, edit, applyPatch, readImage, search } = agent.tools;
  const plugins = [
    { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: agent.body } },
    { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: { write, edit, applyPatch, readImage } },
    { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
    {
      id: 'compaction', name: 'cordis:group', group: true, isolate: { compaction: true },
      config: [
        { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
        { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
      ],
    },
  ];
  if (search) plugins.push({ id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } });
  // Runtime registration does not pass through Loader's !!js evaluator.
  const shell = agent.shell === 'auto' ? platform === 'win32' ? 'pwsh' : 'bash' : agent.shell;
  if (shell !== 'none') plugins.push({ id: `tool-${shell}`, name: `@deepseek-ai/dsh-tool-${shell}` });
  const mcpServers = resolveAgentMcp(agent, sharedMcp);
  for (const server of mcpServers) {
    const { tools, resources, stages, ...config } = server;
    plugins.push({ id: `mcp-${server.serverName}`, name: '@deepseek-ai/dsh-mcp-client', config });
  }
  if (mcpServers.length) {
    const mcpTools = [...new Set(mcpServers.flatMap(server => server.tools ?? []))];
    const allowResources = mcpServers.some(server => server.resources === true);
    plugins.push({
      id: 'mcp-policy', name: '@wk4lt/dsh-software-workflow/mcp-policy',
      config: allowResources ? { mcpTools, allowResources: true } : { mcpTools },
    });
  }
  return {
    id: agent.id,
    name: agent.source.kind === 'project' ? `${agent.name} [${agent.source.file}]` : agent.name,
    description: agent.description,
    order: agent.order,
    plugins,
  };
}
