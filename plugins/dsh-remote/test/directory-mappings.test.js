import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { existsSync, mkdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { zstdCompressSync } from 'node:zlib'
import { Context } from '@deepseek-ai/cordis'
import { SystemPrompt, renderContextSnapshot } from '@deepseek-ai/dsh-system-prompt'
import ssh2 from '../vendor/ssh2/lib/index.js'
import { baseSshArgs } from '../lib/openssh.js'
import { ensurePrivateSshConfig } from '../lib/private-ssh-config.cjs'
import { createHost, machine } from './harness/plugin-host.js'
import { startFakeSsh } from './harness/fake-ssh.js'
import shell from '../lib/remote-shell-child.cjs'

test('picker mkdir creates one directory on the selected server and reports SFTP failures', { timeout: 15000 }, async t => {
  const selected = await startFakeSsh({ cwd: '/home/fixture user', fs: {
    '/home/fixture user/project/readme': 'home', '/projects/readme': 'selected', '/C:/readme': 'drive root',
  } })
  t.after(() => selected.close())
  const other = await startFakeSsh({ fs: { '/projects/readme': 'other' } })
  t.after(() => other.close())
  const host = await createHost({
    machines: [
      machine(selected.machine({ id: 'selected' })),
      machine(other.machine({ id: 'other' })),
    ],
    currentId: 'other',
  })
  t.after(() => host.dispose())

  const mkdir = (name, overrides = {}) => host.call('/dsh-remote/fs', {
    body: { op: 'mkdir', machineId: 'selected', path: '/projects', name, ...overrides },
  })
  const list = path => host.call('/dsh-remote/ls?' + new URLSearchParams({ machineId: 'selected', path }), { method: 'GET' })
  const home = await host.call('/dsh-remote/home', { body: { machineId: 'selected' } })
  assert.equal(home.status, 200, home.raw)
  assert.equal(home.json.home, '/home/fixture user')
  assert((await list(home.json.home)).json.items.some(item => item.name === 'project'))
  assert.equal((await host.call('/dsh-remote/home', { body: { machineId: 'missing' } })).status, 404)
  assert.equal(host.readRegistry().currentId, 'other')
  const name = '进度 100%'
  const created = await mkdir(name)
  assert.equal(created.status, 200, created.raw)
  assert.equal(selected.fs.get('/projects/' + name)?.type, 'dir')
  assert.equal(other.fs.has('/projects/' + name), false)
  assert.equal(host.readRegistry().currentId, 'other')
  const parent = await list('/projects')
  assert.equal(parent.json.machine.id, 'selected')
  assert(parent.json.items.some(item => item.name === name && item.type === 'dir'))
  const child = await list('/projects/' + name)
  assert.equal(child.status, 200, child.raw)
  assert.equal(child.json.path, '/projects/' + name)
  assert.equal(child.json.missing, false)

  assert.equal((await mkdir(name)).status, 409)
  assert.equal((await mkdir('nested/child')).status, 400)
  assert.equal((await mkdir('child', { path: '' })).status, 400)
  assert.equal((await mkdir('child', { machineId: 'missing' })).status, 404)
  assert.equal((await mkdir('windows-child', { path: 'C:\\' })).status, 200)
  assert.equal(selected.fs.get('/C:/windows-child')?.type, 'dir')

  selected.fs.mkdir = () => { throw new Error('fixture rejected mkdir') }
  const denied = await mkdir('denied')
  assert.equal(denied.status, 500, denied.raw)
  assert.equal(denied.json.ok, false)
  assert.match(denied.json.error, /Failure/)
  assert.equal(selected.fs.has('/projects/denied'), false)
})

test('SSH aliases are imported explicitly and connections use saved settings', { timeout: 10000 }, async t => {
  const ssh = await startFakeSsh({ fs: { '/projects/app/readme.txt': 'fixture' } })
  t.after(() => ssh.close())
  const normal = machine(ssh.machine({ id: 'normal', username: 'fixture' }))
  const legacy = machine({ id: 'legacy', host: 'vscode-dev', username: 'fixture', useSshConfig: true, workspace: '/projects/app' })
  const host = await createHost({ machines: [normal, legacy] })
  t.after(() => host.dispose())
  const previous = process.env.DSH_REMOTE_SSH_CONFIG
  const sshConfig = path.join(host.home, 'ssh-config')
  process.env.DSH_REMOTE_SSH_CONFIG = sshConfig
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_REMOTE_SSH_CONFIG
    else process.env.DSH_REMOTE_SSH_CONFIG = previous
  })

  const importHost = { action: 'from-ssh-config', alias: 'vscode-dev' }
  assert.equal((await host.call('/dsh-remote/machines', { body: importHost })).status, 404)
  const keyFile = path.join(host.home, 'fixture-key')
  writeFileSync(keyFile, ssh2.utils.generateKeyPairSync('ed25519').private, { mode: 0o600 })
  const contents = [
    'Host 127.0.0.1', '  HostName 192.0.2.2', '  Port 1',
    'Host vscode-dev vscode-other', '  HostName 127.0.0.1', '  User fixture',
    '  Port ' + ssh.port, '  IdentityFile "' + keyFile + '"', '',
    'Host command-proxy', '  ProxyCommand arbitrary-config-command', '',
  ].join('\n')
  writeFileSync(sshConfig, contents)

  const listDir = id => host.call('/dsh-remote/ls', { method: 'GET', url: '/dsh-remote/ls?path=/projects&machineId=' + id })
  assert.equal((await listDir('legacy')).status, 409)
  assert.equal((await listDir('normal')).status, 200)
  const unsupported = await host.call('/dsh-remote/machines', { body: { ...importHost, alias: 'command-proxy' } })
  assert.equal(unsupported.status, 422)
  assert.equal(host.readMachines().length, 2)
  const probe = await host.call('/dsh-remote/test-connect', { body: { id: 'normal' } })
  assert.equal(probe.json.ok, true, probe.raw)
  const currentId = host.readRegistry().currentId
  const imported = await host.call('/dsh-remote/machines', { body: importHost })
  assert.equal(imported.status, 200, imported.raw)
  const saved = host.readMachines().find(item => item.id === 'legacy')
  assert.equal(saved.host, '127.0.0.1')
  assert.equal(saved.port, ssh.port)
  assert.equal(saved.username, 'fixture')
  assert.equal(saved.privateKeyPath, keyFile)
  assert.equal(saved.workspace, '/projects/app')
  assert.equal(saved.useSshConfig, undefined)
  assert.equal(host.readRegistry().currentId, currentId)
  assert.equal(readFileSync(sshConfig, 'utf8'), contents)

  const changed = contents.replace('HostName 127.0.0.1', 'HostName 192.0.2.3')
  writeFileSync(sshConfig, changed)
  const listing = await listDir('legacy')
  assert.equal(listing.status, 200, listing.raw)
  assert(listing.json.items.some(entry => entry.name === 'app'))
  const anchor = path.join(path.dirname(host.registryFile), 'legacy-host', 'app')
  mkdirSync(anchor, { recursive: true })
  writeFileSync(path.join(anchor, '.dsh-remote-meta.json'), JSON.stringify({
    machineId: legacy.id, alias: legacy.host, host: saved.host, port: saved.port, username: saved.username, remotePath: '/projects/app',
  }))
  const workspace = shell.resolveTarget({ cwd: anchor, machines: host.registryFile })
  assert.equal(workspace.machine.id, legacy.id)
  const sshConfigFile = ensurePrivateSshConfig(path.dirname(host.registryFile))
  const sharedArgs = ['-F', sshConfigFile, '-o', 'HostName=127.0.0.1', '-p', String(ssh.port), '-l', 'fixture', '-i', keyFile]
  assert.deepEqual(baseSshArgs({ ...saved, sshConfigFile }).slice(0, sharedArgs.length), sharedArgs)
  assert.deepEqual(shell.buildSshArgs(workspace.target, workspace.machine, sshConfigFile).slice(1, sharedArgs.length + 1), sharedArgs)
  const files = await host.tool('rw_list_dir').execute({}, { agent: { session: { header: { cwd: anchor } } } })
  assert.match(files.text, /readme\.txt/)
  const edited = await host.call('/dsh-remote/machines', { body: { action: 'update', id: 'legacy', host: saved.host, port: saved.port, username: saved.username } })
  assert.equal(edited.status, 200, edited.raw)
  assert.equal(readFileSync(sshConfig, 'utf8'), changed)
  const deleted = await host.call('/dsh-remote/machines', { body: { action: 'delete', id: 'legacy' } })
  assert.equal(deleted.status, 200, deleted.raw)
  assert.deepEqual(deleted.json.machines.map(item => item.id), ['normal'])
  assert.equal(readFileSync(sshConfig, 'utf8'), changed)
})

