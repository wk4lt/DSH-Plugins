import { timingSafeEqual } from 'node:crypto';
import { projectViewForStage, resolveProject, summarizeProject } from './matcher.js';

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

export const MCP_TOOLS = [
  {
    name: 'resolve_project',
    description:
      'Resolve the configured project profile, conventions, forbidden paths, engineering commands, stage guidance, and available reference doc summaries for the current workspace or projectId.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        workspace: { type: 'string', description: 'Local workspace path (or user@host:/path shorthand).' },
        sshHost: { type: 'string', description: 'SSH host name or IP when working in a dsh-remote session.' },
        remotePath: { type: 'string', description: 'Remote working directory path on the SSH host.' },
        repoName: { type: 'string', description: 'Optional repository name (e.g. my-repo or org/my-repo).' },
        stage: { type: 'string', description: 'Workflow stage name (e.g. design, develop, test, debug).' },
        projectId: { type: 'string', description: 'Explicit project ID when selecting directly or resolving ambiguity.' },
      },
    },
  },
  {
    name: 'list_projects',
    description: 'List registered projects with summaries, stacks, and configured path matchers.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'Optional case-insensitive filter across id, name, summary, or stack.' },
      },
    },
  },
  {
    name: 'get_project_doc',
    description: 'Fetch the full markdown content of a supplementary reference document for a project.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['projectId', 'slug'],
      properties: {
        projectId: { type: 'string', description: 'Project ID.' },
        slug: { type: 'string', description: 'Document slug from resolve_project docs list.' },
      },
    },
  },
];

function checkBearer(req, token) {
  if (!token) return true;
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice(7));
  const expected = Buffer.from(token);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message, data) {
  return { jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } };
}

function toolTextResult(payload, isError = false) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return isError ? { isError: true, content: [{ type: 'text', text }] } : { content: [{ type: 'text', text }] };
}

function parseProjectUri(uri) {
  if (typeof uri !== 'string') return null;
  const docMatch = /^project:\/\/([^/]+)\/docs\/([^/]+)$/.exec(uri);
  if (docMatch) {
    return { projectId: decodeURIComponent(docMatch[1]), slug: decodeURIComponent(docMatch[2]) };
  }
  const projectMatch = /^project:\/\/([^/]+)$/.exec(uri);
  if (projectMatch) {
    return { projectId: decodeURIComponent(projectMatch[1]) };
  }
  return null;
}

