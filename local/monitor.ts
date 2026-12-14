import { randomUUID } from 'node:crypto'
import { Ledger, validDate } from './ledger'
import type { History } from './history'
import { addUsage, parseUsage, type Notice, type Usage, type UsageSummary } from '../src/core/activity'
import { focusStep } from '../src/core/focus'
import { traceSummary } from '../src/core/history'
import zh from '../src/locales/zh/core'
import type { WaitProgress } from '../executor'
import type { Status, Task, Trace } from '../src/core/runtime'
import type { Journal, JournalRow, LogLevel } from './journal'
import type { Operation, Registry, Source } from './registry'

export { parseRegistry, type RegistryInput } from './registry'

const opaque = /^[a-zA-Z0-9_-]{1,64}$/
const codePattern = /^[A-Z][A-Z0-9_]{0,47}$/
const maxActive = 40
const maxDone = 40
const maxSteps = 24
const maxKeys = 20000
const maxAge = 30 * 60 * 1000
const isOpen = (status: Status): status is 'running' | 'waiting' =>
  status === 'running' || status === 'waiting'
const last = (task: Task) => task.events.at(-1)!
const matches = (pattern: RegExp, text: unknown): text is string =>
  typeof text === 'string' && pattern.test(text)
const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647

type Health = Source & {
  polls: number
  items: number
  errors: number
  lastSeen: number
  lastPoll: number
  steps: number
  pollMs?: number
  pollLevel?: LogLevel
  code?: string
  durationMs?: number
  level?: LogLevel
}
type MonitoredTask = Task & { traceId: string; revision: number }
type Envelope = { v: 1; source: string; eventId: string; code: string; durationMs?: number }
type StepEvent = Envelope & {
  kind: 'step'
  op: string
  traceId: string
  seq: number
  status: Status
  usage?: Usage
  count?: number
}
type Event =
  | StepEvent
  | (Envelope & { kind: 'notify'; level: Notice['level']; traceId: string; count?: number })
  | (Envelope & { kind: 'usage'; traceId: string; usage: Usage })
  | (Envelope & { kind: 'poll'; level: LogLevel; count: number })
  | (Envelope & { kind: 'log'; level: LogLevel; op?: string; traceId?: string })

export class InputError extends Error {
  constructor(
    code: string,
    readonly status = 400
  ) {
    super(code)
  }
}

const fields = {
  poll: new Set(['count', 'level', 'durationMs']),
  log: new Set(['level', 'op', 'traceId', 'durationMs']),
  step: new Set(['op', 'traceId', 'seq', 'status', 'durationMs', 'usage', 'count']),
  notify: new Set(['traceId', 'level', 'count']),
  usage: new Set(['traceId', 'usage'])
}
const common = new Set(['source', 'v', 'kind', 'eventId', 'code'])
const statuses = new Set<Status>(['running', 'waiting', 'completed', 'failed', 'blocked', 'rejected'])
const isStatus = (value: unknown): value is Status =>
  typeof value === 'string' && statuses.has(value as Status)
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

