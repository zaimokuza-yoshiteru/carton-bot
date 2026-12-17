import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { licenses, registry, root, runtimeFiles, sha256, writePublicTeam } from './release'

const name = process.argv[2] ?? 'CartonBot-pilot'
if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/.test(name)) throw Error('请使用字母、数字、下划线或连字符命名')
const output = join(root, 'release', name + '.zip')
if (existsSync(output) || existsSync(output + '.sha256'))
  throw Error('文件已存在，请使用 node build/scripts/pilot.js CartonBot-pilot-next 指定新名称')
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const marker = '<!-- source guide -->'
if (!read('README.md').includes(marker)) throw Error('README 缺少试运行说明边界')
const files = [
  ...runtimeFiles(),
  'dist/demo.html',
  'integrations/tool.example.json',
  'integrations/client.ts',
  'integrations/trigger.ts',
  'integrations/automation.example.ts',
  'build/integrations/trigger.js',
  'build/integrations/automation.example.js',
  'docs/automation.md',
  'docs/collection.md',
  'docs/collection.png',
  'docs/examples.md',
  'docs/demo.png',
  'docs/history.png',
  'docs/usage.png',
  'docs/automation.png',
  'integrations/collector.example.ts',
  'integrations/smoke.ts',
  'build/integrations/client.js',
  'build/integrations/collector.example.js',
  'build/integrations/smoke.js',
  'executor/README.md',
  'src/core/activity.ts',
  'docs/desktop-workspace.png',
  'docs/desktop-workspace-dark.png',
  'docs/desktop-companion.png',
  'docs/desktop-recent.png',
  'docs/desktop.md',
  'docs/desktop-agents.md',
  'docs/integration.md',
  'docs/events.md',
  'docs/limits.md',
  'docs/workspace.md',
  'docs/model.md',
  'docs/pilot-mono.png',
  'docs/pilot-settings.png',
  'docs/pilot-live.png',
  'docs/chat-home.png',
  'build/scripts/load-test.js',
  'build/tests/monitor.test.js'
]
execFileSync(process.execPath, ['build/local/check.js', registry], { cwd: root, stdio: 'inherit' })
mkdirSync(join(root, 'release'), { recursive: true })
const stage = mkdtempSync(join(root, 'build', 'pilot-'))
const entries = ['README.md', writePublicTeam(stage)]
const quickStart = read('README.md')
  .split(marker)[0]
  .replace(/<!-- source build -->[\s\S]*?<!-- end build -->\n/, '')
writeFileSync(join(stage, 'README.md'), quickStart.trimEnd() + '\n')
function include(source: string, destination = source) {
  const target = join(stage, destination)
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(join(root, source), target)
  entries.push(destination)
}
for (const path of files) include(path)
for (const pkg of licenses) include('node_modules/' + pkg + '/LICENSE', 'notices/' + pkg + '.txt')
for (const path of entries.filter((entry) => entry.endsWith('.md'))) {
  const doc = readFileSync(join(stage, path), 'utf8')
  for (const [, link] of doc.matchAll(/\]\(([^)]+)\)/g)) {
    if (!/^https?:/.test(link) && !existsSync(join(stage, dirname(path), link.split('#')[0])))
      throw Error('找不到文档引用 ' + link)
  }
}
if (process.platform === 'win32') {
  execFileSync('tar.exe', ['-a', '-cf', output, ...entries], { cwd: stage })
} else {
  execFileSync('zip', ['-q', output, ...entries], { cwd: stage })
}
const hash = sha256(readFileSync(output))
writeFileSync(output + '.sha256', hash + '  ' + name + '.zip\n', { flag: 'wx' })
console.log(output + ' · ' + entries.length + ' 个文件\nSHA-256 ' + hash)
