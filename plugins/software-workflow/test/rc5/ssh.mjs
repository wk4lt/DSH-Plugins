import { createServer } from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { writeFileSync as write, mkdirSync } from 'node:fs'
import { userInfo } from 'node:os'
const root = process.env.LAB,
  remotePath = root + '/remote',
  home = process.env.DSH_HOME + '/remote-workspaces',
  mirror = home + '/lab/probe',
  host = '127.0.0.1',
  username = userInfo().username
export async function startSSH() {
  const temp = createServer().listen(0, host)
  await once(temp, 'listening')
  const { port } = temp.address()
  await new Promise((resolve) => temp.close(resolve))
  const config = root + '/sshd_config'
  write(
    config,
    [
      'Port ' + port,
      'ListenAddress ' + host,
      'HostKey ' + root + '/host',
      'PidFile ' + root + '/sshd.pid',
      'AuthorizedKeysFile ' + root + '/key.pub',
      'AuthenticationMethods publickey',
      'PasswordAuthentication no',
      'AllowUsers ' + username,
      'DisableForwarding yes',
      'PermitTTY no',
      'Subsystem sftp internal-sftp',
      'UsePAM no',
    ].join('\n') + '\n',
  )
  const child = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', config], { stdio: ['ignore', 'ignore', 'pipe'] })
  child.stderr.on('data', (d) => {
    if (/error|failed|denied|missing/i.test(d.toString())) console.log(String(d))
  })
  process.on('exit', () => child.kill())
  await Promise.race([
    once(child.stderr, 'data'),
    once(child, 'exit').then(() => {
      throw Error('sshd failed')
    }),
  ])
  write(
    root + '/known_hosts',
    '[' + host + ']:' + port + ' ' + (await import('node:fs')).readFileSync(root + '/host.pub'),
  )
  execFileSync(
    'ssh',
    [
      '-F',
      '/dev/null',
      '-p',
      String(port),
      '-o',
      'IdentitiesOnly=yes',
      '-o',
      'UserKnownHostsFile=' + root + '/known_hosts',
      '-i',
      root + '/key',
      username + '@' + host,
      'pwd',
    ],
    { timeout: 5000 },
  )
  mkdirSync(mirror + '/work', { recursive: true })
  const entry = { host, port, username, id: 'machine', privateKeyPath: root + '/key' }
  write(home + '/machines.json', JSON.stringify({ list: [entry], currentId: null }))
  write(
    mirror + '/.dsh-remote-meta.json',
    JSON.stringify({ host, port, username, machineId: entry.id, remotePath }),
  )
  write(mirror + '/AGENTS.md', 'LAB_MIRROR_INSTRUCTIONS')
  write(remotePath + '/probe.txt', 'REMOTE_SENTINEL_TEST')
  write(remotePath + '/AGENTS.md', 'REMOTE_PROJECT_TEST')
  return { mirror, remotePath }
}