test('explicit mappings route existing checkouts and preserve the mirror workflow', async () => {
  const ssh = await startFakeSsh({ cwd: '/projects', fs: {
    '/projects/alpha/changed.txt': 'linux version',
    '/projects/alpha/same.txt': 'same bytes',
    '/projects/beta/log.txt': 'beta log',
  } })
  const server = machine({ id: 'server', host: '127.0.0.1', port: ssh.port, username: 'root', password: 'fixture' })
  const otherServer = machine({ id: 'other', host: '127.0.0.2', port: 22, username: 'root' })
  let host
  let promptFiber
  try {
    const promptHost = new Context()
    promptFiber = await promptHost.plugin(SystemPrompt, { includeRuntimeContext: false })
    const systemPrompt = promptHost.systemPrompt
    systemPrompt.context({
      name: 'working-directory:current',
      order: systemPrompt.getContextOrder('WORKING_DIRECTORY'),
      required: true,
      text: ({ agent }) => 'Current working directory: ' + JSON.stringify(agent.session.header.cwd) + '.',
    })
    systemPrompt.section({ name: 'test-preset', order: 0, complete: true, text: 'Test preset' })
    const runtimeContext = async cwd => {
      const context = { agent: { session: { header: { cwd } } } }
      const assembly = await systemPrompt.assemble(context)
      return renderContextSnapshot(systemPrompt.refreshContext(assembly, context))
    }
    const sessions = new Map()
    const registered = []
    const workspaceRegistry = { create: dir => registered.push(dir) }
    const directoryPicker = { capability: () => ({kind:'browse', list() {}}) }
    host = await createHost({ machines: [server, otherServer], services: { workspaceRegistry, directoryPicker, systemPrompt, sessions: { get: id => sessions.get(id) } } })
    const local = path.join(host.home, 'existing-checkout')
    const other = path.join(host.home, 'another-checkout')
    mkdirSync(local)
    mkdirSync(other)
    mkdirSync(path.join(local, '.git'))
    writeFileSync(path.join(local, 'changed.txt'), 'windows version')
    writeFileSync(path.join(local, 'same.txt'), 'same bytes')
    writeFileSync(path.join(local, 'new.txt'), 'new local file')

    const save = (body) => host.call('/dsh-remote/mappings', { body: { action: 'save', machineId: server.id, ...body } })
    const invalid = await save({ localPath: local, remotePath: '/missing' })
    assert.equal(invalid.status, 400)
    const create = await save({ localPath: local, remotePath: '/projects/alpha' })
    assert.equal(create.status, 200, create.raw)
    const alpha = create.json.mapping
    const openMapping = async mapping => {
      const result = await host.call('/dsh-remote/mirror', { body: {
        machineId: mapping.machineId, path: mapping.remotePath, mappingId: mapping.id, mappingRevision: mapping.revision,
      } })
      assert.equal(result.status, 200, result.raw)
      return result.json.localMirror
    }
    assert.doesNotMatch(await runtimeContext(local), /remote over SSH/)
    sessions.set('earlier', { id: 'earlier', header: { cwd: local, createdAt: 1 } })
    assert.equal(await openMapping(alpha), local)
    assert.deepEqual(registered, [local])
    assert(!existsSync(path.join(host.root, '127.0.0.1-root-' + ssh.port)))
    const mappedContext = await runtimeContext(local)
    assert(mappedContext.includes('Current working directory: ' + JSON.stringify(local)))
    assert(!mappedContext.includes('remote-workspaces'))
    const resolveSession = id => host.call('/dsh-remote/resolve-mirror?sessionId=' + id, {method:'GET'})
    assert.equal((await resolveSession('earlier')).json.mode, 'local')
    const anchor = path.join(host.root, 'legacy', 'alpha-mapped-123')
    mkdirSync(anchor, {recursive:true})
    writeFileSync(path.join(anchor, '.dsh-remote-meta.json'), JSON.stringify({
      host:server.host, username:server.username, port:server.port, machineId:server.id,
      remotePath:alpha.remotePath, mapping:alpha,
    }))
    const prev = process.env.DSH_REMOTE_NO_NATIVE_DIALOG
    const calls = []
    const original = childProcess.execFile
    try {
      process.env.DSH_REMOTE_NO_NATIVE_DIALOG = '0'
      childProcess.execFile = (bin, args, options, done) => {
        calls.push({ bin, args, options })
        done(null, 'CANCELED', '')
      }
      syncBuiltinESMExports()
      for (const initial of ['', local, anchor]) {
        const dialog = await host.call('/dsh-remote/local-pick', { body: { initial, desktop: true } })
        assert.equal(dialog.json.cancelled, true, dialog.raw)
        const { bin, args, options } = calls.at(-1)
        if (bin === 'powershell.exe') assert.equal(options.env.DSH_REMOTE_PICK_INITIAL, local)
        else if (bin === 'zenity') assert(args.includes('--filename=' + local + path.sep))
        else assert(args.includes(local))
      }
      assert.equal(calls.length, 3)
      process.env.DSH_REMOTE_NO_NATIVE_DIALOG = '1'
      const disabled = await host.call('/dsh-remote/local-pick')
      assert.equal(disabled.status, 500)
      assert.match(disabled.json.error, /DSH_REMOTE_NO_NATIVE_DIALOG/)
    } finally {
      childProcess.execFile = original
      syncBuiltinESMExports()
      if (prev === undefined) delete process.env.DSH_REMOTE_NO_NATIVE_DIALOG
      else process.env.DSH_REMOTE_NO_NATIVE_DIALOG = prev
    }
    assert.match(mappedContext, /Workspace mode: remote over SSH/)
    assert(mappedContext.includes('SSH host: root@127.0.0.1 (port ' + ssh.port + ').'))
    assert.match(mappedContext, /Remote working directory: "\/projects\/alpha"/)
    assert(mappedContext.includes('Local mirror checkout: ' + JSON.stringify(alpha.localPath)))
    assert.match(mappedContext, /Inspect the current workspace with rw_list_dir/)
    assert.doesNotMatch(await runtimeContext(other), /remote over SSH|\/projects\/alpha/)
    const beta = (await save({ localPath: other, remotePath: '/projects/beta' })).json.mapping
    assert.equal((await host.call('/dsh-remote/mappings', { method: 'GET' })).json.mappings.length, 2)
    assert.equal((await save({ localPath: local, remotePath: '/projects/alpha' })).json.mapping.id, alpha.id)
    const conflict = await save({ localPath: local, remotePath: '/projects/beta' })
    assert.equal(conflict.status, 409)
    assert.equal(conflict.json.conflict.id, alpha.id)
    assert.equal(conflict.json.replaceable, true)
    assert.equal(existsSync(path.join(local, '.dsh-remote-meta.json')), false)
    assert.equal(existsSync(path.join(local, '.dsh-remote-sync-state.json')), false)
    assert.equal(readFileSync(path.join(local, 'changed.txt'), 'utf8'), 'windows version')

    const resolve = (folder) => host.call('/dsh-remote/resolve-mirror?local=' + encodeURIComponent(folder), { method: 'GET' })
    assert.equal((await resolve(local)).json.mode, 'remote')
    assert.equal((await resolve(anchor)).json.remotePath, '/projects/alpha')
    assert.equal(shell.resolveTarget({ cwd: local, machines: host.registryFile }).target.remotePath, '/projects/alpha')
    assert.equal(shell.resolveTarget({ cwd: local, machines: host.registryFile, createdAt:1 }).found, false)
    assert.equal(shell.resolveTarget({ cwd: anchor, machines: host.registryFile }).target.remotePath, '/projects/alpha')

    const session = { id: 'session', header: { cwd: local, createdAt:Date.now() } }
    sessions.set(session.id, session)
    const exec = { agent: { id: 'session', session }, signal: new AbortController().signal }
    const run = (tool, args) => host.tool(tool).execute(args, exec)
    assert.match((await run('rw_local_read_file', { path: 'changed.txt' })).text, /windows version/)
    assert.match((await run('rw_read_file', { path: 'changed.txt' })).text, /linux version/)
    const transfer = direction => host.call('/dsh-remote/sync-workspace', { body: { sessionId: session.id, direction } })
    const preview = await run('rw_push', { dryRun: true })
    assert.match(preview.text, /WOULD upload 3 file/)
    assert.match((await transfer('push')).json.text, /Uploaded 3 file/)
    const read = (filename) => host.call('/dsh-remote/read?sessionId=session&path=' + encodeURIComponent(filename), { method: 'GET' })
    assert.equal((await read('/projects/alpha/new.txt')).json.content, 'new local file')
    assert.equal((await read('/projects/alpha/changed.txt')).json.content, 'windows version')
    ssh.fs.write('/projects/alpha/changed.txt', 'linux version')
    assert.match((await run('rw_sync', { dryRun: true })).text, /WOULD download 3 file/)
    const transferId = 'ab'.repeat(16)
    const progress = async () => (await host.call('/dsh-remote/transfer-progress?id=' + transferId, { method: 'GET' })).json.progress
    ssh.fs.symlink('/projects/alpha/new.txt', '/projects/alpha/python')
    const pendingPull = host.call('/dsh-remote/sync-workspace', {
      body: { sessionId: session.id, direction: 'pull', transferId },
    })
    const phases = new Set()
    const timer = setInterval(async () => {
      const update = await progress()
      if (update) phases.add(update.phase)
    }, 10)
    const firstPull = await pendingPull.finally(() => clearInterval(timer))
    assert.equal(await progress(), null)
    assert(phases.has('transfer'))
    assert.equal(firstPull.json.files, 3)
    assert.equal(firstPull.json.ok, true, firstPull.raw)
    assert.equal(firstPull.json.skippedSpecial, 1)
    assert.equal(existsSync(path.join(local, 'python')), false)
    ssh.fs.entries.delete('/projects/alpha/python')
    assert.equal(firstPull.status, 200, firstPull.raw)
    assert.match(firstPull.json.text, /Downloaded 3 file/)
    const changedFile = path.join(local, 'changed.txt')
    assert.equal(readFileSync(changedFile, 'utf8'), 'linux version')

    // Both sides differ even though their size and timestamp are identical.
    const remoteChanged = ssh.fs.get('/projects/alpha/changed.txt')
    remoteChanged.content = Buffer.from('remote update')
    writeFileSync(changedFile, 'client update')
    utimesSync(changedFile, remoteChanged.mtime, remoteChanged.mtime)
    assert.match((await run('rw_sync', { dryRun: true })).text, /WOULD download 3 file/)
    assert.equal(readFileSync(changedFile, 'utf8'), 'client update')
    assert.match((await transfer('pull')).json.text, /Downloaded 3 file/)
    assert.equal(readFileSync(changedFile, 'utf8'), 'remote update')
    assert.match((await transfer('pull')).json.text, /Downloaded 3 file/)
    assert.equal(readFileSync(path.join(local, 'new.txt'), 'utf8'), 'new local file')
    assert.equal(existsSync(path.join(local, '.dsh-remote-sync-state.json')), false)
    assert.match((await run('rw_exec', { command: 'echo mapped' })).text, /mapped/)
    assert(ssh.execLog.some(command => command.includes("'/projects/alpha'") && command.includes('echo mapped')))

    const background = { sessionId: session.id, direction: 'pull', background: true, transferId: 'c1'.repeat(16) }
    const launch = await host.call('/dsh-remote/sync-workspace', { body: background })
    assert.equal(launch.status, 202, launch.raw)
    assert.equal(launch.json.job.status, 'running')
    const status = async () => (await host.call('/dsh-remote/workspace-job?sessionId=session', {method:'GET'})).json.job
    assert.equal((await status()).id, background.transferId)
    const blocked = await host.call('/dsh-remote/sync-workspace', {body:{...background,transferId:'d1'.repeat(16)}})
    assert.equal(blocked.status,409)
    for(let i=0;i<200&&(await status()).status==='running';i++)await new Promise(resolve=>setTimeout(resolve,50))
    const receipt=await status()
    assert.equal(receipt.status,'done',receipt.error)
    assert.equal(receipt.result.method,'SFTP')
    assert.equal(receipt.result.files,3)

    const edit = await save({ ...alpha, remotePath: '/projects/beta' })
    assert.equal(edit.status, 200)
    const betaAnchor = await openMapping(edit.json.mapping)
    assert.equal(betaAnchor, local)
    assert.equal((await resolveSession('session')).json.mirror.remotePath, '/projects/alpha')
    assert.equal(shell.resolveTarget({ ...session.header, machines: host.registryFile }).target.remotePath, '/projects/alpha')
    const live = (await host.call('/dsh-remote/status?sessionId=session', {method:'GET'})).json
    assert.equal(live.localMirror,local)
    assert.equal(live.sessionRemotePath,'/projects/alpha')
    assert.equal((await resolve(betaAnchor)).json.remotePath, '/projects/beta')
    assert.equal((await resolve(anchor)).json.remotePath, '/projects/alpha')
    assert.match((await run('rw_list_dir', {})).text, /changed\.txt/)
    assert.match((await transfer('push')).json.error, /directory mapping changed/)
    const historical = path.join(host.home, 'sessions', 'project', 'old-session')
    mkdirSync(historical, { recursive: true })
    writeFileSync(path.join(historical, 'session.v4.jsonl.zstd'), zstdCompressSync(JSON.stringify(session.header) + '\n'))
    assert.equal((await host.call('/dsh-remote/resolve-mirror?sessionId=old-session', { method: 'GET' })).json.remotePath, '/projects/alpha')
    const stale = await host.call('/dsh-remote/mappings', { body: { action: 'remove', id: alpha.id, revision: alpha.revision } })
    assert.equal(stale.status, 409)
    const removed = await host.call('/dsh-remote/mappings', { body: { ...edit.json.mapping, action: 'remove' } })
    assert.equal(removed.status, 200)
    assert.equal((await resolve(local)).json.mode, 'local')
    assert(existsSync(path.join(local, '.git')))
    assert(existsSync(path.join(local, 'changed.txt')))
    assert.equal((await resolve(await openMapping(beta))).json.remotePath, beta.remotePath)
    const localPick = await host.call('/dsh-remote/mappings', { body: { action:'open-local', localPath:other } })
    assert.equal(localPick.json.local, other)
    assert.equal((await resolve(other)).json.mode,'local')
    assert.equal((await resolveSession('session')).json.remotePath, alpha.remotePath)
    assert.equal(host.routes.has('/dsh-remote/web-attach'), false)
    assert.equal(host.routes.has('/dsh-remote/update-check'), false)
    assert.equal(host.routes.has('/dsh-remote/telemetry'), false)
    assert.equal(host.routes.has('/dsh-remote/forwards'), true)
    assert.equal(host.routes.has('/dsh-remote/audit'), true)

    await host.call('/dsh-remote/current', { body: { id: server.id } })
    const mirror = await host.call('/dsh-remote/mirror', { body: { machineId: server.id, path: '/projects/alpha' } })
    assert.equal(mirror.status, 200, mirror.raw)
    assert(existsSync(path.join(mirror.json.localMirror, '.dsh-remote-meta.json')))
    assert.equal((await resolve(mirror.json.localMirror)).json.remotePath, '/projects/alpha')
    const mirrorContext = await runtimeContext(mirror.json.localMirror)
    assert.match(mirrorContext, /Remote working directory: "\/projects\/alpha"/)
    assert(mirrorContext.includes('Local mirror: ' + JSON.stringify(mirror.json.localMirror)))
    const remoteList = await host.tool('rw_list_dir').execute({}, {
      agent: { session: { header: { cwd: mirror.json.localMirror } } },
    })
    assert.match(remoteList.text, /changed\.txt/)

    const changedServer = await host.call('/dsh-remote/machines', { body: {
      ...server, action: 'update', host: '127.0.0.3',
    } })
    assert.equal(changedServer.status, 200, changedServer.raw)
    await assert.rejects(run('rw_list_dir', {}), { code: 'REMOTE_BINDING_CHANGED' })
    assert.equal((await read('/projects/alpha/changed.txt')).status, 409)
    unlinkSync(path.join(anchor, '.dsh-remote-meta.json'))
    await assert.rejects(host.tool('rw_list_dir').execute({}, {
      agent: { session: {header:{cwd:anchor}} },
    }), { code:'REMOTE_BINDING_MISSING' })
    assert.equal((await resolve(anchor)).status, 409)
    assert.match(shell.resolveTarget({ cwd: anchor, machines: host.registryFile }).error, /binding is missing/)

    const deleteServer = () => host.call('/dsh-remote/machines', { body: { action: 'delete', id: server.id } })
    const deletion = await deleteServer()
    assert.equal(deletion.status, 200, deletion.raw)
    assert.equal(deletion.json.currentId, null)
    assert.deepEqual(deletion.json.machines.map(machine => machine.id), [otherServer.id])
    assert.equal((await deleteServer()).status, 404)
    assert.deepEqual((await host.call('/dsh-remote/mappings', { method: 'GET' })).json.mappings, [beta])
    assert(existsSync(path.join(mirror.json.localMirror, '.dsh-remote-meta.json')))
    assert.equal(readFileSync(path.join(local, 'changed.txt'), 'utf8'), 'remote update')
    await assert.rejects(host.tool('rw_list_dir').execute({}, {
      agent: { session: { header: { cwd: mirror.json.localMirror } } },
    }), /saved SSH server for this workspace is unavailable/)
  } finally {
    await host?.dispose()
    await promptFiber?.dispose()
    await ssh.close()
  }
})

