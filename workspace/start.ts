import type { Locale } from '../src/i18n'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Executor, validateErrorCatalog } from '../executor'
import { readDetail } from './diagnostics'
import { archiveExample } from '../examples/archive'
import { Definitions } from '../executor/definitions'
import { personalSettings, saveApproval, defaultTeam, type WorkspacePlugin } from './settings'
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
  { home = defaultHome, plugin = defaultTeam(), model, onApproval, ...options }: WorkspaceOptions,
  getMonitor: () => Monitor,
  language: () => Locale = () => 'zh',
  isolatedDemo = false
) {
  const settings = personalSettings(home)
  if (plugin.diagnostics && typeof plugin.diagnostics.getDetail !== 'function')
    throw Error('诊断适配器缺少 getDetail 方法')
  const errors = validateErrorCatalog(plugin.errors)
  const builtins = workspaceTools(getMonitor, language)
  const demo =
    isolatedDemo || (options.template ?? templateEnabled(process.env.CARTON_TEMPLATE))
      ? demoAutomation(getMonitor)
      : undefined
  const additions = [...(plugin.tools ?? []), ...(demo?.tools ?? [])]
  for (const { carton } of additions)
    if (isWorkspaceToolId(carton.tool)) throw Error('工具 ID 为工作台保留 ' + carton.tool)
  const allowed = plugin.levels ?? ['read']
  const executor = {
    errors,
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
    // Only bundled simulations can use the one-click demo path. Extension metadata
    // cannot waive the regular manual-run prompt or label a live flow as a sample.
    definitions: [
      ...(plugin.automations ?? []).map(({ demo: _demo, guide: _guide, ...rule }) => rule),
      ...(demo?.automations ?? [])
    ],
    registry: plugin.registry,
    history: plugin.history,
    diagnostics: plugin.diagnostics,
    noticeLabels: {
      ...Object.fromEntries(Object.entries(errors).map(([code, item]) => [code, item.title])),
      ...plugin.noticeLabels
    },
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

export function startWorkspace(input: WorkspaceOptions = {}) {
  return launch(input, false)
}

// Only this factory can mark a page as isolated. The template flag alone still composes real plugins.
export async function startDemo(onApproval?: WorkspaceOptions['onApproval']) {
  const home = mkdtempSync(join(tmpdir(), 'carton-demo-'))
  const cleanup = () => rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  try {
    const app = await launch(
      { home, port: 0, config: null, template: false, plugin: archiveExample(), model: null, onApproval },
      true
    )
    let closing: Promise<void> | undefined
    return { ...app, demoId: basename(home), close: () => (closing ??= app.close().finally(cleanup)) }
  } catch (error) {
    cleanup()
    throw error
  }
}

async function launch(input: WorkspaceOptions, demo: boolean) {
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
    history,
    diagnostics,
    noticeLabels,
    selected,
    approvalRequired
  } = compose(input, () => monitor, language, demo)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  // A model may still be planning when a second window changes the preference.
  // Capture the policy at submission, before any asynchronous planning starts.

  const policy = {
    errors: config.errors,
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
      await Promise.all([demo ? executor.drain() : executor.close(), selected?.drain?.()])
    } finally {
      submitted.disable()
    }
  }
  const close = () => (closing ??= shutdown())
  try {
    const server = await start({
      home,
      ...options,
      extension: {
        demo,
        history,
        errorCatalog: Object.keys(config.errors).length ? config.errors : undefined,
        registry: withChat(executor.registry()),
        teamRegistry: registry,
        attach(service) {
          monitor = service
          assistant = new Assistant(executor, service, policy, selected, onApproval)
          automation = new AutomationService({ home, executor, monitor, definitions, onApproval })
        },
        trigger: definitions.some((def) => def.event)
          ? (input) => {
              if (!input || typeof input !== 'object' || !('type' in input))
                throw new InputError('INVALID_TRIGGER')
              if (input.type === 'groups') return automation.groups(input)
              if (input.type !== 'trigger') throw new InputError('INVALID_TRIGGER')
              return automation.handle(input).receipt
            }
          : undefined,
        handle: (path, input, _service, language) =>
          submitted.run({ approvalRequired: policy.approvalRequired, language }, async () => {
            if (path === '/api/assistant/diagnostic') return readDetail(monitor, input, diagnostics, language)
            if (path !== '/api/assistant/automation') return assistant.handle(path, input)
            if (
              input &&
              typeof input === 'object' &&
              'type' in input &&
              (input.type === 'trigger' || input.type === 'groups')
            )
              throw new InputError('INVALID_TRIGGER', 403)
            return automation.handle(input)
          }),
        close
      }
    })
    return { ...server, noticeLabels }
  } catch (error) {
    await close()
    throw error
  }
}

if (require.main === module) {
  const ready = process.argv.includes('--demo')
    ? startDemo()
    : startWorkspace({ template: process.argv.includes('--template') ? true : undefined })
  ready
    .then((app) => {
      console.log('Carton Bot · 本机监控  ' + app.url + '/')
      console.log('注册表  ' + app.monitor.options.registryOrigin)
      if ('demoId' in app && process.stdout.isTTY) {
        console.log(
          '临时演练 · 退出时清除记录。事件示例参数  --demo ' + new URL(app.url).port + ' ' + app.demoId
        )
      }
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
