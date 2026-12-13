import { randomUUID } from 'node:crypto'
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
const isOpen = (status: Status) => status === 'running' || status === 'waiting'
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
type StepEvent = Envelope & { kind: 'step'; op: string; traceId: string; seq: number; status: Status }
type Event =
  | StepEvent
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
  poll: new Set(['count', 'level']),
  log: new Set(['level', 'op', 'traceId']),
  step: new Set(['op', 'traceId', 'seq', 'status'])
}
const common = new Set(['source', 'v', 'kind', 'eventId', 'code', 'durationMs'])
const statuses = new Set<Status>(['running', 'waiting', 'completed', 'failed', 'blocked', 'rejected'])
const isStatus = (value: unknown): value is Status =>
  typeof value === 'string' && statuses.has(value as Status)
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

function parseEvent(input: unknown, registry: Registry): Event {
  if (!isRecord(input) || input.v !== 1) throw new InputError('INVALID_ENVELOPE')
  const { kind, source, eventId, code, durationMs, op, traceId, seq, status, level, count } = input
  if (kind !== 'step' && kind !== 'poll' && kind !== 'log') throw new InputError('INVALID_ENVELOPE')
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
  if (kind === 'step') {
    if (!traceId) throw new InputError('INVALID_TRACE')
    if (!op) throw new InputError('UNKNOWN_OPERATION')
    if (!isStatus(status) || !integer(seq) || !seq) throw new InputError('INVALID_STEP')
    return { ...base, kind, op, traceId, seq, status }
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
  private readonly waitActivity = new WeakMap<Trace, number>()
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
    readonly options = { template: false, registryOrigin: 'empty' }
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
    this.journal.add({ v: 1, kind: 'log', source: 'system', level, time: Date.now(), code, ...extra })
  }

  reject(code: string, now = Date.now()) {
    this.rejected++
    if (now - this.lastReject >= 5000) {
      this.system(code, 'warn')
      this.lastReject = now
    }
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
    const level =
      kind === 'step'
        ? event.status === 'failed' || event.status === 'blocked'
          ? 'error'
          : 'info'
        : event.level
    const row: JournalRow = { ...event, time: now, level }
    if (kind === 'step') {
      const task = this.updateTask(event, this.registry.operations.get(event.op)!, now)
      row.taskId = task.id
      health.steps++
    }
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
    // A fixed ring keeps evictions constant-time after a day of polling.
    if (this.keyWindow.length === maxKeys) this.seen.delete(this.keyWindow[this.keyIndex])
    this.keyWindow[this.keyIndex] = key
    this.keyIndex = (this.keyIndex + 1) % maxKeys
    this.seen.add(key)
    return { duplicate: false, taskId: row.taskId }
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
      sequence: seq,
      taskId: task.id,
      timestamp: time,
      nodeId: operation.nodeId,
      index: task.events.length,
      op,
      status,
      type: 'external.' + status,
      title: operation.name,
      summary: [code, source, durationMs === undefined ? '' : durationMs + ' ms'].filter(Boolean).join(' · ')
    })
    if (task.events.length > maxSteps) {
      task.steps.shift()
      task.events.shift()
      task.events.forEach((item, index) => (item.index = index))
      task.truncated = true
    }
    // Keep the main operation visible when the last step is only a reply or archive.
    const focus =
      task.steps.findLast((step) => step.stage === 4) ??
      task.steps.findLast((step) => step.stage === 1 || step.stage === 3) ??
      task.steps.findLast((step) => step.stage !== 6) ??
      task.steps.at(-1)!
    task.name = this.registry.operations.get(focus.op)!.tool + ' · ' + focus.title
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
        event.status = 'blocked'
        event.summary = 'TRACE_EXPIRED · 30 分钟未更新'
        event.title = '轨迹超时'
        task.revision = ++this.version
        this.system('TRACE_EXPIRED', 'warn', { traceId: task.traceId, taskId: task.id })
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
