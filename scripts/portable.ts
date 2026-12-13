import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { licenses, root, runtimeFiles, writePublicTeam } from './release'

if (process.platform !== 'win32') throw Error('请在 Windows 构建免安装目录')
const dist = join(root, 'node_modules/electron/dist')
if (!existsSync(join(dist, 'electron.exe'))) throw Error('请先运行 node node_modules/electron/install.js')
const out = join(root, 'release/CartonBot')
if (existsSync(out)) throw Error('请先移走 release/CartonBot，避免打包旧版或私有文件')
const app = join(out, 'resources/app')
const files = [
  ...runtimeFiles(),
  'package.json',
  'desktop/icons/carton.ico',
  'build/desktop/main.js',
  'build/desktop/preload.js',
  'build/desktop/agents.js'
]
mkdirSync(app, { recursive: true })
for (const file of readdirSync(dist)) {
  if (file !== 'resources') {
    cpSync(join(dist, file), join(out, file === 'electron.exe' ? 'Carton Bot.exe' : file), {
      recursive: true
    })
  }
}
for (const file of files) cpSync(join(root, file), join(app, file))
writePublicTeam(app)
for (const dependency of licenses) {
  cpSync(join(root, 'node_modules', dependency, 'LICENSE'), join(out, 'licenses', dependency + '.txt'))
}
// Stamp only the newly copied executable, before signing the portable package.
const powershell = join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe')
execFileSync(
  powershell,
  [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    "$ErrorActionPreference = 'Stop'; Add-Type -Path './scripts/windows-icon.cs'; " +
      "[CartonIcon]::Apply((Resolve-Path -LiteralPath './release/CartonBot/Carton Bot.exe').Path, (Resolve-Path -LiteralPath './desktop/icons/carton.ico').Path)"
  ],
  { cwd: root, stdio: 'inherit' }
)
console.log(join(out, 'Carton Bot.exe'))
