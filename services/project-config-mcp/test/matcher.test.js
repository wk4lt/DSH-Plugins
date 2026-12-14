import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeHost, normalizeMatchPath, parseRemoteShorthand, resolveProject } from '../lib/matcher.js';

const projects = [
  {
    id: 'monorepo',
    name: 'Monorepo Root',
    summary: 'Root workspace',
    matchers: {
      remotePaths: [{ host: 'dev-01', pathPrefix: '/srv/work/mono' }],
      localPaths: ['D:\\Work\\Mono'],
      repoNames: ['mono'],
    },
    profile: { stack: 'Node', environment: '', layout: [], conventions: [], forbiddenPaths: [] },
    commands: [{ key: 'all-test', category: 'test', command: 'pnpm test', description: 'All' }],
    stages: {},
    docs: [],
  },
  {
    id: 'mono-auth',
    name: 'Mono Auth Service',
    summary: 'Nested service inside monorepo',
    matchers: {
      remotePaths: [
        { host: 'dev-01', pathPrefix: '/srv/work/mono/services/auth' },
        { pathPrefix: '/opt/fallback/auth' },
      ],
      localPaths: ['D:/Work/Mono/services/auth'],
      repoNames: ['auth'],
    },
    profile: {
      stack: 'Go 1.23',
      environment: 'Redis required',
      layout: [{ path: 'cmd/auth', description: 'Entrypoint' }],
      conventions: ['No panics'],
      forbiddenPaths: ['vendor/**'],
    },
    commands: [
      { key: 'build', category: 'build', command: 'go build ./...', description: 'Build', stages: ['develop', 'debug'] },
      { key: 'test', category: 'test', command: 'go test ./...', description: 'Test', stages: ['develop', 'test', 'debug'] },
      { key: 'logs', category: 'logs', command: 'tail -n 100 auth.log', description: 'Logs', stages: ['debug'] },
      { key: 'info', category: 'custom', command: 'go env', description: 'Env info' },
    ],
    stages: {
      design: 'Verify token claims',
      test: 'Run auth integration suite',
    },
    docs: [
      { slug: 'jwt', title: 'JWT Spec', summary: 'Claim layout', content: '# Very long doc body' },
    ],
  },
  {
    id: 'billing-a',
    name: 'Billing A',
    summary: '',
    matchers: { remotePaths: [], localPaths: [], repoNames: ['billing'] },
    profile: { stack: 'Python', environment: '', layout: [], conventions: [], forbiddenPaths: [] },
    commands: [],
    stages: {},
    docs: [],
  },
  {
    id: 'billing-b',
    name: 'Billing B',
    summary: '',
    matchers: { remotePaths: [], localPaths: [], repoNames: ['billing'] },
    profile: { stack: 'Rust', environment: '', layout: [], conventions: [], forbiddenPaths: [] },
    commands: [],
    stages: {},
    docs: [],
  },
];

test('normalizers handle SSH host forms, Windows/SFTP/UNC paths, and remote shorthands', () => {
  assert.equal(normalizeHost('root@DEV-01:22'), 'dev-01');
  assert.equal(normalizeHost('ssh://deploy@10.0.0.8:2222/srv/app'), '10.0.0.8');
  assert.equal(normalizeMatchPath('/D:\\Projects\\Demo\\').path, 'd:/projects/demo');
  assert.equal(normalizeMatchPath('\\\\Server\\Share\\Repo\\').path, '//server/share/repo');
  assert.deepEqual(parseRemoteShorthand('dev@build-box:/srv/work/repo'), {
    sshHost: 'build-box',
    remotePath: '/srv/work/repo',
  });
  assert.equal(parseRemoteShorthand('D:/Projects/demo'), null);
  assert.equal(parseRemoteShorthand('http://127.0.0.1:3900/mcp'), null);
});

test('longest path prefix wins and prevents partial segment collisions', () => {
  const nestedRemote = resolveProject(projects, {
    sshHost: 'ubuntu@dev-01:22',
    remotePath: '/srv/work/mono/services/auth/internal',
    stage: 'wk4lt-workflow-test',
  });
  assert.equal(nestedRemote.status, 'matched');
  assert.equal(nestedRemote.matchedBy.kind, 'remotePath+host');
  assert.equal(nestedRemote.project.id, 'mono-auth');
  assert.deepEqual(nestedRemote.project.commands.map(c => c.key), ['test', 'info']);
  assert.equal(nestedRemote.project.stageGuidance, 'Run auth integration suite');
  assert.deepEqual(nestedRemote.project.docs, [{ slug: 'jwt', title: 'JWT Spec', summary: 'Claim layout' }]);

  const nestedLocal = resolveProject(projects, {
    workspace: 'd:\\work\\mono\\services\\auth\\cmd',
    stage: 'Debug',
  });
  assert.equal(nestedLocal.status, 'matched');
  assert.equal(nestedLocal.matchedBy.kind, 'localPath');
  assert.equal(nestedLocal.project.id, 'mono-auth');
  assert.deepEqual(nestedLocal.project.commands.map(c => c.key), ['build', 'test', 'logs', 'info']);

  // Must not match /srv/work/mono for /srv/work/monorepo-extra
  const nonPrefix = resolveProject(projects, {
    sshHost: 'dev-01',
    remotePath: '/srv/work/monorepo-extra',
  });
  assert.equal(nonPrefix.status, 'not_found');
});

test('host+path outranks hostless remotePath and repoName; ties report ambiguous; projectId resolves cleanly', () => {
  const hostless = resolveProject(projects, { remotePath: '/opt/fallback/auth/pkg' });
  assert.equal(hostless.status, 'matched');
  assert.equal(hostless.matchedBy.kind, 'remotePath');
  assert.equal(hostless.project.id, 'mono-auth');

  const ambiguous = resolveProject(projects, { workspace: '/tmp/checkouts/billing' });
  assert.equal(ambiguous.status, 'ambiguous');
  assert.deepEqual(ambiguous.candidates.map(c => c.id), ['billing-a', 'billing-b']);

  const disambiguated = resolveProject(projects, { projectId: 'billing-b' });
  assert.equal(disambiguated.status, 'matched');
  assert.equal(disambiguated.matchedBy.kind, 'projectId');
  assert.equal(disambiguated.project.id, 'billing-b');
});
