import { timingSafeEqual } from 'node:crypto';
import { resolveProject } from './matcher.js';
import { ConflictError, NotFoundError, ValidationError } from './store.js';

export function checkBearer(req, token) {
  if (!token) return true;
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice(7));
  const expected = Buffer.from(token);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export function sendJson(res, status, payload, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(payload));
}

function handleError(res, error) {
  if (error instanceof ValidationError || error instanceof NotFoundError || error instanceof ConflictError || error.status) {
    sendJson(res, error.status || 400, { error: error.message, code: error.code || 'BAD_REQUEST' });
    return;
  }
  sendJson(res, 500, { error: error instanceof Error ? error.message : 'Internal server error' });
}

export function createApiHandler({ store, adminToken = '', mcpToken = '' }) {
  return async function handleApiRequest(req, res, url, readJsonBody) {
    const pathname = url.pathname;

    if (pathname === '/api/health') {
      if (req.method !== 'GET') {
        res.writeHead(405, { Allow: 'GET' });
        res.end();
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        projectCount: store.list().length,
        authRequired: Boolean(adminToken),
        mcpAuthRequired: Boolean(mcpToken),
      });
      return true;
    }

    if (!checkBearer(req, adminToken)) {
      sendJson(res, 401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
      return true;
    }

    try {
      if (pathname === '/api/projects') {
        if (req.method === 'GET') {
          sendJson(res, 200, { projects: store.list() });
          return true;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req);
          const created = store.create(body);
          sendJson(res, 201, created);
          return true;
        }
        res.writeHead(405, { Allow: 'GET, POST' });
        res.end();
        return true;
      }

      if (pathname.startsWith('/api/projects/')) {
        const rawId = pathname.slice('/api/projects/'.length);
        if (!rawId || rawId.includes('/')) {
          sendJson(res, 404, { error: 'Not found' });
          return true;
        }
        const id = decodeURIComponent(rawId);
        if (req.method === 'GET') {
          const project = store.get(id);
          if (!project) throw new NotFoundError(`Project "${id}" was not found`);
          sendJson(res, 200, project);
          return true;
        }
        if (req.method === 'PUT') {
          const body = await readJsonBody(req);
          const ifMatch = typeof req.headers['if-match'] === 'string'
            ? req.headers['if-match'].replace(/^"|"$/g, '').trim()
            : undefined;
          const updated = store.update(id, body, ifMatch);
          sendJson(res, 200, updated);
          return true;
        }
        if (req.method === 'DELETE') {
          const result = store.remove(id);
          sendJson(res, 200, result);
          return true;
        }
        res.writeHead(405, { Allow: 'GET, PUT, DELETE' });
        res.end();
        return true;
      }

      if (pathname === '/api/export') {
        if (req.method !== 'GET') {
          res.writeHead(405, { Allow: 'GET' });
          res.end();
          return true;
        }
        sendJson(res, 200, store.exportAll(), {
          'Content-Disposition': 'attachment; filename="projects-export.json"',
        });
        return true;
      }

      if (pathname === '/api/import') {
        if (req.method !== 'POST') {
          res.writeHead(405, { Allow: 'POST' });
          res.end();
          return true;
        }
        const body = await readJsonBody(req);
        const list = Array.isArray(body) ? body : body?.projects;
        const mode = Array.isArray(body) ? 'merge' : (body?.mode ?? 'merge');
        const outcome = store.importAll(list, { mode });
        sendJson(res, 200, outcome);
        return true;
      }

      if (pathname === '/api/match') {
        if (req.method !== 'POST') {
          res.writeHead(405, { Allow: 'POST' });
          res.end();
          return true;
        }
        const body = await readJsonBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new ValidationError('Match query must be an object');
        }
        const result = resolveProject(store.list(), body);
        sendJson(res, 200, result);
        return true;
      }
    } catch (error) {
      handleError(res, error);
      return true;
    }

    return false;
  };
}
