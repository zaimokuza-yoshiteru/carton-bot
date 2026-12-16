import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { ExecutionResult, Executor, PendingAction } from '../executor'
import { digest } from '../executor/store'
import { InputError, type Monitor } from '../local/monitor'
import type {
  AutomationRule,
  AutomationRun,
  AutomationSchedule,
  AutomationSnapshot,
  CollectionGroup
} from '../src/core/automation'
import type { ApprovalNotice } from './assistant'
import { collection, groupId, groupList, restoreGroups, setGroups } from './automation-groups'
import { AutomationStore, type RunRow, type Schedule } from './automation-store'

export type AutomationOrigin = Readonly<{
  trigger: AutomationSchedule['kind']
  source: string
  code: string
  eventId: string
  startedAt: number
}>
export type AutomationDefinition = Pick<
  AutomationRule,
  'id' | 'title' | 'description' | 'demo' | 'guide' | 'event' | 'eventOnly'
> & {
  type: 'tool' | 'flow'
  name: string
  /** Optional event allowlist. No group is selected until the owner opts in. */
  collection?: { groups: readonly CollectionGroup[] }
  /** Applied on startup until the user saves a personal schedule or stops the rule. */
  defaultSchedule?: AutomationSchedule
  /** Bump to invalidate personal schedules and pending recovery after any semantic change. */
  version?: string
  /** Pure and deterministic. Accept only opaque references; validate the actual target in your flow. */
  args?: (origin: AutomationOrigin) => Record<string, unknown>
  /** The registered flow ends in a delivery step with a verified result. */
  feedback?: boolean
}
type Options = {
  home: string
  executor: Executor
  monitor: Monitor
  definitions: readonly AutomationDefinition[]
  onApproval?: (notice: ApprovalNotice) => void
}
type Rule = {
  definition: AutomationDefinition
  signature: string
  settings: Schedule
  collection?: AutomationRule['collection']
}
const check: AutomationDefinition = {
  id: 'workspace_check',
  type: 'flow',
  name: 'workspace_check',
  title: { zh: '工作台巡检', en: 'Workspace check' },
  description: {
    zh: '检查采集来源和最近异常。全程只读。',
    en: 'Review source health and recent errors. Read only.'
  }
}
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/)
const text = z.string().max(240).trim().min(1)
const label = z.strictObject({ zh: text, en: text })
const guide = z.strictObject({ input: label, expected: label })
const event = z.strictObject({ source: id, code: z.string().regex(/^[A-Z][A-Z0-9_]{0,47}$/) })
const groupRequest = event.extend({ type: z.literal('groups') })
const schedule = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('manual') }),
  z.strictObject({ kind: z.literal('interval'), minutes: z.int().min(1).max(1440) }),
  z.strictObject({ kind: z.literal('daily'), time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/) }),
  z.strictObject({ kind: z.literal('event') })
])
const storedSchedule = z
  .strictObject({
    schedule,
    nextAt: z.int().positive().optional(),
    needsReview: z.literal(true).optional(),
    followsDefault: z.literal(true).optional()
  })
  .refine(({ schedule: { kind }, nextAt, needsReview, followsDefault }) => {
    if (needsReview && (kind !== 'manual' || followsDefault)) return false
    return (kind === 'interval' || kind === 'daily') === (nextAt !== undefined)
  })
const command = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('list') }),
  z.strictObject({ type: z.literal('configure'), id, schedule }),
  z.strictObject({ type: z.literal('setGroups'), id, groups: groupList, expected: groupList }),
  z.strictObject({ type: z.literal('resetSchedule'), id }),
  z.strictObject({ type: z.literal('run'), id }),
  z.strictObject({
    type: z.literal('decide'),
    traceId: z.uuid(),
    approvalId: z.uuid(),
    decision: z.enum(['approved', 'rejected'])
  }),
  z.strictObject({
    ...event.shape,
    type: z.literal('trigger'),
    group: groupId.optional(),
    eventId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
  })
])
const maxActive = 12
export function nextAt(schedule: AutomationSchedule, now: number) {
  if (schedule.kind === 'interval') return now + schedule.minutes * 60_000
  if (schedule.kind !== 'daily') return undefined
  const [hour, minute] = schedule.time.split(':').map(Number)
  const next = new Date(now)
  next.setHours(hour, minute, 0, 0)
  if (+next <= now) {
    next.setDate(next.getDate() + 1)
    next.setHours(hour, minute, 0, 0)
  }
  return +next
}