function parseEvent(input: unknown, registry: Registry): Event {
  if (!isRecord(input) || input.v !== 1) throw new InputError('INVALID_ENVELOPE')
  const { kind, source, eventId, code, durationMs, op, traceId, seq, status, level, count } = input
  if (kind !== 'step' && kind !== 'poll' && kind !== 'log' && kind !== 'notify' && kind !== 'usage')
    throw new InputError('INVALID_ENVELOPE')
  if (Object.keys(input).some((key) => !common.has(key) && !fields[kind].has(key)))
    throw new InputError('UNSUPPORTED_FIELD')
  if (typeof source !== 'string' || !registry.sources.has(source)) throw new InputError('UNKNOWN_SOURCE')
  if (
    !matches(opaque, eventId) ||
    !matches(codePattern, code) ||
    (durationMs !== undefined && !integer(durationMs))
  )
    throw new InputError('INVALID_METADATA')
  const base: Envelope = { v: 1, eventId, source, code, durationMs }
  if (traceId !== undefined && !matches(opaque, traceId)) throw new InputError('INVALID_TRACE')
  if (op !== undefined && (typeof op !== 'string' || !registry.operations.has(op)))
    throw new InputError('UNKNOWN_OPERATION')
  if (kind === 'step' || kind === 'notify' || kind === 'usage') {
    if (!traceId) throw new InputError('INVALID_TRACE')
    if (count !== undefined && !integer(count)) throw new InputError('INVALID_COUNT')
    if (kind === 'notify') {
      if (level !== 'info' && level !== 'success' && level !== 'failure')
        throw new InputError('INVALID_LEVEL')
      return { ...base, kind, traceId, level, count }
    }
    const usage = parseUsage(input.usage)
    if (kind === 'usage') {
      if (!usage) throw new InputError('INVALID_USAGE')
      return { ...base, kind, traceId, usage }
    }
    if (input.usage !== undefined && !usage) throw new InputError('INVALID_USAGE')
    if (!op) throw new InputError('UNKNOWN_OPERATION')
    if (!isStatus(status) || !integer(seq) || !seq) throw new InputError('INVALID_STEP')
    return { ...base, kind, op, traceId, seq, status, usage, count }
  }
  if (level !== 'info' && level !== 'warn' && level !== 'error') throw new InputError('INVALID_LEVEL')
  if (kind === 'log') return { ...base, kind, level, op, traceId }
  if (!integer(count)) throw new InputError('INVALID_COUNT')
  return { ...base, kind, level, count }
}

export class Monitor {
  session = randomUUID()
  version = 0
  number = 0
  tasks = new Map<string, MonitoredTask>()
  private readonly titles = new Map<string, NonNullable<Task['taskTitle']>>()

  // Only the local host may name an upcoming task. Keep the v1 input whitelist independent.
  setTaskTitle(traceId: string, title?: Task['taskTitle']) {
    if (title) this.titles.set(traceId, { zh: title.zh, en: title.en })
    else this.titles.delete(traceId)
  }

  private readonly waitActivity = new WeakMap<Trace, number>()
  private usageFailed = false
  private readonly notices = new Set<(notice: Notice) => void>()
  seen = new Set<string>()
  keyWindow: string[] = []
  keyIndex = 0
  health = new Map<string, Health>()
  rejected = 0
  duplicates = 0
  lastReject = 0
  lastSummary = Date.now()

  readonly startedAt = Date.now()
  constructor(
    readonly registry: Registry,
    readonly journal: Journal,
    readonly options: { template: boolean; registryOrigin: string; demo?: boolean } = {
      template: false,
      registryOrigin: 'empty'
    },
    private readonly ledger = new Ledger(),
    readonly history?: History
  ) {
    for (const [id, source] of registry.sources) {
      this.health.set(id, { ...source, polls: 0, items: 0, errors: 0, lastSeen: 0, lastPoll: 0, steps: 0 })
    }
  }

  system(
    code: string,
    level: LogLevel = 'info',
    extra: Pick<Partial<JournalRow>, 'source' | 'traceId' | 'taskId' | 'polls' | 'items' | 'errors'> = {}
  ) {
    const eventId = randomUUID()
    this.journal.add({
      v: 1,
      kind: 'log',
      eventId,
      source: 'system',
      level,
      time: Date.now(),
      code,
      ...extra
    })
    return eventId
  }

  reject(code: string, now = Date.now()) {
    this.rejected++
    if (now - this.lastReject >= 5000) {
      this.system(code, 'warn')
      this.lastReject = now
    }
  }

  subscribeNotices(callback: (notice: Notice) => void): () => void {
    this.notices.add(callback)
    return () => this.notices.delete(callback)
  }

