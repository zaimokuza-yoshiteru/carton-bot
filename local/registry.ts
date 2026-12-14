import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  actionOptions,
  checkDisplayNames,
  mergeDisplay,
  toolDisplay,
  validGroup,
  validRole,
  type ActionDisplay,
  type RegisteredTool
} from '../executor/display'

export const root = join(__dirname, '../..')
export const defaultHome = join(homedir(), '.carton-bot')
const sample = join(root, 'integrations/registry.json')

export type Source = { id: string; name: string; intervalSeconds?: number }
export type Tool = RegisteredTool
export type RegistryInput = { v: 1; sources: Source[]; tools: Tool[] }
export type Operation = {
  nodeId: string
  name: string
  stage: number
  tool: string
  role: string
  display?: ActionDisplay
}
export type Registry = {
  sources: Map<string, Source>
  tools: Tool[]
  operations: Map<string, Operation>
}

const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,47}$/.test(id)
const short = (text: unknown): text is string =>
  typeof text === 'string' && !!text.trim() && text.length <= 64
const isRecord = (data: unknown): data is Record<string, unknown> =>
  !!data && typeof data === 'object' && !Array.isArray(data)

export function isWorkspaceToolId(id: string) {
  return id === 'carton_chat' || id === 'carton_health' || id === 'carton_logs'
}

type RegistryLayer = {
  origin: 'standalone' | 'template' | 'team' | 'CARTON_REGISTRY' | '~/.carton-bot/registry.json' | 'extension'
  data: unknown
}

// Unlabelled registries stay isolated. Only the loader knows which layers can share a node.
export function parseRegistry(data: unknown, ...layers: unknown[]): Registry {
  return parseLayers([data, ...layers].map((data) => ({ origin: 'standalone', data })))
}

function parseLayers(layers: RegistryLayer[]): Registry {
  const sources = new Map<string, Source>()
  const operations = new Map<string, Operation>()
  const isolated = new Set<string>()
  const tools = new Map<string, Tool>()
  for (const { origin, data: layer } of layers) {
    if (!isRecord(layer) || layer.v !== 1 || !Array.isArray(layer.sources) || !Array.isArray(layer.tools)) {
      throw Error('需要 v1 注册表、sources 和 tools')
    }
    for (const source of layer.sources) {
      if (!isRecord(source) || !validId(source.id) || source.id === 'system' || !short(source.name))
        throw Error('采集器或来源声明无效')
      const { id, name, intervalSeconds } = source
      if (sources.has(id)) throw Error('来源 ID 重复 ' + id)
      if (
        intervalSeconds !== undefined &&
        (typeof intervalSeconds !== 'number' ||
          !Number.isSafeInteger(intervalSeconds) ||
          intervalSeconds < 1 ||
          intervalSeconds > 2147483647)
      )
        throw Error('来源轮询间隔无效 ' + id)
      sources.set(id, { id, name, intervalSeconds })
    }
    const declared = new Set<string>()
    for (const tool of layer.tools) {
      if (!isRecord(tool) || !validId(tool.id) || /^(bot$|stage[0-6]$|local_)/.test(tool.id))
        throw Error('工具 ID 无效或已保留')
      const { id, name, role, group } = tool
      if (origin !== 'extension' && origin !== 'standalone' && isWorkspaceToolId(id))
        throw Error('工作台工具 ID 已保留 ' + id)
      if (declared.has(id) || isolated.has(id))
        throw Error('工具 ID 重复 ' + id + '，请使用独立 ID 或关闭示例模板')
      declared.add(id)
      if (origin === 'standalone' || origin === 'template') isolated.add(id)
      if (
        !short(name) ||
        !validRole(role) ||
        !Array.isArray(tool.actions) ||
        !tool.actions.length ||
        (group !== undefined && !validGroup(group)) ||
        Object.keys(tool).some((key) => !['id', 'name', 'role', 'group', 'actions', 'display'].includes(key))
      )
        throw Error('工具声明无效 ' + id)
      let target = tools.get(id)
      if (target) {
        if (target.name !== name || target.role !== role || target.group !== group)
          throw Error('工具 ID 重复 ' + id + '，各层的名称、岗位和分组须一致')
      } else {
        target = { id, name, role, group, actions: [] }
        tools.set(id, target)
      }
      if (tool.display !== undefined) mergeDisplay(target, toolDisplay(tool.display, id))
      for (const action of tool.actions) {
        if (!Array.isArray(action) || (action.length !== 3 && action.length !== 4))
          throw Error('操作必须使用 [id, name, stage] 或 [id, name, stage, options] ' + id)
        const [actionId, title, stage] = action
        if (!validId(actionId) || !short(title) || !Number.isInteger(stage) || stage < 0 || stage > 6)
          throw Error('操作声明无效 ' + id)
        const op = id + '.' + actionId
        if (operations.has(op)) throw Error('操作 ID 重复 ' + op)
        const options = action.length === 4 ? actionOptions(action[3], op) : undefined
        const operation: Operation = {
          nodeId: id,
          name: title,
          stage,
          tool: name,
          role: options?.role ?? role
        }
        if (options?.display) operation.display = options.display
        operations.set(op, operation)
        target.actions.push(options ? [actionId, title, stage, options] : [actionId, title, stage])
      }
    }
  }
  checkDisplayNames(tools.values())
  return { sources, operations, tools: [...tools.values()] }
}

export type RegistryOptions = { home?: string; config?: string | null; template?: boolean }

export function templateEnabled(value: string | undefined) {
  if (value === undefined || value === '0') return false
  if (value === '1') return true
  throw Error('CARTON_TEMPLATE 仅接受 0 或 1')
}

function read(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

export function loadRegistry(
  {
    home = defaultHome,
    config = process.env.CARTON_REGISTRY,
    template = templateEnabled(process.env.CARTON_TEMPLATE)
  }: RegistryOptions = {},
  extension?: unknown,
  teamRegistry?: unknown
) {
  const layers: RegistryLayer[] = []
  if (template) layers.push({ origin: 'template', data: read(sample) })
  if (teamRegistry !== undefined) layers.push({ origin: 'team', data: teamRegistry })
  const personal = join(home, 'registry.json')
  if (config !== null && (config !== undefined || existsSync(personal))) {
    layers.push({
      origin: config !== undefined ? 'CARTON_REGISTRY' : '~/.carton-bot/registry.json',
      data: read(config ?? personal)
    })
  }
  if (extension !== undefined) layers.push({ origin: 'extension', data: extension })
  const registryOrigin = layers.map(({ origin }) => origin).join(' + ') || 'empty'
  return { registry: parseLayers(layers), template, registryOrigin }
}