function allowsSchedule(def: AutomationDefinition, { kind }: AutomationSchedule) {
  if (kind === 'event') return !!def.event
  return kind === 'manual' || !def.eventOnly
}

// Timing changes affect future triggers only. Run recovery and personal grants
// remain bound to the identity of the actual execution target.
function ruleSignature(def: AutomationDefinition) {
  return digest([
    def.id,
    def.type,
    def.name,
    def.version ?? '',
    def.event ?? null,
    !!def.feedback,
    !!def.eventOnly
  ])
}
export function validateAutomations(definitions: readonly AutomationDefinition[]) {
  const ids = new Set<string>()
  const routes = new Set<string>()
  for (const def of [check, ...definitions]) {
    if (
      !id.safeParse(def.id).success ||
      !id.safeParse(def.name).success ||
      ids.has(def.id) ||
      (def.eventOnly && !def.event) ||
      !['tool', 'flow'].includes(def.type) ||
      !label.safeParse(def.title).success ||
      !label.safeParse(def.description).success ||
      (def.guide !== undefined && !guide.safeParse(def.guide).success)
    )
      throw Error('自动化规则名称、标识或目标无效')
    ids.add(def.id)
    if (def.event) {
      const route = def.event.source + '.' + def.event.code
      if (!event.safeParse(def.event).success || routes.has(route))
        throw Error('自动化事件来源与事件码组合无效或重复')
      routes.add(route)
    }
    if (def.collection !== undefined && (!def.event || !collection.safeParse(def.collection).success))
      throw Error('采集规则需要事件、唯一的群组别名和中英文名称')
    if (
      def.defaultSchedule !== undefined &&
      (!schedule.safeParse(def.defaultSchedule).success || !allowsSchedule(def, def.defaultSchedule))
    )
      throw Error('自动化规则 ' + def.id + ' 的默认触发方式无效')
  }
}

export class AutomationService {
  private readonly db: AutomationStore
  private readonly rules = new Map<string, Rule>()
  private readonly pending = new Map<string, PendingAction>()
  private readonly timer: NodeJS.Timeout
  private closed = false