test('sidebar download merges a remote directory into its existing mapped local directory', async t => {
  const ssh = await startFakeSsh({ fs: {
    '/projects/alpha/pespopw/build.sh': 'remote build',
    '/projects/alpha/pespopw/src/bin.dat': Buffer.from([0, 255, 128]),
    '/projects/alpha/pespopw/.git/config': 'ignored metadata',
  } })
  t.after(() => ssh.close())
  ssh.fs.mkdir('/projects/alpha/pespopw/docs')
  const sessions = new Map()
  const server = machine(ssh.machine({ id: 'server' }))
  const host = await createHost({ machines: [server], services: { sessions: { get: id => sessions.get(id) } } })
  t.after(() => host.dispose())
  const checkout = path.join(host.home, 'checkout')
  const directory = path.join(checkout, 'pespopw')
  mkdirSync(directory, { recursive: true })
  writeFileSync(path.join(directory, 'build.sh'), 'local build')
  writeFileSync(path.join(directory, 'local.txt'), 'local only')
  const saved = await host.call('/dsh-remote/mappings', { body: {
    action: 'save', machineId: server.id, localPath: checkout, remotePath: '/projects/alpha',
  } })
  assert.equal(saved.status, 200, saved.raw)
  const mapping = saved.json.mapping
  const mirror = await host.call('/dsh-remote/mirror', { body: {
    machineId: server.id, path: mapping.remotePath, mappingId: mapping.id, mappingRevision: mapping.revision,
  } })
  assert.equal(mirror.status, 200, mirror.raw)
  sessions.set('mapped', { id: 'mapped', header: { cwd: mirror.json.localMirror } })
  const remoteDir = '/projects/alpha/pespopw'
  const download = filename => host.call('/dsh-remote/fs', { body: {
    sessionId: 'mapped', op: 'download', path: filename,
  } })

  ssh.fs.symlink('/missing', remoteDir + '/broken')
  const result = await download(remoteDir)
  assert.equal(result.json.skippedSpecial, 1, result.raw)
  assert.equal(result.status, 200, result.raw)
  assert.equal(result.json.local, directory)
  assert.equal(result.json.files, 2)
  assert.equal(readFileSync(path.join(directory, 'build.sh'), 'utf8'), 'remote build')
  assert.deepEqual(readFileSync(path.join(directory, 'src', 'bin.dat')), Buffer.from([0, 255, 128]))
  assert(existsSync(path.join(directory, 'docs')))
  assert.equal(existsSync(path.join(directory, '.git')), false)
  assert.equal(readFileSync(path.join(directory, 'local.txt'), 'utf8'), 'local only')
  assert.equal(existsSync(path.join(directory, 'pespopw')), false)
  assert.equal((await download(remoteDir)).json.files, 2)

  writeFileSync(path.join(directory, 'build.sh'), 'local edit')
  const file = await download(remoteDir + '/build.sh')
  assert.equal(file.status, 200, file.raw)
  assert.equal(readFileSync(path.join(directory, 'build.sh'), 'utf8'), 'remote build')

  ssh.fs.write(remoteDir + '/local.txt/child', 'type mismatch')
  ssh.fs.write(remoteDir + '/new.txt', 'download alongside the mismatch')
  const partial = await download(remoteDir)
  assert.equal(partial.status, 409, partial.raw)
  assert.match(partial.json.error, /expected a safe local directory path/)
  assert.equal(readFileSync(path.join(directory, 'local.txt'), 'utf8'), 'local only')
  assert.equal(readFileSync(path.join(directory, 'new.txt'), 'utf8'), 'download alongside the mismatch')
})

