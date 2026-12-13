import { loadRegistry } from './registry'

try {
  // Explicit CLI files are checked in isolation, including the package integrity check.
  const workspace = process.argv[2] === '--workspace'
  const path = process.argv[workspace ? 3 : 2]
  const { registry, registryOrigin } = workspace
    ? (require('../workspace/start') as typeof import('../workspace/start')).checkWorkspace({ config: path })
    : loadRegistry(path === undefined ? {} : { config: path, template: false })
  console.log(
    '注册表有效 · ' +
      (workspace ? registryOrigin : (path ?? registryOrigin)) +
      ' · ' +
      registry.sources.size +
      ' 个来源 · ' +
      registry.tools.length +
      ' 个工具 · ' +
      registry.operations.size +
      ' 个操作'
  )
  for (const tool of registry.tools)
    console.log(
      tool.role +
        ' / ' +
        tool.name +
        ' · ' +
        tool.actions.length +
        ' · 例如 ' +
        tool.id +
        '.' +
        tool.actions[0][0]
    )
} catch (error) {
  console.error(
    error instanceof SyntaxError
      ? '注册表不是有效的 JSON'
      : error instanceof Error
        ? error.message
        : '注册表读取失败'
  )
  process.exitCode = 1
}