  private publishTransition(task: MonitoredTask, { code, count }: StepEvent) {
    const { op, status } = last(task)
    const previous = task.events.at(-2)
    if (previous?.op === op && previous.status === status) return
    const phase = status !== 'running' ? status : previous ? 'progress' : 'start'
    const level = isOpen(status) ? 'info' : status === 'completed' ? 'success' : 'failure'
    this.publish(task, { phase, level, code, count })
  }

  private publish(task: MonitoredTask, notice: Pick<Notice, 'level' | 'code' | 'count' | 'phase'>) {
    if (!this.notices.size) return
    const operation = this.registry.operations.get(last(task).op)!
    const tool = this.registry.tools.find((entry) => entry.id === operation.nodeId)
    const label = (name = operation.tool, action = operation.name) =>
      (name + ' · ' + action).replace(/[\x00-\x1f\x7f]/g, ' ')
    const titles: Notice['titles'] = {}
    for (const lang of ['zh', 'en'] as const) {
      const name = tool?.display?.[lang]?.name
      const action = operation.display?.[lang]
      if (name || action) titles[lang] = label(name, action)
    }
    for (const listener of this.notices) {
      try {
        const delivery = listener({
          ...notice,
          title: label(),
          ...((titles.zh || titles.en) && { titles: { ...titles } }),
          automatic: !!notice.phase,
          taskId: task.id,
          traceId: task.traceId,
          ...(task.usage && { usage: { ...task.usage } })
        })
        Promise.resolve(delivery).catch(() => {})
      } catch {
        // Desktop delivery is best effort. It must never cause an accepted event to be retried.
      }
    }
  }

  // A recent automation can survive a restart or outlive the live trace list.
  usageFor(traceId: string) {
    if (this.usageFailed) return
    const task = this.tasks.get(traceId)
    if (task) return task.usage
    try {
      return this.ledger.snapshot(traceId)
    } catch {
      // Reading optional counters must not affect an execution receipt.
      return undefined
    }
  }

  daily(date?: string) {
    if (date !== undefined && !validDate(date)) throw new InputError('INVALID_DATE')
    if (this.usageFailed) throw new InputError('USAGE_UNAVAILABLE', 503)
    try {
      return this.ledger.daily(date)
    } catch {
      throw new InputError('USAGE_UNAVAILABLE', 503)
    }
  }

  // Trusted model adapters can combine measurements across attempts. The event API
  // still accepts exactly one pair per sample and cannot assign a different source.
  recordUsage(traceId: string, source: string, usage: UsageSummary, demo = false) {
    const task = this.tasks.get(traceId)
    if (!task || !this.registry.sources.has(source) || !isRecord(usage)) return
    const { partial, meters, ...metrics } = usage
    let parsed: UsageSummary | undefined = parseUsage(metrics)
    if (Object.keys(metrics).length && !parsed) return
    if (meters !== undefined) {
      if (!Array.isArray(meters)) return
      for (const meter of meters) {
        const sample = parseUsage(meter)
        if (!sample?.unit) return
        parsed = addUsage(parsed, sample)
      }
    }
    if (!parsed) return
    if (partial === true) parsed.partial = true
    this.measure(task, source, Date.now(), parsed, false, demo)
  }

  private measure(
    task: MonitoredTask,
    source: string,
    now: number,
    usage?: UsageSummary,
    step = false,
    demo = false
  ) {
    const { status, nodeId } = last(task)
    const outcome = step && !isOpen(status) ? status : undefined
    // A failed archive must never turn a completed operation into a retry or affect its usage.
    if (outcome && this.history) {
      try {
        this.history.save(task)
      } catch {
        this.system('HISTORY_STORE_FAILED', 'warn', { traceId: task.traceId, taskId: task.id })
      }
    }
    try {
      const changed =
        (usage || outcome) &&
        this.ledger.record(
          task.traceId,
          source,
          nodeId,
          now,
          usage,
          outcome,
          demo || this.options.template || !!this.options.demo
        )
      // A flow resumed after a restart keeps its cumulative totals, even if the first new step has no usage.
      if (changed || (step && task.events.length === 1)) {
        task.usage = this.ledger.snapshot(task.traceId)
        if (!step) task.revision = ++this.version
      }
    } catch {
      // Never retry a tool just because accounting failed. Refuse incomplete reports for this session.
      if (!this.usageFailed) this.system('USAGE_STORE_FAILED', 'error')
      this.usageFailed = true
      return false
    }
    return true
  }