  constructor(private readonly options: Options) {
    validateAutomations(options.definitions)
    this.db = new AutomationStore(join(options.home, 'automation.sqlite'))
    try {
      for (const declared of [check, ...options.definitions]) {
        const definition = { ...declared, event: declared.event && { ...declared.event } }
        const target = options.executor.targetSignature(definition.type, definition.name)
        if (!target) continue
        const signature = digest([ruleSignature(definition), target])
        const settings = this.restoreSchedule(definition, signature)
        const rule: Rule = { definition, signature, settings }
        if (definition.collection)
          rule.collection = { ...collection.parse(definition.collection), selected: [] }
        this.rules.set(definition.id, rule)
      }
      restoreGroups(this.db, this.rules)
      this.db.prune()
      this.recover()
    } catch (error) {
      this.db.close()
      throw error
    }
    this.timer = setInterval(() => {
      try {
        this.tick()
      } catch {
        this.log('AUTOMATION_TICK_FAILED', undefined, 'error')
      }
    }, 1000).unref()
  }
  private saveSchedule(
    def: AutomationDefinition,
    signature: string,
    personal?: AutomationSchedule
  ): Schedule {
    const schedule = personal ?? def.defaultSchedule
    if (!schedule) throw new InputError('INVALID_AUTOMATION')
    if (!allowsSchedule(def, schedule)) {
      if (def.eventOnly) throw new InputError('EVENT_REQUIRED', 403)
      throw new InputError('INVALID_AUTOMATION')
    }
    const settings: Schedule = { schedule, nextAt: nextAt(schedule, Date.now()) }
    if (!personal) settings.followsDefault = true
    this.db.save(def.id, signature, settings)
    return settings
  }
  private restoreSchedule(def: AutomationDefinition, signature: string): Schedule {
    const saved = this.db.load(def.id)
    const settings = saved && storedSchedule.safeParse(saved.settings).data
    // Only an explicit code default may follow a revised target without re-enabling.
    // Never infer this from a personal schedule that happens to match the default.
    if (!saved || settings?.followsDefault) {
      if (!def.defaultSchedule) {
        if (saved) this.db.removeSchedule(def.id)
        return { schedule: { kind: 'manual' } }
      }
      if (
        settings &&
        saved?.signature === signature &&
        isDeepStrictEqual(settings.schedule, def.defaultSchedule)
      )
        return settings
      return this.saveSchedule(def, signature)
    }
    if (settings?.schedule.kind === 'manual') return settings
    if (settings && saved.signature === signature && allowsSchedule(def, settings.schedule)) return settings
    // Persist the stop so even rolling back a plugin cannot silently restore an old grant.
    const disabled = { schedule: { kind: 'manual' }, needsReview: true } as const
    this.db.save(def.id, signature, disabled)
    this.log('AUTOMATION_REVIEW_REQUIRED', undefined, 'warn')
    return disabled
  }
  private log(code: string, traceId?: string, level: 'info' | 'error' | 'warn' = 'info') {
    try {
      this.options.monitor.system(code, level, { traceId })
    } catch {
      /* Logging cannot replay a trigger. */
    }
  }
  private recover() {
    for (const run of this.db.active()) {
      const rule = this.rules.get(run.id)
      const last = this.options.executor.checkpoint(run.traceId)
      if (last && last.status !== 'waiting' && last.status !== 'running') {
        this.db.settle(run, last.status, last.code)
      } else if (!rule || rule.signature !== run.signature || !last || last.code === 'CONFIRM_REQUIRED') {
        // Never issue a second approval after restart or guess whether a missing checkpoint ran.
        this.finish(run, 'blocked', last?.code === 'CONFIRM_REQUIRED' ? 'CONFIRM_INTERRUPTED' : 'NEEDS_HUMAN')
      } else {
        this.execute(rule, run, true)
      }
    }
  }

  private signal(traceId: string, expiresAt: number) {
    const taskId = this.options.monitor.tasks.get(traceId)?.id
    if (!taskId) return
    try {
      this.options.onApproval?.({ sessionId: 'automation', taskId, expiresAt })
    } catch {
      /* UI is optional. */
    }
  }
  private finish(run: RunRow, status: AutomationRun['status'], code: string) {
    this.options.monitor.setTaskTitle(run.traceId, undefined)
    this.db.settle(run, status, code)
    if (this.pending.delete(run.traceId)) this.signal(run.traceId, 0)
    this.log(
      status === 'completed' ? 'AUTOMATION_FINISHED' : 'AUTOMATION_STOPPED',
      run.traceId,
      status === 'completed' ? 'info' : 'warn'
    )
  }
  private watch(run: RunRow, job: Promise<ExecutionResult>) {
    void job
      .then(
        (result) => {
          if (this.closed) return
          if (result.pending) {
            this.pending.set(run.traceId, result.pending)
            this.signal(run.traceId, result.pending.expiresAt)
          } else this.finish(run, result.status, result.code)
        },
        () => {
          if (!this.closed) this.finish(run, 'blocked', 'NEEDS_HUMAN')
        }
      )
      .catch(() => this.log('AUTOMATION_STORE_FAILED', run.traceId, 'error'))
  }
  private execute(rule: Rule, run: RunRow, resume = false) {
    const def = rule.definition
    this.log(resume ? 'AUTOMATION_RESUMED' : 'AUTOMATION_STARTED', run.traceId)
    const origin: AutomationOrigin = Object.freeze({
      trigger: run.trigger,
      source: run.source,
      startedAt: run.startedAt,
      eventId: run.eventId ?? run.traceId,
      code: run.trigger === 'event' ? def.event!.code : 'AUTOMATION_RUN'
    })
    let args: Record<string, unknown>
    try {
      args = def.args ? def.args(origin) : {}
    } catch {
      this.finish(run, 'blocked', 'INVALID_INPUT')
      return
    }
    const request = { type: def.type, name: def.name, args }
    const options = {
      actor: run.trigger === 'manual' ? ('human' as const) : ('schedule' as const),
      entry: 'schedule' as const,
      sessionId: 'automation:' + run.traceId
    }
    const executor = this.options.executor
    this.options.monitor.setTaskTitle(run.traceId, def.title)
    this.watch(
      run,
      resume
        ? executor.resume(run.traceId, request, options)
        : executor.invoke(request, { ...options, traceId: run.traceId })
    )
  }

