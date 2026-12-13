import { z } from 'zod'
import {
  actionDisplay,
  checkDisplayNames,
  mergeDisplay,
  toolDisplay,
  validGroup,
  validRole,
  type ActionDisplay,
  type ActionOptions,
  type RegisteredTool,
  type Role,
  type ToolDisplay
} from './display'

export const levels = ['read', 'write', 'send', 'irreversible'] as const
export type Level = (typeof levels)[number]
type Awaitable<T> = T | Promise<T>
type Carton = {
  tool: string
  label: string
  role: Role
  group?: string
  display?: ToolDisplay
  action: string
  actionRole?: Role
  actionDisplay?: ActionDisplay
  stage: 0 | 1 | 2 | 3 | 4 | 5 | 6
}
export type Context = {
  readonly traceId: string
  readonly credentials: Readonly<Record<string, string>>
  readonly signal: AbortSignal
}
interface Definition<S extends z.ZodObject> {
  name: string
  title: string
  description: string
  input: S
  /** Increment when changing a handler or flow's semantics. */
  version?: string
}
type Preview<S extends z.ZodObject> = (args: z.output<S>, ctx: Context) => Awaitable<string[]>
type ToolDefinition<S extends z.ZodObject> = Definition<S> & {
  /** Reserved for host-triggered workflows; hidden from conversation tools. */
  automationOnly?: boolean
  carton: Carton
  credentials?: readonly string[]
  resources?: readonly string[]
  sensitive?: boolean
  handler(args: z.output<S>, ctx: Context): Awaitable<string>
  /** Read back an interrupted write. Undefined stops recovery for human review. */
  reconcile?(args: z.output<S>, ctx: Context): Awaitable<string | undefined>
} & ({ level: 'read'; confirm?: Preview<S> } | { level: Exclude<Level, 'read'>; confirm: Preview<S> })

export type FlowStep<S extends z.ZodObject = z.ZodObject> = {
  id: string
  tool: string
  args(input: z.output<S>, results: Readonly<Record<string, string>>): Record<string, unknown>
  verify?(result: string): boolean
  wait?: { everyMs: number; timeoutMs: number; until(result: string): boolean }
}
type FlowDefinition<S extends z.ZodObject> = Definition<S> & { steps: readonly FlowStep<S>[] }
export type Tool = ToolDefinition<z.ZodObject>
export type Flow = FlowDefinition<z.ZodObject>
export type Capability = Pick<Tool, 'name' | 'title' | 'description' | 'level'> & {
  type: 'tool' | 'flow'
  input: Record<string, unknown>
}
export type Invocation = { type: 'tool' | 'flow'; name: string; args: Record<string, unknown> }

const id = /^[a-z][a-z0-9_-]{0,47}$/
const cartonFields = new Set<string>([
  'tool',
  'label',
  'role',
  'group',
  'display',
  'action',
  'stage',
  'actionRole',
  'actionDisplay'
] satisfies (keyof Carton)[])
const validLabel = (value: string) => typeof value === 'string' && value.trim() && value.length <= 64
function checkDefinition(def: Definition<z.ZodObject>) {
  if (!id.test(def.name) || !validLabel(def.title) || !def.description.trim())
    throw Error('执行器名称、标题或说明无效')
}

export function defineTool<S extends z.ZodObject>(tool: ToolDefinition<S>): Tool {
  checkDefinition(tool)
  const { carton: c } = tool
  if (!levels.includes(tool.level) || (tool.level !== 'read' && typeof tool.confirm !== 'function'))
    throw Error('写入、发送及不可逆操作必须定义 confirm')
  if (
    typeof c.tool !== 'string' ||
    !id.test(c.tool) ||
    /^(bot$|stage[0-6]$|local_)/.test(c.tool) ||
    typeof c.action !== 'string' ||
    !id.test(c.action) ||
    !validLabel(c.label) ||
    !validRole(c.role) ||
    (c.group !== undefined && !validGroup(c.group)) ||
    (c.actionRole !== undefined && !validRole(c.actionRole)) ||
    Object.keys(c).some((key) => !cartonFields.has(key)) ||
    !Number.isInteger(c.stage) ||
    c.stage < 0 ||
    c.stage > 6
  )
    throw Error('无效的监控操作')
  for (const names of [tool.resources, tool.credentials]) {
    if (names && (new Set(names).size !== names.length || !names.every((name) => id.test(name))))
      throw Error('资源或凭据名无效')
  }
  const carton = { ...c }
  if (c.display !== undefined) carton.display = toolDisplay(c.display, c.tool)
  if (c.actionDisplay !== undefined)
    carton.actionDisplay = actionDisplay(c.actionDisplay, c.tool + '.' + c.action)
  // After registration the runner only invokes these functions with this exact schema's output.
  return Object.freeze({
    ...tool,
    input: tool.input.strict(),
    carton: Object.freeze(carton),
    resources: Object.freeze([...(tool.resources ?? [])]),
    credentials: Object.freeze([...(tool.credentials ?? [])])
  }) as Tool
}