  accept(input: unknown, now = Date.now()) {
    const event = parseEvent(input, this.registry)
    const { kind, source, eventId, code, durationMs } = event
    const health = this.health.get(source)!
    const key = source + ':' + eventId
    if (this.seen.has(key)) {
      this.duplicates++
      return { duplicate: true }
    }
    if (kind === 'usage' || kind === 'notify') {
      const task = this.tasks.get(event.traceId)
      if (!task) {
        if (kind !== 'usage') throw new InputError('UNKNOWN_TRACE', 409)
        try {
          const tool = this.ledger.finishedTool(event.traceId)
          if (!tool) throw new InputError('UNKNOWN_TRACE', 409)
          this.ledger.record(
            event.traceId,
            source,
            tool,
            now,
            event.usage,
            undefined,
            this.options.template || !!this.options.demo
          )
        } catch (error) {
          if (error instanceof InputError) throw error
          throw new InputError('USAGE_UNAVAILABLE', 503)
        }
        this.remember(key)
        return { duplicate: false }
      }
      if (kind === 'usage') {
        if (!this.measure(task, source, now, event.usage)) throw new InputError('USAGE_UNAVAILABLE', 503)
      } else this.publish(task, { level: event.level, code, count: event.count })
      this.remember(key)
      return { duplicate: false, taskId: task.id }
    }
    const level =
      kind === 'step'
        ? event.status === 'failed' || event.status === 'blocked'
          ? 'error'
          : 'info'
        : event.level
    let row: JournalRow
    if (kind === 'step') {
      const { usage, count, ...step } = event
      const updated = this.updateTask(step, this.registry.operations.get(event.op)!, now)
      this.measure(updated, source, now, usage, true)
      row = { ...step, time: now, level, taskId: updated.id }
      health.steps++
    } else row = { ...event, time: now, level }
    if (kind === 'poll') {
      health.lastPoll = now
      health.pollMs = durationMs
      health.pollLevel = level
      health.polls++
      health.items += event.count
    }
    health.lastSeen = now
    health.code = code
    health.durationMs = durationMs
    health.level = level
    if (level === 'error') health.errors++
    if (kind !== 'poll' || level !== 'info') this.journal.add(row)
    this.remember(key)
    if (kind === 'step') this.publishTransition(this.tasks.get(event.traceId)!, event)
    return { duplicate: false, taskId: row.taskId }
  }

  private remember(key: string) {
    // A fixed ring keeps evictions constant-time after a day of polling.
    if (this.keyWindow.length === maxKeys) this.seen.delete(this.keyWindow[this.keyIndex])
    this.keyWindow[this.keyIndex] = key
    this.keyIndex = (this.keyIndex + 1) % maxKeys
    this.seen.add(key)
  }