export function createMcpHandler({ store, mcpToken = '', serverName = '@wk4lt/project-config-mcp', serverVersion = '1.0.0' }) {
  function executeTool(name, args = {}) {
    if (args !== null && (typeof args !== 'object' || Array.isArray(args))) {
      return toolTextResult('Tool arguments must be an object.', true);
    }
    const params = args ?? {};
    if (name === 'resolve_project') {
      const result = resolveProject(store.list(), params);
      return toolTextResult(result);
    }
    if (name === 'list_projects') {
      const query = typeof params.query === 'string' ? params.query.trim().toLowerCase() : '';
      const projects = store.list()
        .map(summarizeProject)
        .filter(item => !query || `${item.id}\n${item.name}\n${item.summary}\n${item.stack}`.toLowerCase().includes(query));
      return toolTextResult({ count: projects.length, projects });
    }
    if (name === 'get_project_doc') {
      const projectId = typeof params.projectId === 'string' ? params.projectId.trim() : '';
      const slug = typeof params.slug === 'string' ? params.slug.trim() : '';
      if (!projectId || !slug) {
        return toolTextResult('Both projectId and slug are required strings.', true);
      }
      const project = store.get(projectId);
      if (!project) {
        return toolTextResult(`Project "${projectId}" was not found.`, true);
      }
      const doc = (project.docs ?? []).find(item => item.slug === slug);
      if (!doc) {
        return toolTextResult(`Document "${slug}" was not found in project "${projectId}".`, true);
      }
      return toolTextResult({
        projectId: project.id,
        slug: doc.slug,
        title: doc.title,
        summary: doc.summary || '',
        content: doc.content,
      });
    }
    return null;
  }

  function handleMessage(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0') {
      return jsonRpcError(message?.id ?? null, -32600, 'Invalid JSON-RPC 2.0 request');
    }
    const hasId = Object.hasOwn(message, 'id') && message.id !== undefined;
    const { id, method, params = {} } = message;
    if (typeof method !== 'string') {
      return hasId ? jsonRpcError(id, -32600, 'Method must be a string') : null;
    }
    if (!hasId) {
      // Notifications receive no JSON-RPC response payload.
      return null;
    }

    switch (method) {
      case 'initialize': {
        const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '';
        const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : DEFAULT_PROTOCOL_VERSION;
        return jsonRpcResult(id, {
          protocolVersion,
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: serverName, version: serverVersion },
          instructions: 'Use resolve_project with workspace (or sshHost + remotePath) and stage before exploring or changing a repository.',
        });
      }
      case 'ping':
        return jsonRpcResult(id, {});
      case 'tools/list':
        return jsonRpcResult(id, { tools: MCP_TOOLS });
      case 'tools/call': {
        const toolName = params?.name;
        if (typeof toolName !== 'string' || !toolName) {
          return jsonRpcError(id, -32602, 'Tool name is required');
        }
        const outcome = executeTool(toolName, params.arguments);
        if (!outcome) {
          return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
        }
        return jsonRpcResult(id, outcome);
      }
      case 'resources/list': {
        const resources = [];
        for (const project of store.list()) {
          resources.push({
            uri: `project://${encodeURIComponent(project.id)}`,
            name: project.name,
            description: project.summary || project.profile?.stack || 'Project configuration profile',
            mimeType: 'application/json',
          });
          for (const doc of project.docs ?? []) {
            resources.push({
              uri: `project://${encodeURIComponent(project.id)}/docs/${encodeURIComponent(doc.slug)}`,
              name: `${project.name} / ${doc.title}`,
              description: doc.summary || '',
              mimeType: 'text/markdown',
            });
          }
        }
        return jsonRpcResult(id, { resources });
      }
      case 'resources/templates/list':
        return jsonRpcResult(id, {
          resourceTemplates: [
            {
              uriTemplate: 'project://{projectId}',
              name: 'Project Profile',
              description: 'Full JSON configuration for a registered project',
              mimeType: 'application/json',
            },
            {
              uriTemplate: 'project://{projectId}/docs/{slug}',
              name: 'Project Reference Doc',
              description: 'Supplementary markdown guide for a registered project',
              mimeType: 'text/markdown',
            },
          ],
        });
      case 'resources/read': {
        const uri = params?.uri;
        const parsed = parseProjectUri(uri);
        if (!parsed) {
          return jsonRpcError(id, -32602, `Invalid or unsupported resource URI: ${uri}`);
        }
        const project = store.get(parsed.projectId);
        if (!project) {
          return jsonRpcError(id, -32002, `Resource not found: ${uri}`);
        }
        if (parsed.slug !== undefined) {
          const doc = (project.docs ?? []).find(item => item.slug === parsed.slug);
          if (!doc) {
            return jsonRpcError(id, -32002, `Resource not found: ${uri}`);
          }
          return jsonRpcResult(id, {
            contents: [{ uri, mimeType: 'text/markdown', text: doc.content }],
          });
        }
        return jsonRpcResult(id, {
          contents: [{
            uri,
            mimeType: 'application/json',
            text: JSON.stringify(projectViewForStage(project), null, 2),
          }],
        });
      }
      default:
        return jsonRpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  return async function handleMcpRequest(req, res, readJsonBody) {
    if (!checkBearer(req, mcpToken)) {
      sendJson(res, 401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
      return;
    }
    if (req.method === 'DELETE') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST, DELETE' });
      res.end();
      return;
    }

    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (error) {
      if (error.status === 413) {
        sendJson(res, 413, jsonRpcError(null, -32600, error.message));
        return;
      }
      sendJson(res, 400, jsonRpcError(null, -32700, 'Parse error'));
      return;
    }

    if (Array.isArray(payload)) {
      if (payload.length === 0) {
        sendJson(res, 400, jsonRpcError(null, -32600, 'Empty batch request'));
        return;
      }
      const responses = payload.map(handleMessage).filter(item => item !== null);
      if (responses.length === 0) {
        res.writeHead(202);
        res.end();
        return;
      }
      sendJson(res, 200, responses);
      return;
    }

    const response = handleMessage(payload);
    if (response === null) {
      res.writeHead(202);
      res.end();
      return;
    }
    sendJson(res, 200, response);
  };
}
