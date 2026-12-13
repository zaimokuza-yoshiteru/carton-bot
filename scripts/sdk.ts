import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './release'

// Stage only the executor's runtime and declarations. Never pack the host or user configuration.
const source = join(root, 'executor')
const output = join(root, 'build/sdk')
const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
const zod = lock.packages['node_modules/zod'].version
if (manifest.private !== true || manifest.dependencies.zod !== zod) {
  throw Error('执行器包必须设为 private，Zod 版本需与项目锁文件一致')
}
for (const file of manifest.files) {
  if (!statSync(join(output, file)).isFile()) throw Error('缺少执行器构建产物 ' + file)
}
for (const file of ['package.json', 'README.md']) {
  copyFileSync(join(source, file), join(output, file))
}
mkdirSync(join(root, 'release'), { recursive: true })