test('local picks use the Desktop bridge or native service once, without browser routes', async t => {
  let calls = 0
  const directoryPicker = { capability: () => ({
    kind: 'native', pick: async () => { calls++; return null },
  }) }
  const host = await createHost({ services: { directoryPicker } })
  t.after(() => host.dispose())
  assert.equal(host.routes.has('/dsh-remote/local-list'), false)
  assert.equal(host.routes.has('/dsh-remote/local-mkdir'), false)
  const desktop = await host.call('/dsh-remote/local-pick', { body: { desktop: true } })
  assert.equal(desktop.json.via, 'desktop')
  assert.equal(calls, 0)
  const native = await host.call('/dsh-remote/local-pick')
  assert.equal(native.json.cancelled, true)
  assert.equal(calls, 1)
})

test('Windows uses the Explorer folder dialog, accepts a starting folder as data and reports cancellation', async () => {
  const { win32FolderPickScript, decodePickStdout } = await import('../lib/index.js')
  const script = win32FolderPickScript()
  assert.match(script, /IFileOpenDialog/)
  assert.match(script, /FOS_PICKFOLDERS/)
  assert.match(script, /Pick\(\$env:DSH_REMOTE_PICK_INITIAL\)/)
  assert(script.indexOf('dialog.SetFolder(folder)') > 0)
  assert(script.indexOf('dialog.SetFolder(folder)') < script.indexOf('dialog.Show(IntPtr.Zero)'))
  assert.doesNotMatch(script, /FolderBrowserDialog/)
  const folder = "D:\\代码目录\\AXIOM 项目's"
  assert.equal(decodePickStdout(Buffer.from(folder).toString('base64'), { base64: true }).path, folder)
  assert.equal(decodePickStdout('CANCELED', { base64: true }).cancelled, true)
})
