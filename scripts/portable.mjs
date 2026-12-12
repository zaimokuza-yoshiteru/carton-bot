import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join, basename } from 'node:path'

if (process.platform !== 'win32') throw Error('请在 Windows 构建免安装目录')
const dist = 'node_modules/electron/dist'
if (!existsSync(join(dist, 'electron.exe'))) throw Error('请先运行 node node_modules/electron/install.js')
const out = 'release/CartonBot'
const app = join(out, 'resources/app')
mkdirSync(app, { recursive: true })
for (const file of readdirSync(dist)) {
  if (file !== 'resources') {
    cpSync(join(dist, file), join(out, file === 'electron.exe' ? 'Carton Bot.exe' : file), { recursive: true })
  }
}
for (const file of ['package.json', 'build/desktop', 'build/src/core', 'dist/index.html']) {
  cpSync(file, join(app, file), { recursive: true })
}
for (const dependency of ['react', 'react-dom', 'scheduler', 'lucide-react']) {
  cpSync(join('node_modules', dependency, 'LICENSE'), join(out, 'licenses', basename(dependency) + '.txt'))
}
console.log(join(out, 'Carton Bot.exe'))
