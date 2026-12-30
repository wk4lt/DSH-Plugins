// Run from any directory. npm writes to a staging folder, never into plugins/ or downloads/.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const output = join(root, 'dist')
const plugins = new Map([
  ['dsh-remote', ['vendor/ssh2/lib/index.js', 'vendor/ssh2/lib/protocol/keyParser.js']],
  ['software-workflow', ['locale/zh.json', 'locale/en.json', 'training.js', 'training-session.mjs']],
])

function pack(folder, stage) {
  const cwd = join(root, 'plugins', folder)
  const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
  const patch = pkg.dsh?.bundle?.patch
  if (!pkg.name || !pkg.version || !patch || !pkg.dsh.client || !pkg.files?.length)
    throw Error(folder + ' 缺少插件名称、版本、DSH 配置或 files 清单')

  // On Windows npm.cmd needs cmd.exe. All arguments are fixed except the
  // generated ASCII staging directory. No repository or user path enters cmd.
  const args = ['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', '../../dist/' + basename(stage)]
  const win = process.platform === 'win32'
  const json = execFileSync(win ? 'cmd.exe' : 'npm',
    win ? ['/d', '/c', 'npm.cmd', ...args] : args,
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  const [result] = JSON.parse(json)
  if (result.name !== pkg.name || result.version !== pkg.version ||
      basename(result.filename) !== result.filename || !result.filename.endsWith('.tgz'))
    throw Error(folder + ' 的打包结果与 package.json 不匹配')

  const paths = new Set(result.files.map(file => file.path))
  const required = ['package.json', patch, pkg.exports?.['.'] ?? pkg.main,
    pkg.exports?.['./client'], ...plugins.get(folder)]
  for (const file of required) {
    if (!file || !paths.has(file.replace(/^\.\//, '')))
      throw Error(folder + ' 缺少运行文件 ' + (file || '入口') + '，请检查 package.json 的 files 和 exports')
  }
  return result.filename
}

function main() {
  const args = process.argv.slice(2)
  const selected = args.length ? new Set(args) : plugins.keys()
  for (const name of args) {
    if (!plugins.has(name)) throw Error('可选插件目录名为 ' + [...plugins.keys()].join('、'))
  }
  mkdirSync(output, { recursive: true })
  const stage = mkdtempSync(join(output, '.pack-'))
  try {
    const names = Array.from(selected, name => pack(name, stage))
    for (const name of names) {
      const dest = join(output, name)
      renameSync(join(stage, name), dest)
      console.log(dest)
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

try {
  main()
} catch (error) {
  console.error('打包失败。', error.message)
  process.exitCode = 1
}
