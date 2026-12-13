import type { Locale } from '../src/i18n'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Executor } from '../executor'
import { Definitions } from '../executor/definitions'
import { personalSettings, saveApproval, team, type WorkspacePlugin } from './team'
import {
  defaultHome,
  isWorkspaceToolId,
  loadRegistry,
  templateEnabled,
  type RegistryOptions
} from '../local/registry'
import { start } from '../local/server'
import { InputError, type Monitor } from '../local/monitor'
import { Assistant, withChat, type ApprovalNotice } from './assistant'
import { AutomationService, validateAutomations } from './automation'
import { demoAutomation } from './demo-automation'
import { selectModel, type Model } from './planner'
import { workspaceTools } from './tools'

export type WorkspaceOptions = RegistryOptions & {
  port?: number
  model?: Model | null
  plugin?: WorkspacePlugin
  onApproval?: (notice: ApprovalNotice) => void
}

function compose(
  { home = defaultHome, plugin = team, model, onApproval, ...options }: WorkspaceOptions,
  getMonitor: () => Monitor,
  language: () => Locale = () => 'zh'
) {
  const settings = personalSettings(home)
  const builtins = workspaceTools(getMonitor, language)
  const demo =
    (options.template ?? templateEnabled(process.env.CARTON_TEMPLATE))
      ? demoAutomation(getMonitor)
      : undefined
  const additions = [...(plugin.tools ?? []), ...(demo?.tools ?? [])]
  for (const { carton } of additions)
    if (isWorkspaceToolId(carton.tool)) throw Error('工具 ID 为工作台保留 ' + carton.tool)
  const allowed = plugin.levels ?? ['read']
  const executor = {
    levels: allowed.filter((level) => !settings.levels || settings.levels.includes(level)),
    tools: [...builtins.tools, ...additions],
    flows: [...builtins.flows, ...(plugin.flows ?? []), ...(demo?.flows ?? [])],
    dryRun: plugin.dryRun || settings.dryRun,
    credentials: plugin.credentials,
    retentionDays: plugin.retentionDays
  }
  // Do not initialize a plugin model (or read endpoint settings) when it is overridden.
  const adapter = model !== undefined ? undefined : settings.model === 'off' ? null : plugin.model
  return {
    home,
    options,
    executor,
    onApproval,
    definitions: [...(plugin.automations ?? []), ...(demo?.automations ?? [])],
    registry: plugin.registry,
    selected: selectModel(model, adapter),
    approvalRequired: settings.approvalRequired ?? false
  }
}

export function checkWorkspace(input: WorkspaceOptions = {}) {
  const {
    home,
    options,
    executor,
    registry,
    definitions: rules
  } = compose(input, () => {
    throw Error('预检期间没有运行中的监控服务')
  })
  validateAutomations(rules)
  const definitions = new Definitions(executor.tools, executor.flows, executor.levels)
  return loadRegistry({ home, ...options }, withChat(definitions.registry()), registry)
}

export async function startWorkspace(input: WorkspaceOptions = {}) {
  let monitor: Monitor
  let assistant: Assistant
  let automation: AutomationService
  const submitted = new AsyncLocalStorage<{ approvalRequired: boolean; language: Locale }>()
  const language = () => submitted.getStore()?.language ?? 'zh'
  const {
    home,
    options,
    executor: config,
    definitions,
    onApproval,
    registry,
    selected,
    approvalRequired
  } = compose(input, () => monitor, language)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  // A model may still be planning when a second window changes the preference.
  // Capture the policy at submission, before any asynchronous planning starts.

  const policy = {
    approvalRequired,
    findRun: (id: string) => automation.handle({ type: 'list' }).runs.find((row) => row.traceId === id),
    dryRun: !!config.dryRun,
    language,
    operations: new Map(config.tools.map((tool) => [tool.name, tool.carton.tool + '.' + tool.carton.action])),
    setApproval(required: boolean) {
      saveApproval(home, required)
      this.approvalRequired = required
    }
  }
  const executor = new Executor({
    ...config,
    approvalRequired: () => submitted.getStore()?.approvalRequired ?? policy.approvalRequired,
    database: join(home, 'executor.sqlite'),
    onWait: (progress) => monitor.waitProgress(progress),
    report: (step) => {
      monitor.accept(step)
    }
  })
  let closing: Promise<void> | undefined
  async function shutdown() {
    assistant?.stop()
    automation?.close()
    try {
      await Promise.all([executor.close(), selected?.drain?.()])
    } finally {
      submitted.disable()
    }
  }
  const close = () => (closing ??= shutdown())
  try {
    return await start({
      home,
      ...options,
      extension: {
        registry: withChat(executor.registry()),
        teamRegistry: registry,
        attach(service) {
          monitor = service
          assistant = new Assistant(executor, service, policy, selected, onApproval)
          automation = new AutomationService({ home, executor, monitor, definitions, onApproval })
        },
        trigger: definitions.some((def) => def.event)
          ? (input) => {
              if (!input || typeof input !== 'object' || !('type' in input) || input.type !== 'trigger')
                throw new InputError('INVALID_TRIGGER')
              return automation.handle(input).receipt
            }
          : undefined,
        handle: (path, input, _service, language) =>
          submitted.run({ approvalRequired: policy.approvalRequired, language }, async () => {
            if (path !== '/api/assistant/automation') return assistant.handle(path, input)
            if (input && typeof input === 'object' && 'type' in input && input.type === 'trigger')
              throw new InputError('INVALID_TRIGGER', 403)
            return automation.handle(input)
          }),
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