  private updateTask(row: StepEvent, operation: Operation, time: number) {
    const { traceId, seq, status, op, code, durationMs, source } = row
    let task = this.tasks.get(traceId)
    if (task && seq <= last(task).sequence) throw new InputError('STALE_SEQUENCE', 409)
    if (task && !isOpen(last(task).status)) throw new InputError('TRACE_CLOSED', 409)
    if (!task) {
      if (
        isOpen(status) &&
        [...this.tasks.values()].filter((item) => isOpen(last(item).status)).length >= maxActive
      )
        throw new InputError('ACTIVE_LIMIT', 429)
      const number = ++this.number
      task = {
        id: 'CB-' + number,
        number,
        traceId,
        scenario: 'external',
        taskTitle: this.titles.get(traceId),
        name: '',
        result: '',
        steps: [],
        events: [],
        confirmation: undefined,
        revision: 0
      }
    }
    task.steps.push({ stage: operation.stage, op, title: operation.name, summary: code })
    task.events.push({
      version: 1,
      eventId: source + ':' + row.eventId,
      source,
      code,
      durationMs,
      sequence: seq,
      taskId: task.id,
      timestamp: time,
      nodeId: operation.nodeId,
      index: task.events.length,
      op,
      status,
      type: 'external.' + status,
      title: operation.name,
      summary: traceSummary(code, source, durationMs)
    })
    if (task.events.length > maxSteps) {
      task.steps.shift()
      task.events.shift()
      task.events.forEach((item, index) => (item.index = index))
      task.truncated = true
    }
    const focus = focusStep(task.steps)!
    task.name = task.taskTitle?.zh ?? this.registry.operations.get(focus.op)!.tool + ' · ' + focus.title
    task.revision = ++this.version
    this.tasks.delete(traceId)
    this.tasks.set(traceId, task)
    this.trim()
    return task
  }

  trim() {
    let done = 0
    for (const [id, task] of [...this.tasks].reverse()) {
      if (!isOpen(last(task).status) && ++done > maxDone) this.tasks.delete(id)
    }
  }

  // Trusted in-process activity only. Never append a step or change its original timestamp.
  waitProgress({ traceId, eventId, polls, elapsedMs }: WaitProgress, now = Date.now()) {
    const task = this.tasks.get(traceId)
    if (!task) return
    const event = last(task)
    if (event.eventId !== 'executor:' + eventId || !isOpen(event.status)) return
    if (event.wait && (polls < event.wait.polls || elapsedMs < event.wait.elapsedMs)) return
    this.waitActivity.set(event, now)
    if (event.status !== 'waiting') return
    if (event.wait?.polls === polls && event.wait.elapsedMs === elapsedMs) return
    event.wait = { polls, elapsedMs }
    task.revision = ++this.version
  }

  maintain(now = Date.now()) {
    if (now - this.lastSummary < 60000) return
    this.lastSummary = now
    for (const health of this.health.values()) {
      if (health.lastPoll && now - health.lastPoll <= 61000)
        this.system('POLL_SUMMARY', 'info', {
          source: health.id,
          polls: health.polls,
          items: health.items,
          errors: health.errors
        })
    }
    for (const task of this.tasks.values()) {
      const event = last(task)
      if (isOpen(event.status) && now - (this.waitActivity.get(event) ?? event.timestamp) > maxAge) {
        // Expiry is a new local event. Preserve the original checkpoint and its timestamp.
        const eventId = this.system('TRACE_EXPIRED', 'warn', { traceId: task.traceId, taskId: task.id })
        this.updateTask(
          {
            v: 1,
            kind: 'step',
            source: 'system',
            eventId,
            traceId: task.traceId,
            seq: event.sequence + 1,
            op: event.op,
            status: 'blocked',
            code: 'TRACE_EXPIRED'
          },
          { ...this.registry.operations.get(event.op)!, name: zh.expired },
          now
        )
        this.measure(task, event.source!, now, undefined, true)
        this.publish(task, { level: 'failure', phase: 'blocked', code: 'TRACE_EXPIRED' })
      }
    }
    this.trim()
  }

  snapshot(session: string | null, since: number) {
    const after =
      session === this.session && Number.isSafeInteger(since) && since <= this.version ? since : -1
    if (after === this.version) return null
    const tasks = [...this.tasks.values()].reverse()
    return {
      session: this.session,
      version: this.version,
      order: tasks.map((task) => task.id),
      tasks: tasks.filter((task) => task.revision > after)
    }
  }

  diagnostics() {
    return {
      ...this.journal.info(),
      ...this.options,
      startedAt: this.startedAt,
      sources: [...this.health.values()],
      rejected: this.rejected,
      duplicates: this.duplicates
    }
  }
}
