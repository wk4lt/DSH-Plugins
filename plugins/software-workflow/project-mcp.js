import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isIP } from 'node:net';
import { z } from 'zod';

const path = '/api/dsh-software-workflow/project-mcp';
const tools = ['resolve_project', 'list_projects', 'get_project_doc'];
const defaults = { enabled: false, protocol: 'http', host: '', port: 3900, token: '' };
const schema = z.object({
  enabled: z.boolean(), protocol: z.enum(['http', 'https']),
  host: z.string().trim().toLowerCase().max(253).refine(host => !host || isIP(host) ||
    host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))),
  port: z.number().int().min(1).max(65535),
  token: z.string().trim().max(4096).regex(/^[!-~]*$/),
}).strict();

function endpoint({protocol, host, port}) {
  if (!host) return '';
  const name = isIP(host) === 6 ? '[' + host + ']' : host;
  return new URL(protocol + '://' + name + ':' + port + '/mcp').href;
}

function headers(config) {
  return config.token ? { Authorization: 'Bearer ' + config.token } : {};
}

export function mergeProjectMcp(shared, config) {
  if (!config.enabled) return shared;
  return [...shared.filter(item => item.serverName !== 'project-config'), {
    serverName: 'project-config', transport: 'streamable-http', url: endpoint(config),
    headers: headers(config), resources: false,
    tools: tools.map(name => 'mcp__project-config__' + name),
  }];
}

async function probe(config) {
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const client = new Client({ name: 'workflow-settings', version: '1.1.0' });
  const deadline = AbortSignal.timeout(8000);
  let denied = false;
  const transport = new StreamableHTTPClientTransport(new URL(endpoint(config)), {
    requestInit: { headers: headers(config) },
    async fetch(url, init) {
      const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
      const response = await fetch(url, { ...init, signal, redirect: 'error' });
      if ([401, 403].includes(response.status)) denied = true;
      return response;
    },
  });
  const abort = () => { void client.close().catch(() => {}); };
  deadline.addEventListener('abort', abort);
  try {
    await client.connect(transport);
    const result = await client.listTools();
    const missing = tools.filter(name => !result.tools.some(t => t.name === name));
    if (missing.length) return { error: '服务缺少项目工具：' + missing.join('、') };
    return { tools };
  } catch {
    return { error: denied ? '认证失败，请检查 MCP Token。' : deadline.aborted
      ? '连接超时，请检查网络和端口。' : '连接失败，请检查地址、协议及配置中心是否正在运行。' };
  } finally {
    deadline.removeEventListener('abort', abort);
    await client.close().catch(() => {});
  }
}

export async function projectSettings(ctx, shared, home = process.env.DSH_HOME || join(homedir(), '.dsh'), observe = () => {}) {
  const file = join(home, 'software-workflow', 'project-mcp.json');
  let saved = defaults;
  try {
    const data = schema.parse(JSON.parse(await readFile(file, 'utf8')));
    if (!endpoint(data) && data.enabled) throw new Error();
    saved = data;
  } catch (error) {
    if (error.code !== 'ENOENT') ctx.logger.warn('Workflow MCP settings unreadable. Using profile configuration.');
  }
  const initial = saved;
  const update = () => observe(saved.enabled ? {url:endpoint(saved), token:saved.token} : null); update();
  function view() {
    const { token, ...fields } = saved;
    return { ...fields, hasToken: !!token, yaml: shared.some(s => s.serverName === 'project-config'),
      restart: saved.enabled !== initial.enabled || (saved.enabled &&
        (endpoint(saved) !== endpoint(initial) || token !== initial.token)) };
  }
  const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  async function handle(request, test) {
    if (request.method === 'GET') return reply(view());
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
      return reply({ error: '需要 JSON 格式。' }, 415);
    const raw = await request.text();
    if (raw.length > 8192) return reply({error:'配置内容过长。'}, 413);
    let config;
    try {
      const input = JSON.parse(raw);
      const keep = input.token === null;
      config = schema.parse({ ...input, token: keep ? '' : input.token });
      const url = endpoint(config);
      if (!url && (test || config.enabled || config.token)) throw new Error();
      // A stored credential is never forwarded to a changed endpoint.
      if (keep && saved.token) {
        if (url !== endpoint(saved)) return reply({error:'地址已变化，请重新输入或清除 Token。'}, 400);
        config.token = saved.token;
      }
    } catch {
      return reply({error:'请检查 IP 或域名、端口（1–65535）和 Token。地址无需填写协议或路径。'}, 400);
    }
    if (test) {
      const result = await probe(config);
      return reply(result, result.error ? 502 : 200);
    }
    const tmp = file + '.' + randomUUID();
    try {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(tmp, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
      await rename(tmp, file);
      saved = config; update();
      return reply(view());
    } catch {
      await rm(tmp, {force:true}).catch(() => {});
      return reply({error:'无法保存，请检查 DSH 配置目录的写入权限。'}, 500);
    }
  }
  ctx.inject(['connection'], scope => {
    for (const test of [false, true]) scope.effect(() => scope.connection.fetch.register({
      path: path + (test ? '/test' : ''), methods: test ? ['POST'] : ['GET','POST'],
      requestBody: 'buffered', fetch: request => handle(request, test),
    }));
  });
  return mergeProjectMcp(shared, initial);
}
