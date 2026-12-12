import { readFileSync } from 'node:fs'
import { parseRegistry } from './monitor.mjs'
const path=process.argv[2] ?? process.env.CARTON_REGISTRY ?? new URL('../integrations/registry.json',import.meta.url)
try {
  const registry=parseRegistry(JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')))
  console.log('注册表有效 · '+registry.sources.size+' 个来源 · '+registry.tools.length+' 个工具 · '+registry.operations.size+' 个操作')
  for (const tool of registry.tools) console.log(tool.role+' / '+tool.name+' · '+tool.actions.length+' · 例如 '+tool.id+'.'+tool.actions[0][0])
} catch(error) {
  console.error(error instanceof SyntaxError?'注册表不是有效的 JSON':error.message)
  process.exitCode=1
}
