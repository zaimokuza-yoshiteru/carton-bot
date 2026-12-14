import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  Definitions,
  type Tool,
  type Flow,
  type Level,
  type Invocation,
  type Context,
  type FlowStep
} from './definitions'
import { Store, digest, type Status, type Origin } from './store'
import { registeredCode, validateErrorCatalog, type ErrorCatalog } from './errors'

export {
  defineFlow,
  defineTool,
  type Tool,
  type Flow,
  type Level,
  type Invocation,
  type Capability,
  type Context
} from './definitions'
export type { ActionDisplay, Role, ToolDisplay } from './display'
export { ToolError, validateErrorCatalog, type ErrorCatalog } from './errors'

export type StepEvent = {
  v: 1
  source: 'executor'
  kind: 'step'
  eventId: string
  traceId: string
  seq: number
  op: string
  status: Status
  code: string
  durationMs: number
}
export type WaitProgress = { traceId: string; eventId: string; polls: number; elapsedMs: number }
type ActiveWait = { startedAt: number; deadline: number; nextBeat: number; polls: number; eventId?: string }
const heartbeatMs = 60_000

export type ExecutorOptions = {
  tools: readonly Tool[]
  flows?: readonly Flow[]
  /** Static, display-safe descriptions for ToolError. Retry hints never initiate another call. */
  errors?: ErrorCatalog
  database?: string
  levels?: readonly Level[]
  dryRun?: boolean
  /** Sampled once per invocation or recovery. Only an explicit false skips confirmation. */
  approvalRequired?: boolean | (() => boolean)
  credentials?: { get(name: string): Promise<string> }
  report?: (step: StepEvent) => void
  /** Opt in to one visible start/wait pair per step and in-process progress updates. */
  onWait?: (progress: WaitProgress) => void
  retentionDays?: number
  confirmationMs?: number
}
export type PendingAction = {
  id: string
  traceId: string
  tool: string
  details: string[]
  expiresAt: number
}
export type ExecutionResult = {
  traceId: string
  status: Exclude<Status, 'running'>
  code: string
  text: string
  pending?: PendingAction
}
export type InvocationOptions = Partial<Origin> & { traceId?: string; startSeq?: number; sessionId?: string }
type Args = Record<string, unknown>
type Run = {
  traceId: string
  seq: number
  sessionId: string
  approvalRequired: boolean
  origin: Origin
  input: Args
  steps: readonly FlowStep[]
  flow: boolean
  cursor: number
  results: Record<string, string>
}
type Call = { run: Run; step: FlowStep; tool: Tool; argsDigest: string; started: number; confirmId?: string }
type Pending = { run: Run; call: Call; action: PendingAction; signature: string; args: Args }

const blocked = (traceId: string, code: string, text: string): ExecutionResult => ({
  traceId,
  status: 'blocked',
  code,
  text
})
const validTrace = /^[a-zA-Z0-9_-]{1,64}$/
const stopped = (traceId: string) =>
  blocked(traceId, 'HOST_STOPPED', '执行器已停止，请在宿主中检查任务状态。')

function requiresApproval(policy: ExecutorOptions['approvalRequired']) {
  try {
    return (typeof policy === 'function' ? policy() : policy) !== false
  } catch {
    return true
  }
}

// A JS adapter can accidentally return a truthy string or a Promise from a synchronous guard.
function verdict(value: unknown) {
  if (typeof value === 'boolean') return value
  if (value instanceof Promise) void value.catch(() => {})
  throw Error('流程条件必须同步返回布尔值')
}

function stepIdentity(id: string, tool: Tool) {
  return [id, tool.name, tool.version ?? '', tool.level, tool.carton.tool, tool.carton.action]
}

function sanitized(text: string, credentials: Context['credentials']) {
  let safe = text
  for (const secret of Object.values(credentials).sort((a, b) => b.length - a.length))
    safe = safe.replaceAll(secret, '[已隐藏]')
  return safe.length > 4096 ? safe.slice(0, 4096) + '…（结果已截断）' : safe
}

export class Executor {
  private readonly defs: Definitions
  private readonly errors: ErrorCatalog
  private readonly store: Store
  private readonly options: ExecutorOptions
  private readonly pending = new Map<string, Pending>()
  private readonly waits = new Map<string, ActiveWait>()
  private readonly controller = new AbortController()
  private readonly timer: NodeJS.Timeout
  private draining?: PromiseWithResolvers<void>
  private active = 0

