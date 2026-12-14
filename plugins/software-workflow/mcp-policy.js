export const inject = ['tools'];

const qualifiedTool = /^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+$/;
const resourceTools = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']);

export function apply(ctx, { mcpTools = [], allowResources = false } = {}) {
  if (!Array.isArray(mcpTools) || mcpTools.some(name => typeof name !== 'string' || !qualifiedTool.test(name))) {
    throw new TypeError('mcpTools must be an array of fully qualified MCP tool names');
  }
  if (typeof allowResources !== 'boolean') {
    throw new TypeError('allowResources must be a boolean');
  }

  const allowed = new Set(mcpTools);
  ctx.tools.guard(({ name }) => {
    if (resourceTools.has(name)) {
      if (allowResources) return;
      return `MCP tool "${name}" is outside this workflow mode's allowlist.`;
    }
    if (name.startsWith('mcp__') && !allowed.has(name)) {
      return `MCP tool "${name}" is outside this workflow mode's allowlist.`;
    }
  });
}