  private launch(
    rule: Rule,
    trigger: AutomationRun['trigger'],
    eventId?: string,
    following?: Schedule
  ): RunRow {
    const def = rule.definition
    if (this.db.active().length >= maxActive || (trigger !== 'event' && this.db.active(def.id).length))
      throw new InputError('AUTOMATION_BUSY', 409)
    const run: RunRow = {
      id: def.id,
      traceId: randomUUID(),
      signature: rule.signature,
      trigger,
      source: trigger === 'event' ? def.event!.source : 'workspace',
      eventId: eventId ?? null,
      startedAt: Date.now(),
      endedAt: null,
      status: 'running',
      code: 'AUTOMATION_STARTED'
    }
    const key = eventId ? digest([def.event!.source, def.event!.code, eventId]) : null
    this.db.add(run, key, following)
    if (following) rule.settings = following
    this.execute(rule, run)
    return run
  }

  /** Evaluate local wall time once. Coalesce missed ticks, never backfill unattended work. */
  tick(now = Date.now()) {
    if (this.closed) return
    this.expire()
    for (const rule of this.rules.values()) {
      const { schedule, nextAt: due } = rule.settings
      if (!due || due > now || (schedule.kind !== 'interval' && schedule.kind !== 'daily')) continue
      const following = { ...rule.settings, nextAt: nextAt(schedule, now) }
      if (
        now - due >= 60_000 ||
        this.db.active(rule.definition.id).length ||
        this.db.active().length >= maxActive
      ) {
        this.db.save(rule.definition.id, rule.signature, following)
        rule.settings = following
        this.log('AUTOMATION_SKIPPED', undefined, 'warn')
      } else this.launch(rule, schedule.kind, undefined, following)
    }
  }
  private expire() {
    if (!this.pending.size) return
    this.options.executor.expire()
    for (const run of this.db.active()) {
      if (!this.pending.has(run.traceId)) continue
      const last = this.options.executor.checkpoint(run.traceId)
      if (last && last.status === 'rejected') this.finish(run, last.status, last.code)
    }
  }