  constructor(options: ExecutorOptions) {
    this.options = { ...options }
    this.errors = validateErrorCatalog(options.errors)
    this.defs = new Definitions(options.tools, options.flows ?? [], options.levels ?? ['read'])
    const ttl = options.confirmationMs ?? 600_000
    if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 15 * 60_000)
      throw Error('审批有效期需在 1 毫秒与 15 分钟之间')
    this.store = new Store(options.database ?? ':memory:', options.retentionDays ?? 14)
    let nextPrune = Date.now() + 3600_000
    this.timer = setInterval(
      () => {
        const now = Date.now()
        for (const [traceId, wait] of this.waits) {
          if (now >= wait.deadline) this.waits.delete(traceId)
          else if (now >= wait.nextBeat) this.progress(traceId, wait)
        }
        try {
          this.expire()
          if (Date.now() >= nextPrune) {
            this.store.prune(this.options.retentionDays ?? 14)
            nextPrune = Date.now() + 3600_000
          }
        } catch {
          // A temporarily locked database must not crash the host. Retry maintenance next tick.
        }
      },
      Math.min(1000, ttl)
    ).unref()
  }
  registry() {
    return this.defs.registry()
  }
  catalog() {
    return this.defs.catalog()
  }
  /** Allows a trusted scheduler to reconcile the gap between commit and receipt. */
  checkpoint(traceId: string) {
    return this.store.latest(traceId)
  }
  private target(type: Invocation['type'], name: string) {
    return type === 'tool'
      ? this.defs.tools.get(name)
      : type === 'flow'
        ? this.defs.flows.get(name)
        : undefined
  }
  hasTarget(type: Invocation['type'], name: string) {
    return !!this.target(type, name)
  }
  /** Bind unattended schedules to the granted capability, independent of labels or runtime input. */
  targetSignature(type: Invocation['type'], name: string) {
    const def = this.target(type, name)
    if (!def) return
    const steps: readonly Pick<FlowStep, 'id' | 'tool' | 'wait' | 'verify'>[] =
      'steps' in def ? def.steps : [{ id: 'single', tool: name }]
    const plan = steps.map(({ id, tool: key, wait, verify }) => {
      const tool = this.defs.tools.get(key)!
      return [
        stepIdentity(id, tool),
        tool.credentials ?? [],
        tool.resources ?? [],
        !!tool.confirm,
        !!tool.automationOnly,
        !!verify,
        wait ? [wait.everyMs, wait.timeoutMs] : null
      ]
    })
    return digest([type, name, def.version ?? '', !!this.options.dryRun, plan])
  }
  private prepare(request: Invocation, automated = false) {
    const { type, name, args } = request
    const def = this.target(type, name)
    if (!def || Object.keys(request).some((k) => !['type', 'name', 'args'].includes(k))) return
    const input = structuredClone(def.input.parse(structuredClone(args)))
    const steps: readonly FlowStep[] =
      'steps' in def ? def.steps : [{ id: 'single', tool: name, args: () => input }]
    if (!automated && steps.some((step) => this.defs.tools.get(step.tool)!.automationOnly)) return
    const plan = steps.map((step) => stepIdentity(step.id, this.defs.tools.get(step.tool)!))
    return { input, steps, signature: digest([type, name, def.version ?? '', input, plan]) }
  }
  validate(request: Invocation) {
    try {
      return !!this.prepare(request)
    } catch {
      return false
    }
  }

  async invoke(request: Invocation, options: InvocationOptions = {}) {
    return this.start(request, options, false)
  }
  /** Only a trusted host can request recovery, with the original inputs and identity. */
  async resume(traceId: string, request: Invocation, options: Omit<InvocationOptions, 'traceId'> = {}) {
    return this.start(request, { ...options, traceId }, true)
  }
  private async start(
    request: Invocation,
    options: InvocationOptions,
    resume: boolean
  ): Promise<ExecutionResult> {
    const {
      traceId = randomUUID(),
      startSeq = 0,
      sessionId = '',
      actor = 'human',
      entry = 'dashboard'
    } = options
    if (this.controller.signal.aborted) return stopped(traceId)
    if (
      !validTrace.test(traceId) ||
      !Number.isSafeInteger(startSeq) ||
      startSeq < 0 ||
      startSeq > 2_147_000_000
    )
      throw Error('无效的轨迹或序号')
    let plan
    try {
      plan = this.prepare(request, entry === 'schedule')
    } catch {
      return blocked(traceId, 'INVALID_INPUT', '参数未通过校验。')
    }
    if (!plan) return blocked(traceId, 'NOT_ALLOWED', '当前权限下没有这项能力。')
    const approvalRequired = requiresApproval(this.options.approvalRequired)
    // Keep existing approval-required runs recoverable, but never resume one under a different policy.
    const binding = [plan.signature, actor, entry, sessionId, !!this.options.dryRun]
    if (!approvalRequired) binding.push('approval-disabled')
    const signature = digest(binding)
    const seq = this.store.claim(traceId, signature, resume, startSeq)
    if (seq === undefined)
      return blocked(traceId, 'TRACE_CONFLICT', '轨迹已存在、已结束、仍由其他执行器管理或与请求不符。')
    return this.execute({
      traceId,
      origin: { actor, entry },
      sessionId,
      approvalRequired,
      seq,
      input: plan.input,
      steps: plan.steps,
      flow: request.type === 'flow',
      cursor: 0,
      results: Object.create(null)
    })
  }

  async decide(id: string, decision: 'approved' | 'rejected', sessionId = ''): Promise<ExecutionResult> {
    const item = this.pending.get(id)
    if (!item || item.run.sessionId !== sessionId || (decision !== 'approved' && decision !== 'rejected')) {
      return blocked('', 'CONFIRM_INVALID', '确认请求已失效或不属于当前会话。')
    }
    // Consume before the first await. Neither another click nor approval text can replay it.
    this.pending.delete(id)
    if (Date.now() >= item.action.expiresAt) return this.expired(item.call)
    if (decision === 'rejected')
      return this.finish(item.call, 'rejected', 'CONFIRM_REJECTED', '已拒绝，当前步骤未执行。')
    return this.execute(item.run, item)
  }
  private expired(call: Call) {
    return this.finish(call, 'rejected', 'CONFIRM_EXPIRED', '确认已过期，当前步骤未执行。')
  }
  expire() {
    for (const [id, item] of this.pending) {
      if (Date.now() >= item.action.expiresAt) {
        this.expired(item.call)
        this.pending.delete(id)
      }
    }
  }
  private progress(traceId: string, wait: ActiveWait) {
    const now = Date.now()
    if (!wait.eventId || this.controller.signal.aborted || now >= wait.deadline) return
    wait.nextBeat = now + heartbeatMs
    const update = {
      traceId,
      eventId: wait.eventId,
      polls: wait.polls,
      elapsedMs: Math.max(0, now - wait.startedAt)
    }
    try {
      void Promise.resolve(this.options.onWait?.(update)).catch(() => {})
    } catch {}
  }
  private emit(call: Call, status: Status, code: string) {
    const { run, step, tool } = call
    const event: StepEvent = {
      v: 1,
      kind: 'step',
      source: 'executor',
      eventId: randomUUID(),
      seq: ++run.seq,
      traceId: run.traceId,
      op: tool.carton.tool + '.' + tool.carton.action,
      status,
      code,
      durationMs: Math.max(0, Math.min(2_147_483_647, Date.now() - call.started))
    }
    this.store.record({
      ...event,
      ...run.origin,
      actor: code === 'CONFIRMED' || code === 'CONFIRM_REJECTED' ? 'human' : run.origin.actor,
      step: step.id,
      tool: tool.name,
      level: tool.level,
      argsDigest: call.argsDigest,
      confirmId: call.confirmId
    })
    // Only compact delivery. Every attempt has its own audit record and sequence number.
    const wait = this.waits.get(run.traceId)
    if (wait) {
      if (code === 'TOOL_STARTED') {
        if (++wait.polls > 1) return this.progress(run.traceId, wait)
        wait.eventId = event.eventId
      } else if (code === 'WAIT_CONDITION') {
        if (wait.polls > 1) return
        wait.eventId = event.eventId
      } else this.progress(run.traceId, wait)
    }
    // Delivery failures cannot turn a committed side effect into a retry.
    try {
      void Promise.resolve(this.options.report?.(event)).catch(() => {})
    } catch {}
    if (wait && code === 'WAIT_CONDITION') this.progress(run.traceId, wait)
  }
  private finish(call: Call, status: ExecutionResult['status'], code: string, text: string): ExecutionResult {
    this.emit(call, status, code)
    if (
      status !== 'completed' &&
      status !== 'waiting' &&
      call.run.steps
        .slice(0, call.run.cursor)
        .some((step) => this.defs.tools.get(step.tool)!.level !== 'read')
    ) {
      text += ' 之前已完成的写操作不会回滚，请核对记录，避免重复执行。'
    }
    return { traceId: call.run.traceId, status, code, text }
  }

  private failure(call: Call, error: unknown, fallback: 'TOOL_FAILED' | 'VERIFY_FAILED') {
    const code = registeredCode(error, this.errors)
    if (code) {
      const { title, suggestion } = this.errors[code]
      return this.finish(call, 'failed', code, suggestion ? title.zh + ' ' + suggestion.zh : title.zh)
    }
    const text = fallback === 'VERIFY_FAILED' ? '步骤校验失败。' : '工具调用失败，请按轨迹编号核对。'
    return this.finish(call, 'failed', fallback, text)
  }

  private async execute(run: Run, approval?: Pending): Promise<ExecutionResult> {
    this.active++
    try {
      while (true) {
        const step = run.steps[run.cursor]
        const tool = this.defs.tools.get(step.tool)!
        const call: Call = approval?.call ?? { run, tool, step, started: Date.now(), argsDigest: '' }
        let args: Args
        try {
          args = approval
            ? approval.args
            : run.flow
              ? structuredClone(tool.input.parse(step.args(structuredClone(run.input), { ...run.results })))
              : run.input
          call.argsDigest = digest(args)
        } catch {
          return this.finish(call, 'blocked', 'INVALID_INPUT', '步骤参数未通过校验。')
        }
        if (this.options.dryRun)
          return this.finish(call, 'completed', 'SHADOW_ONLY', '演练已结束，未调用工具。')
        const prior = this.store.started(run.traceId, step.id)
        // A preceding lookup may now resolve a different target. Never transfer an existing
        // step's wait or verification to a different set of inputs during recovery.
        if (prior && tool.level === 'read' && prior.digest !== call.argsDigest)
          return this.finish(call, 'blocked', 'VERIFY_FAILED', '恢复时读取目标已变化，请核对原任务。')
        // Rebuild a completed wait's result once. Time spent in later steps is not polling time.
        const recheck = step.wait && prior?.completed
        const startedAt = prior && !recheck ? prior.at : Date.now()
        const deadline = step.wait ? startedAt + step.wait.timeoutMs : Infinity
        // A trace runs one step at a time. Even adjacent waits for the same tool start fresh.
        if (step.wait && this.options.onWait)
          this.waits.set(run.traceId, { startedAt, deadline, nextBeat: Date.now() + heartbeatMs, polls: 0 })
        while (true) {
          if (this.controller.signal.aborted) return stopped(run.traceId)
          if (Date.now() >= deadline) return this.finish(call, 'failed', 'WAIT_TIMEOUT', '等待条件超时。')
          call.started = Date.now()
          const outcome = await this.attempt(call, args, approval, prior, deadline)
          approval = undefined
          if (typeof outcome !== 'string') return outcome
          if (step.wait && this.controller.signal.aborted) return stopped(run.traceId)
          if (Date.now() >= deadline) return this.finish(call, 'failed', 'WAIT_TIMEOUT', '等待条件超时。')
          let ready: boolean
          try {
            ready = !step.wait || verdict(step.wait.until(outcome))
            if (ready && step.verify && !verdict(step.verify(outcome)))
              return this.finish(call, 'blocked', 'VERIFY_FAILED', '步骤校验未通过。')
          } catch (error) {
            return this.failure(call, error, 'VERIFY_FAILED')
          }
          if (step.wait && !ready) {
            if (recheck)
              return this.finish(
                call,
                'blocked',
                'VERIFY_FAILED',
                '恢复时等待条件已不再满足，请核对当前状态。'
              )
            this.emit(call, 'waiting', 'WAIT_CONDITION')
            await sleep(Math.min(step.wait.everyMs, deadline - Date.now()), undefined, {
              signal: this.controller.signal
            }).catch(() => {})
            continue
          }
          run.results[step.id] = outcome
          if (++run.cursor === run.steps.length) {
            const summary = run.steps.map((s) => run.results[s.id]).join('\n')
            return this.finish(call, 'completed', 'TOOL_COMPLETED', sanitized(summary, {}))
          }
          this.emit(call, 'running', 'STEP_COMPLETED')
          this.waits.delete(run.traceId)
          break
        }
      }
    } finally {
      this.waits.delete(run.traceId)
      if (--this.active === 0 && this.controller.signal.aborted) this.releaseStore()
    }
  }

  private async attempt(
    call: Call,
    args: Args,
    approval: Pending | undefined,
    prior: ReturnType<Store['started']>,
    deadline: number
  ): Promise<ExecutionResult | string> {
    const { tool, run } = call
    const { traceId } = run
    const resources = tool.resources ?? []
    if (!this.store.lock(resources))
      return this.finish(call, 'blocked', 'RESOURCE_BUSY', '所需资源正在使用中。')
    let inHandler = false
    try {
      const secrets: Record<string, string> = Object.create(null)
      try {
        for (const name of tool.credentials ?? []) {
          const secret = await this.options.credentials?.get(name)
          if (!secret) throw Error()
          secrets[name] = secret
        }
      } catch {
        return this.finish(call, 'blocked', 'CREDENTIAL_MISSING', '当前工具缺少可用凭据。')
      }
      if (this.controller.signal.aborted) return stopped(traceId)
      const remaining = deadline - Date.now()
      if (remaining <= 0) return this.finish(call, 'failed', 'WAIT_TIMEOUT', '等待条件超时。')
      const signal =
        remaining <= 2147483647
          ? AbortSignal.any([this.controller.signal, AbortSignal.timeout(remaining)])
          : this.controller.signal
      const ctx: Context = { traceId, signal, credentials: Object.freeze(secrets) }
      if (prior && tool.level !== 'read') {
        // There may have been a crash between the write and its success record. Never repeat it.
        call.confirmId = prior.confirmId
        const existing =
          prior.digest === call.argsDigest ? await tool.reconcile?.(structuredClone(args), ctx) : undefined
        if (typeof existing !== 'string')
          return this.finish(call, 'blocked', 'NEEDS_HUMAN', '无法核实先前的写操作，请人工核对。')
        this.emit(call, 'running', 'WRITE_VERIFIED')
        return tool.sensitive ? '敏感结果已隐藏。' : sanitized(existing, secrets)
      }
      if (tool.confirm && !run.approvalRequired) {
        this.emit(call, 'running', 'CONFIRM_SKIPPED')
      } else if (tool.confirm) {
        const preview = await tool.confirm(structuredClone(args), ctx)
        if (
          !Array.isArray(preview) ||
          !preview.length ||
          preview.some((line) => typeof line !== 'string' || !line.trim() || line.length > 4096)
        )
          throw Error()
        const signature = digest([traceId, run.sessionId, tool.name, call.argsDigest, preview])
        if (!approval) {
          if (ctx.signal.aborted) return stopped(traceId)
          const id = randomUUID()
          call.confirmId = id
          const action = {
            id,
            traceId,
            tool: tool.name,
            details: preview.map((line) => sanitized(line, secrets)),
            expiresAt: Date.now() + (this.options.confirmationMs ?? 600_000)
          }
          const result = this.finish(
            call,
            'waiting',
            'CONFIRM_REQUIRED',
            '请核对操作详情，再选择批准或拒绝。'
          )
          this.pending.set(id, { run, call, action, signature, args: structuredClone(args) })
          return { ...result, pending: structuredClone(action) }
        }
        if (Date.now() >= approval.action.expiresAt) return this.expired(call)
        if (signature !== approval.signature)
          return this.finish(call, 'rejected', 'TARGET_CHANGED', '操作目标或参数已变化，当前步骤未执行。')
        this.emit(call, 'running', 'CONFIRMED')
      }
      if (ctx.signal.aborted) return stopped(traceId)
      this.emit(call, 'running', 'TOOL_STARTED')
      inHandler = true
      const output = await tool.handler(structuredClone(args), ctx)
      if (typeof output !== 'string') throw Error()
      return tool.sensitive ? '敏感结果已隐藏。' : sanitized(output, secrets)
    } catch (error) {
      if (this.controller.signal.aborted) return stopped(traceId)
      if (Date.now() >= deadline) return this.finish(call, 'failed', 'WAIT_TIMEOUT', '等待条件超时。')
      return this.failure(call, inHandler ? error : undefined, 'TOOL_FAILED')
    } finally {
      this.store.unlock(resources)
    }
  }

  private releaseStore() {
    try {
      this.store.close()
      this.draining?.resolve()
    } catch (error) {
      if (!this.draining) throw error
      this.draining.reject(error)
    }
  }

  close() {
    if (this.controller.signal.aborted) return
    clearInterval(this.timer)
    this.controller.abort()
    this.waits.clear()
    this.pending.clear()
    if (!this.active) this.releaseStore()
  }

  /** Stop new work and wait for active handlers to exit and release SQLite before deleting a profile. */
  drain(): Promise<void> {
    this.draining ??= Promise.withResolvers<void>()
    if (this.controller.signal.aborted && !this.active) this.draining.resolve()
    else this.close()
    return this.draining.promise
  }
}
