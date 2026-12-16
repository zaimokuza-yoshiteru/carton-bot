import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const root = join(__dirname, '../..')
export const licenses = ['react', 'react-dom', 'scheduler', 'lucide-react']
export const registry = 'integrations/registry.json'
export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

// A source checkout can contain arbitrary team modules. Never copy any of them into a public build.
export function writePublicTeam(destination: string) {
  const entry = 'build/team/index.js'
  mkdirSync(join(destination, 'build/team'), { recursive: true })
  writeFileSync(join(destination, entry), "exports.team = { levels: ['read'] }\n", { flag: 'wx' })
  return entry
}

// Both packages distribute only reviewed files, never a private registry or a whole build tree.
export function runtimeFiles() {
  const sampleHash = '7ef937cf40a183f4eabd41d7c7567b3b99ebbb520394119f40d8808e31677391'
  const sample = readFileSync(join(root, registry), 'utf8').replaceAll('\r', '')
  if (sha256(sample) !== sampleHash)
    throw Error('默认注册表已修改。请检查是否有自定义配置，并恢复公开样例后打包。')
  const modules = [
    'local/check',
    'local/registry',
    'local/journal',
    'local/ledger',
    'local/history',
    'src/core/history',
    'src/core/diagnosis',
    'workspace/diagnostics',
    'examples/archive',
    'local/monitor',
    'local/server',
    'executor/index',
    'executor/definitions',
    'executor/display',
    'executor/errors',
    'executor/store',
    'workspace/start',
    'workspace/automation',
    'workspace/automation-groups',
    'workspace/automation-store',
    'workspace/demo-automation',
    'examples/index',
    'examples/inquiries',
    'examples/diagnostic',
    'examples/release',
    'workspace/assistant',
    'workspace/planner',
    'workspace/tools',
    'workspace/team',
    'workspace/settings',
    'workspace/command-model',
    'workspace/contracts',
    'src/locales/en/service',
    'src/locales/zh/service',
    'src/i18n',
    'src/locales/zh/core',
    'src/locales/en/core',
    'src/locales/zh/examples',
    'src/locales/en/examples',
    'src/core/activity',
    'src/core/automation',
    'src/core/usage-report',
    'src/simulator/connectors',
    'src/simulator/examples',
    'src/core/focus',
    'src/core/catalog',
    'src/core/health',
    'src/core/playback',
    'src/core/runtime',
    'src/simulator/scenarios',
    'src/core/traffic',
    'src/simulator/workflows'
  ]
  // zod 4 ships both ESM and CJS. Only include the CJS implementation used by the runtime.
  const zod = ['LICENSE', 'package.json', 'index.cjs']
  for (const directory of ['v4/classic', 'v4/core', 'v4/locales']) {
    for (const file of readdirSync(join(root, 'node_modules/zod', directory))) {
      if (file.endsWith('.cjs')) zod.push(directory + '/' + file)
    }
  }
  return [
    registry,
    'dist/index.html',
    ...modules.map((path) => 'build/' + path + '.js'),
    ...zod.map((path) => 'node_modules/zod/' + path)
  ]
}

export const desktopFiles = [
  'build/desktop/main.js',
  'build/desktop/preload.js',
  'build/desktop/agents.js',
  'build/desktop/host.js',
  'build/desktop/alerts.js',
  'build/desktop/preferences.js',
  'build/src/core/desktop.js',
  'build/src/locales/en/desktop.js',
  'build/src/locales/zh/desktop.js'
]