export function defineFlow<S extends z.ZodObject>(flow: FlowDefinition<S>): Flow {
  checkDefinition(flow)
  if (!flow.steps.length || new Set(flow.steps.map((step) => step.id)).size !== flow.steps.length)
    throw Error('流程必须有步骤，且步骤标识不能重复')
  const steps = flow.steps.map((step) => {
    if (!id.test(step.id) || !id.test(step.tool)) throw Error('流程步骤标识无效')
    const w = step.wait
    if (
      w &&
      (!Number.isSafeInteger(w.everyMs) ||
        w.everyMs < 1 ||
        w.everyMs > 15 * 60_000 ||
        !Number.isSafeInteger(w.timeoutMs) ||
        w.timeoutMs < 1)
    )
      throw Error('轮询间隔或超时无效')
    return Object.freeze({ ...step, wait: w && Object.freeze({ ...w }) })
  })
  return Object.freeze({ ...flow, steps: Object.freeze(steps), input: flow.input.strict() }) as Flow
}

export class Definitions {
  readonly tools = new Map<string, Tool>()
  readonly flows = new Map<string, Flow>()
  constructor(tools: readonly Tool[], flows: readonly Flow[], allowed: readonly Level[]) {
    const names = new Set<string>()
    const flowNames = new Set<string>()
    for (const tool of tools) {
      if (names.has(tool.name)) throw Error('重复工具 ' + tool.name)
      names.add(tool.name)
      if (allowed.includes(tool.level)) this.tools.set(tool.name, defineTool(tool))
    }
    for (const flow of flows) {
      if (names.has(flow.name) || flowNames.has(flow.name))
        throw Error('流程与工具必须使用互不重复的名称 ' + flow.name)
      flowNames.add(flow.name)
      if (flow.steps.some((s) => !names.has(s.tool))) throw Error('流程引用未知工具 ' + flow.name)
      if (!flow.steps.every((s) => this.tools.has(s.tool))) continue
      if (
        flow.steps.some(
          (s) => s.wait && (this.tools.get(s.tool)!.level !== 'read' || this.tools.get(s.tool)!.confirm)
        )
      )
        throw Error('只允许轮询无需审批的只读工具')
      this.flows.set(flow.name, defineFlow(flow))
    }
    this.registry()
  }

  registry() {
    const groups = new Map<string, RegisteredTool<Role>>()
    for (const { carton: c, title } of this.tools.values()) {
      const group = groups.get(c.tool) ?? {
        id: c.tool,
        name: c.label,
        role: c.role,
        group: c.group,
        actions: []
      }
      if (
        group.name !== c.label ||
        group.role !== c.role ||
        group.group !== c.group ||
        group.actions.some(([action]) => action === c.action)
      ) {
        throw Error('监控工具定义冲突 ' + c.tool + '.' + c.action)
      }
      if (c.display) mergeDisplay(group, c.display)
      if (c.actionRole || c.actionDisplay) {
        const options: ActionOptions<Role> = {}
        if (c.actionRole) options.role = c.actionRole
        if (c.actionDisplay) options.display = { ...c.actionDisplay }
        group.actions.push([c.action, title, c.stage, options])
      } else group.actions.push([c.action, title, c.stage])
      groups.set(c.tool, group)
    }
    checkDisplayNames(groups.values())
    return { v: 1 as const, sources: [{ id: 'executor', name: '执行器' }], tools: [...groups.values()] }
  }

  catalog(): Capability[] {
    return [...this.tools.values(), ...this.flows.values()]
      .filter((def) =>
        'steps' in def ? !def.steps.some((s) => this.tools.get(s.tool)!.automationOnly) : !def.automationOnly
      )
      .map((def) => ({
        type: 'steps' in def ? 'flow' : 'tool',
        name: def.name,
        title: def.title,
        description: def.description,
        input: z.toJSONSchema(def.input, { io: 'input' }),
        level:
          'level' in def
            ? def.level
            : levels[Math.max(...def.steps.map((step) => levels.indexOf(this.tools.get(step.tool)!.level)))]
      }))
  }
}
