import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Executor } from '../executor'
import { team, type WorkspacePlugin } from './team'
import { defaultHome, type RegistryOptions } from '../local/registry'
import { start } from '../local/server'
import type { Monitor } from '../local/monitor'
import { Assistant, withChat } from './assistant'
import { configuredModel, type Model } from './planner'
import { workspaceTools } from './tools'

export type WorkspaceOptions = RegistryOptions & {
  port?: number
  model?: Model | null
  plugin?: WorkspacePlugin
}

export async function startWorkspace({
  home = defaultHome,
  plugin = team,
  model = configuredModel(),
  ...options
}: WorkspaceOptions = {}) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  let monitor: Monitor
  let assistant: Assistant
  const builtins = workspaceTools(() => monitor)
  const executor = new Executor({
    ...plugin,
    database: join(home, 'executor.sqlite'),
    tools: [...builtins.tools, ...(plugin.tools ?? [])],
    flows: [...builtins.flows, ...(plugin.flows ?? [])],
    report: (step) => {
      monitor.accept(step)
    }
  })
  let closed = false
  const close = () => {
    if (!closed) {
      closed = true
      assistant?.stop()
      return executor.close()
    }
  }
  try {
    return await start({
      home,
      ...options,
      extension: {
        registry: withChat(executor.registry()),
        attach(service) {
          monitor = service
          assistant = new Assistant(executor, service, model ?? undefined)
        },
        handle: (path, input) => assistant.handle(path, input),
        close
      }
    })
  } catch (error) {
    await close()
    throw error
  }
}

if (require.main === module) {
  startWorkspace({ template: process.argv.includes('--template') ? true : undefined })
    .then((app) => {
      console.log('Carton Bot · 本机监控  ' + app.url + '/')
      console.log('注册表  ' + app.monitor.options.registryOrigin)
      if (process.stdout.isTTY) console.log('打开本次对话入口（仅本人使用，请勿分享）  ' + app.launchUrl)
      else console.log('非交互式终端仅展示监控地址。请在交互终端或桌面端打开对话。')
      process.once('SIGINT', app.close)
      process.once('SIGTERM', app.close)
    })
    .catch((error: unknown) => {
      console.error(
        error instanceof Error && 'code' in error && error.code === 'EADDRINUSE'
          ? '本机端口已被占用，请检查已运行的工作台。'
          : error instanceof SyntaxError
            ? '注册表 JSON 格式错误'
            : error instanceof Error
              ? error.message
              : '工作台启动失败'
      )
      process.exitCode = 1
    })
}