  private view(run: RunRow): AutomationRun {
    const task = this.options.monitor.tasks.get(run.traceId)
    const event = task?.events.at(-1)
    const pending = this.pending.get(run.traceId)
    const def = this.rules.get(run.id)?.definition
    // Receipts must reflect a committed executor checkpoint, never an external monitor update.
    const checkpoint = run.endedAt === null ? this.options.executor.checkpoint(run.traceId) : undefined
    const status = checkpoint?.status ?? run.status
    return {
      id: run.id,
      traceId: run.traceId,
      taskId: task?.id,
      source: run.source,
      trigger: run.trigger,
      startedAt: run.startedAt,
      endedAt: run.endedAt ?? undefined,
      status,
      code: checkpoint?.code ?? run.code,
      op: event?.op,
      path: task?.events.filter((step, i, steps) => step.op !== steps[i - 1]?.op).map((step) => step.op),
      usage: this.options.monitor.usageFor(run.traceId),
      wait: event?.wait,
      pending: pending && { id: pending.id, expiresAt: pending.expiresAt, details: pending.details },
      feedback:
        def?.feedback &&
        run.endedAt !== null &&
        (this.rules.get(run.id)?.signature === run.signature || ruleSignature(def) === run.signature)
          ? status === 'completed' && run.code === 'TOOL_COMPLETED'
            ? 'sent'
            : 'unknown'
          : undefined
    }
  }
  private snapshot(receipt?: AutomationSnapshot['receipt']): AutomationSnapshot {
    const active = this.db.active()
    return {
      rules: Array.from(this.rules.values(), ({ definition: d, settings, collection }) => ({
        id: d.id,
        title: d.title,
        description: d.description,
        demo: d.demo,
        guide: d.guide,
        eventOnly: d.eventOnly,
        event: d.event && { ...d.event },
        collection: collection && structuredClone(collection),
        ...settings,
        defaultSchedule: d.defaultSchedule,
        followsDefault: d.defaultSchedule && !!settings.followsDefault,
        active: active.filter((r) => r.id === d.id).length
      })),
      runs: [...active.reverse(), ...this.db.history()].map((row) => this.view(row)),
      receipt
    }
  }
  private eventRule(source: string, code: string) {
    return [...this.rules.values()].find(
      ({ definition: d, settings: s }) =>
        s.schedule.kind === 'event' && d.event?.source === source && d.event.code === code
    )
  }
  /** Collectors may request active aliases before reading, never labels or other rules. */
  groups(value: unknown) {
    if (this.closed) throw new InputError('AUTOMATION_CLOSED', 503)
    const request = groupRequest.safeParse(value)
    if (!request.success) throw new InputError('INVALID_TRIGGER')
    const { source, code } = request.data
    return { groups: this.eventRule(source, code)?.collection?.selected.slice() ?? [] }
  }
  handle(value: unknown): AutomationSnapshot {
    if (this.closed) throw new InputError('AUTOMATION_CLOSED', 503)
    const parsed = command.safeParse(value)
    if (!parsed.success) throw new InputError('INVALID_AUTOMATION')
    this.expire()
    const input = parsed.data
    if (input.type === 'list') return this.snapshot()
    if (input.type === 'decide') {
      const action = this.pending.get(input.traceId)
      const run = this.db.active().find((r) => r.traceId === input.traceId)
      if (!action || !run || action.id !== input.approvalId) throw new InputError('CONFIRM_INVALID', 409)
      this.pending.delete(input.traceId)
      this.signal(input.traceId, 0)
      this.watch(run, this.options.executor.decide(action.id, input.decision, 'automation:' + run.traceId))
      return this.snapshot()
    }
    if (input.type === 'trigger') {
      const rule = this.eventRule(input.source, input.code)
      if (!rule) throw new InputError('TRIGGER_DISABLED', 403)
      // Selection may change between polling and delivery, including a retry.
      const allowed =
        input.group === undefined ? !rule.collection : rule.collection?.selected.includes(input.group)
      if (!allowed) throw new InputError('GROUP_NOT_ALLOWED', 403)
      const existing = this.db.existing(digest([input.source, input.code, input.eventId]))
      const row = existing ?? this.launch(rule, 'event', input.eventId)
      const { traceId, status, code } = this.view(row)
      return this.snapshot({ traceId, status, code, duplicate: !!existing })
    }
    const rule = this.rules.get(input.id)
    if (!rule) throw new InputError('UNKNOWN_AUTOMATION', 404)
    if (input.type === 'setGroups') {
      setGroups(this.db, rule, input)
      return this.snapshot()
    }
    if (input.type === 'run') {
      if (rule.definition.eventOnly) throw new InputError('EVENT_REQUIRED', 403)
      const row = this.launch(rule, 'manual')
      const { traceId, status, code } = this.view(row)
      return this.snapshot({ traceId, status, code, duplicate: false })
    }
    // A retry or a second window should not move a running timer's deadline.
    if (input.type === 'resetSchedule' && rule.settings.followsDefault) return this.snapshot()
    const personal = input.type === 'configure' ? input.schedule : undefined
    rule.settings = this.saveSchedule(rule.definition, rule.signature, personal)
    return this.snapshot()
  }

  close() {
    if (this.closed) return
    clearInterval(this.timer)
    this.closed = true
    for (const traceId of this.pending.keys()) this.signal(traceId, 0)
    this.pending.clear()
    this.db.close()
  }
}
