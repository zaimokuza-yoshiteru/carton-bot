import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { Executor, ToolError, defineTool, defineFlow, type ExecutorOptions } from '../executor'
import { Journal } from '../local/journal'
import { Monitor, parseRegistry } from '../local/monitor'
import {
  AutomationService,
  nextAt,
  validateAutomations,
  type AutomationDefinition
} from '../workspace/automation'
import { demoAutomation } from '../workspace/demo-automation'
import { defineReleaseAutomation, type ReleaseAdapter } from '../workspace/automation-release'
import { AutomationStore } from '../workspace/automation-store'
import type { ApprovalNotice } from '../workspace/assistant'

const input = z.strictObject({ ref: z.string() })
const schema = {
  title: '验收',
  description: '检查状态',
  input,
  carton: { tool: 'checking', label: '检查', role: 'quality', action: 'read', stage: 4 }
} as const
const definition: AutomationDefinition = {
  id: 'test_release',
  title: { zh: '检查', en: 'Check' },
  description: { zh: '模拟检查', en: 'Sample check' },
  type: 'tool',
  name: 'status',
  event: { source: 'demo_feed', code: 'TICKET_READY' },
  args: (origin) => ({ ref: origin.eventId })
}
const trigger = { type: 'trigger', ...definition.event!, eventId: 'test_reference' }
const enable = { type: 'configure', id: definition.id, schedule: { kind: 'event' } }
const stop = { ...enable, schedule: { kind: 'manual' } }
const reset = { type: 'resetSchedule', id: definition.id }
const list = { type: 'list' }
const manual = { type: 'run', id: definition.id }
function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'carton-automation-'))
  const cleanup: (() => void)[] = []
  t.after(async () => {
    cleanup.forEach((close) => close())
    await sleep(10)
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  return (options: ExecutorOptions, defs = [definition]) => {
    let monitor: Monitor
    const executor = new Executor({
      database: join(home, 'executor.sqlite'),
      report: (step) => monitor.accept(step),
      onWait: (progress) => monitor.waitProgress(progress),
      ...options
    })
    monitor = new Monitor(parseRegistry(executor.registry()), new Journal(home))
    const approvals: ApprovalNotice[] = []
    const service = new AutomationService({
      home,
      monitor,
      executor,
      definitions: defs,
      onApproval: (n) => approvals.push(n)
    })
    const close = () => {
      service.close()
      executor.close()
    }
    cleanup.push(close)
    return { service, monitor, close, approvals, executor, home }
  }
}
async function until(check: () => boolean) {
  // The scheduler's wall clock may be frozen in a timer test.
  const end = performance.now() + 4000
  while (!check()) {
    if (performance.now() > end) assert.fail('Automation status timeout')
    await sleep(10)
  }
}
const read = (handler: () => string) => defineTool({ ...schema, name: 'status', level: 'read', handler })
const write = (handler: () => string, reconcile?: () => string) =>
  defineTool({
    ...schema,
    name: 'submit',
    level: 'write',
    carton: { ...schema.carton, action: 'submit' },
    confirm: () => ['test'],
    handler,
    reconcile
  })

const ops = { id: 'ops', title: { zh: '运维群', en: 'Operations' } }
const design = { id: 'design', title: { zh: '设计群', en: 'Design' } }
const scoped = {
  ...definition,
  event: definition.event!,
  defaultSchedule: { kind: 'event' as const },
  collection: { groups: [ops, design] }
}
const choose = { type: 'setGroups', id: definition.id, groups: ['design', 'ops'], expected: [] }
const beforePoll = { type: 'groups', ...scoped.event }

test('群组别名和双语名称有明确边界，目录不能预选或接受临时目标', (t) => {
  const maximum = Array.from({ length: 64 }, (_, i) => ({ ...ops, id: 'g' + String(i).padStart(47, '0') }))
  for (const groups of [
    [],
    [ops, ops],
    [{ ...ops, id: 'external:123' }],
    [{ ...ops, title: { zh: ' ', en: 'Operations' } }],
    [{ ...ops, title: { ...ops.title, en: 'Operations\nrestricted' } }],
    [{ ...ops, title: { ...ops.title, en: 'https://example.invalid' } }],
    [{ ...ops, title: { ...ops.title, en: 'a'.repeat(81) } }],
    [...maximum, design]
  ]) {
    assert.throws(() => validateAutomations([{ ...scoped, collection: { groups } }]), /采集规则/)
  }
  const preselected = { ...scoped.collection, selected: ['ops'] }
  assert.throws(() => validateAutomations([{ ...scoped, collection: preselected }]), /采集规则/)
  assert.throws(() => validateAutomations([{ ...scoped, event: undefined }]), /采集规则/)

  const { service } = fixture(t)({ tools: [read(() => 'ok')] }, [
    { ...scoped, collection: { groups: maximum } }
  ])
  const groups = maximum.map((group) => group.id)
  const selectAll = { ...choose, groups }
  for (const bad of [
    choose,
    { ...choose, groups: [groups[0], groups[0]] },
    { ...choose, groups: [...groups, 'extra'] },
    { ...choose, expected: undefined },
    { ...selectAll, schedule: { kind: 'event' } }
  ]) {
    assert.throws(() => service.handle(bad), /INVALID_AUTOMATION/)
  }
  const command = { ...selectAll, id: 'g'.repeat(48), expected: groups }
  assert.ok(Buffer.byteLength(JSON.stringify(command)) <= 8192)
  const result = service.handle(selectAll)
  result.rules[0].collection!.selected.length = 0
  assert.deepEqual(service.groups(beforePoll).groups, groups)
})

test('刷新目录保留有效选择，移除的别名、撤回的目标和旧版本不能自动恢复', (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'ok')] }
  const first = create(options, [scoped])
  first.service.handle(choose)
  assert.deepEqual(first.service.groups(beforePoll).groups, ['ops', 'design'])
  first.close()
  const renamed = { ...ops, title: { zh: '值守群', en: 'On call' } }
  const next = create(options, [{ ...scoped, collection: { groups: [renamed] } }])
  assert.deepEqual(next.service.groups(beforePoll).groups, ['ops'])
  next.close()
  const restored = create(options, [scoped])
  assert.deepEqual(restored.service.groups(beforePoll).groups, ['ops'])
  restored.close()
  for (const changed of [
    { ...scoped, version: 'v2' },
    { ...scoped, event: { ...scoped.event, code: 'DIFFERENT' } },
    { ...scoped, event: { ...scoped.event, source: 'other' } },
    { ...scoped, name: 'unavailable' }
  ]) {
    const revised = create(options, [changed])
    assert.deepEqual(revised.service.groups({ type: 'groups', ...changed.event }).groups, [])
    revised.close()
    const rollback = create(options, [scoped])
    assert.deepEqual(rollback.service.groups(beforePoll).groups, [])
    rollback.service.handle(choose)
    rollback.close()
  }
})

test('损坏或被替换的群组选择不会放行，清空不影响原有触发计划', (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'ok')] }
  for (const aliases of ['[', '["design"]']) {
    const first = create(options, [scoped])
    first.service.handle({ ...choose, groups: ['ops'] })
    first.close()
    const db = new DatabaseSync(join(first.home, 'automation.sqlite'))
    try {
      db.prepare('UPDATE group_selections SET aliases=?').run(aliases)
    } finally {
      db.close()
    }
    const next = create(options, [scoped])
    assert.deepEqual(next.service.groups(beforePoll).groups, [])
    assert.equal(next.service.handle(list).rules[0].schedule.kind, 'event')
    assert.throws(() => next.service.handle({ ...trigger, group: 'design' }), /GROUP_NOT_ALLOWED/)
    next.close()
  }
})

test('代码默认值与页面共用时间、事件来源和专用规则限制，恢复命令不能自带计划', (t) => {
  const daily = { kind: 'daily', time: '09:30' } as const
  const event = { kind: 'event' } as const
  for (const rule of [
    { ...definition, defaultSchedule: { kind: 'interval' as const, minutes: 0 } },
    { ...definition, defaultSchedule: { ...daily, time: '24:00' } },
    { ...definition, defaultSchedule: { ...event, source: 'new_feed' } },
    { ...definition, defaultSchedule: event, event: undefined },
    { ...definition, defaultSchedule: daily, eventOnly: true }
  ])
    assert.throws(() => validateAutomations([rule]), /默认触发方式无效/)

  const { service } = fixture(t)({ tools: [read(() => 'ok')] })
  assert.throws(() => service.handle(reset), /INVALID_AUTOMATION/)
  assert.throws(() => service.handle({ ...reset, schedule: event }), /INVALID_AUTOMATION/)
  assert.throws(() => service.handle(trigger), /TRIGGER_DISABLED/)
})

test('默认事件首次启动即接收，升级自动跟随，个人停用持续到主动恢复且保留防重记录', async (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'ok')] }
  const event = { kind: 'event' } as const
  const rule = { ...definition, defaultSchedule: event, eventOnly: true }
  const first = create(options, [rule])
  assert.throws(() => first.service.handle(manual), /EVENT_REQUIRED/)
  const receipt = first.service.handle(trigger).receipt!
  assert(!receipt.duplicate)
  await until(() => !!first.service.handle(list).runs[0].endedAt)
  first.close()

  const second = create(options, [{ ...rule, version: 'v2' }])
  const current = second.service.handle(list).rules[0]
  assert.deepEqual(current.defaultSchedule, event)
  assert.deepEqual(current.schedule, event)
  assert.equal(current.followsDefault, true)
  assert(!current.needsReview)
  assert.equal(second.service.handle(trigger).receipt?.traceId, receipt.traceId)
  assert.equal(second.service.handle(stop).rules[0].followsDefault, false)
  second.close()

  const { service } = create(options, [{ ...rule, version: 'v3' }])
  assert.equal(service.handle(list).rules[0].schedule.kind, 'manual')
  assert.throws(() => service.handle(trigger), /TRIGGER_DISABLED/)
  assert.equal(service.handle(reset).rules[0].followsDefault, true)
  assert.equal(service.handle(trigger).receipt?.duplicate, true)
})

test('代码定时计划保留到期时间和跟随状态，修改时重排，移除后停止', async (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'ok')] }
  const interval = { kind: 'interval', minutes: 15 } as const
  const rule = { ...definition, defaultSchedule: interval }
  const start = new Date(2026, 0, 1, 8).getTime()
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const first = create(options, [rule])
  const due = start + 15 * 60_000
  assert.equal(first.service.handle(list).rules[0].nextAt, due)
  first.close()

  t.mock.timers.tick(60_000)
  const second = create(options, [rule])
  assert.equal(second.service.handle(list).rules[0].nextAt, due)
  assert.equal(second.service.handle(reset).rules[0].nextAt, due)
  second.service.tick(due)
  await until(() => !!second.service.handle(list).runs[0]?.endedAt)
  assert(second.service.handle(list).rules[0].followsDefault)
  second.service.tick(due + 16 * 60_000)
  assert.equal(second.service.handle(list).runs.length, 1)
  assert(second.service.handle(list).rules[0].followsDefault)
  second.close()

  const daily = { kind: 'daily', time: '09:30' } as const
  const third = create(options, [{ ...definition, defaultSchedule: daily }])
  assert.equal(third.service.handle(list).rules[0].nextAt, nextAt(daily, Date.now()))
  third.close()
  const fourth = create(options)
  assert.equal(fourth.service.handle(list).rules[0].schedule.kind, 'manual')
  fourth.service.tick(nextAt(daily, Date.now()))
  assert.equal(fourth.service.handle(list).runs.length, 1)
  fourth.close()
  const final = create(options, [rule])
  assert.equal(final.service.handle(list).rules[0].nextAt, nextAt(interval, Date.now()))
})

test('既有个人计划即使与代码相同也不自动跟随，变更后仍需确认', (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'ok')] }
  const event = { kind: 'event' } as const
  const first = create(options)
  first.service.handle(enable)
  first.close()
  const second = create(options, [{ ...definition, defaultSchedule: event }])
  assert.equal(second.service.handle(list).rules[0].followsDefault, false)
  second.close()
  const next = create(options, [{ ...definition, defaultSchedule: event, version: 'v2' }])
  assert(next.service.handle(list).rules[0].needsReview)
  next.close()
  const { service } = create(options, [{ ...definition, defaultSchedule: event }])
  assert(service.handle(list).rules[0].needsReview)
  assert.throws(() => service.handle(trigger), /TRIGGER_DISABLED/)
  assert(!service.handle(reset).rules[0].needsReview)
})

test('个人定时优先于新默认值，恢复后持续跟随代码', (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'ok')] }
  const first = create(options, [{ ...definition, defaultSchedule: { kind: 'manual' } }])
  assert(first.service.handle(list).rules[0].followsDefault)
  const interval = { kind: 'interval', minutes: 30 }
  const personal = first.service.handle({ ...enable, schedule: interval }).rules[0]
  first.close()
  const next = create(options, [{ ...definition, defaultSchedule: { kind: 'event' } }])
  const current = next.service.handle(list).rules[0]
  assert.deepEqual(current.schedule, interval)
  assert.equal(current.nextAt, personal.nextAt)
  assert.equal(current.followsDefault, false)
  assert.equal(next.service.handle(reset).rules[0].nextAt, undefined)
  next.close()
  const daily = { kind: 'daily', time: '12:30' } as const
  const final = create(options, [{ ...definition, defaultSchedule: daily }])
  assert.deepEqual(final.service.handle(list).rules[0].schedule, daily)
})

test('跟随标记与待核对同时出现时保持停用，防止异常存储激活默认计划', (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'ok')] }
  const first = create(options)
  first.close()
  const db = new AutomationStore(join(first.home, 'automation.sqlite'))
  db.save(definition.id, 'old', { schedule: { kind: 'manual' }, followsDefault: true, needsReview: true })
  db.close()
  const { service } = create(options, [{ ...definition, defaultSchedule: { kind: 'event' } }])
  assert(service.handle(list).rules[0].needsReview)
  assert.throws(() => service.handle(trigger), /TRIGGER_DISABLED/)
})

test('默认触发受执行权限和审批约束，更新后不恢复未决审批', async (t) => {
  const create = fixture(t)
  const tools = [write(() => assert.fail('未批准写入'))]
  const rule: AutomationDefinition = { ...definition, name: 'submit', defaultSchedule: { kind: 'event' } }
  const disabled = create({ tools }, [rule])
  assert.throws(() => disabled.service.handle(trigger), /TRIGGER_DISABLED/)
  disabled.close()
  const options: ExecutorOptions = { tools, levels: ['write'], approvalRequired: true }
  const active = create(options, [rule])
  active.service.handle(trigger)
  await until(() => !!active.service.handle(list).runs[0].pending)
  active.close()
  const { service } = create(options, [{ ...rule, version: 'v2' }])
  const snapshot = service.handle(list)
  assert.equal(snapshot.rules[0].schedule.kind, 'event')
  assert.equal(snapshot.runs[0].code, 'CONFIRM_INTERRUPTED')
})

test('按已启用来源、固定码、流转 ID 去重，跨重启可读取同一回执且不再暴露旧任务号', async (t) => {
  const create = fixture(t)
  const observed: string[] = []
  const options = {
    tools: [
      defineTool({
        ...schema,
        name: 'status',
        level: 'read',
        handler: ({ ref }) => {
          observed.push(ref)
          return 'ok'
        }
      })
    ]
  }
  const a = create(options)
  assert.throws(() => a.service.handle(trigger), /TRIGGER_DISABLED/)
  a.service.handle(enable)
  for (const altered of [
    { ...trigger, source: 'rogue' },
    { ...trigger, code: 'OTHER' }
  ])
    assert.throws(() => a.service.handle(altered), /TRIGGER_DISABLED/)
  for (const altered of [
    { ...trigger, args: {} },
    { ...trigger, target: 'different' },
    { ...trigger, eventId: 'free text' }
  ])
    assert.throws(() => a.service.handle(altered), /INVALID_AUTOMATION/)
  const first = a.service.handle(trigger)
  assert.equal(first.receipt!.duplicate, false)
  assert.equal(a.service.handle(trigger).receipt!.duplicate, true)
  await until(() => !!a.service.handle(list).runs[0].endedAt)
  assert.equal(a.service.handle(list).runs[0].taskId, 'CB-1')
  assert(!JSON.stringify(a.service.handle(list)).includes(trigger.eventId))
  a.close()
  const b = create(options)
  const repeated = b.service.handle(trigger)
  assert.deepEqual(repeated.receipt, {
    traceId: first.receipt!.traceId,
    status: 'completed',
    code: 'TOOL_COMPLETED',
    duplicate: true
  })
  assert.equal(repeated.runs[0].taskId, undefined)
  assert.deepEqual(observed, [trigger.eventId])
  assert.equal(b.monitor.tasks.size, 0)
  b.close()
  const c = create(options, [{ ...definition, version: 'new' }])
  assert.equal(c.service.handle(list).rules[0].schedule.kind, 'manual')
})

test('业务错误贯穿流程、日志和自动化回执，重启后重复触发也只返回原失败结果', async (t) => {
  const create = fixture(t)
  const code = 'INDEX_NOT_READY'
  let attempts = 0
  const flow = defineFlow({
    name: 'lookup',
    title: '查询',
    description: '检查索引后查询',
    input,
    steps: [{ id: 'inspect', tool: 'status', args: (args) => args }]
  })
  const options: ExecutorOptions = {
    tools: [
      read(() => {
        attempts++
        throw Object.assign(new ToolError(code), { message: 'private' })
      })
    ],
    flows: [flow],
    errors: { [code]: { title: { zh: '索引尚未就绪', en: 'Index not ready' }, retryable: true } }
  }
  const definitions: AutomationDefinition[] = [
    { ...definition, name: flow.name, type: 'flow', feedback: true }
  ]
  const first = create(options, definitions)
  first.service.handle(enable)
  const { traceId } = first.service.handle(trigger).receipt!
  await until(() => !!first.service.handle(list).runs[0].endedAt)
  const run = first.service.handle(list).runs[0]
  assert.equal(run.status, 'failed')
  assert.equal(run.code, code)
  assert.equal(run.feedback, 'unknown')
  assert(first.monitor.journal.recent.some((row) => row.traceId === traceId && row.code === code))
  assert.doesNotMatch(JSON.stringify([run, first.monitor.journal.recent]), /private/)
  first.close()
  const next = create(options, definitions)
  assert.deepEqual(next.service.handle(trigger).receipt, { traceId, status: 'failed', code, duplicate: true })
  assert.equal(attempts, 1)
})

test('演练说明只接受双语短文本，修改说明不改变已启用规则', (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'ok')] }
  const first = create(options)
  first.service.handle(enable)
  first.close()
  const guide = {
    input: { zh: '虚构事件', en: 'Sample event' },
    expected: { zh: '检查通过', en: 'Checks passed' }
  }
  const second = create(options, [{ ...definition, guide }])
  const rule = second.service.handle(list).rules[0]
  assert.deepEqual(rule.guide, guide)
  assert.equal(rule.schedule.kind, 'event')
  assert(!rule.needsReview)
  for (const en of ['  ', 'x'.repeat(241)]) {
    const invalid = { ...guide, expected: { ...guide.expected, en } }
    assert.throws(() => validateAutomations([{ ...definition, guide: invalid }]))
  }
})

test('同名能力从只读变为可写时停用旧计划，重新保存后仍沿用事件去重记录', async (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'ok')] }
  const first = create(options)
  first.service.handle(enable)
  const { traceId } = first.service.handle(trigger).receipt!
  await until(() => !!first.service.handle(list).runs[0].endedAt)
  first.close()

  let writes = 0
  const replacement: ExecutorOptions = {
    tools: [
      defineTool({
        ...schema,
        name: 'status',
        level: 'write',
        confirm: () => ['确认'],
        handler: () => {
          writes++
          return 'ok'
        }
      })
    ],
    levels: ['write'],
    approvalRequired: false
  }
  const next = create(replacement)
  const snapshot = next.service.handle(list)
  assert.equal(snapshot.rules[0].schedule.kind, 'manual')
  assert.equal(snapshot.rules[0].needsReview, true)
  assert.equal(snapshot.runs[0].status, 'completed')
  assert(next.monitor.journal.recent.some((row) => row.code === 'AUTOMATION_REVIEW_REQUIRED'))
  assert.throws(() => next.service.handle(trigger), /TRIGGER_DISABLED/)
  next.close()
  const rollback = create(options)
  assert.equal(rollback.service.handle(list).rules[0].needsReview, true)
  assert.throws(() => rollback.service.handle(trigger), /TRIGGER_DISABLED/)
  rollback.close()
  const reviewed = create(replacement)
  assert(!reviewed.service.handle(enable).rules[0].needsReview)
  const receipt = reviewed.service.handle(trigger).receipt!
  assert(receipt.duplicate)
  assert.equal(receipt.traceId, traceId)
  assert.equal(writes, 0)
  reviewed.service.handle({ ...trigger, eventId: 'new_reference' })
  await until(() => !reviewed.service.handle(list).rules[0].active)
  assert.equal(writes, 1)
})

test('旧版未绑定目标的定时配置不能自动执行，确认仅手动后不再提示', (t) => {
  const create = fixture(t)
  const options = { tools: [read(() => 'unexpected')] }
  const first = create(options)
  first.close()
  const db = new AutomationStore(join(first.home, 'automation.sqlite'))
  const due = Date.now() + 60_000
  db.save(definition.id, 'old', { schedule: { kind: 'interval', minutes: 1 }, nextAt: due })
  db.close()
  const second = create(options)
  second.service.tick(due)
  const snapshot = second.service.handle(list)
  assert.equal(snapshot.runs.length, 0)
  assert.equal(snapshot.rules[0].needsReview, true)
  assert.equal(snapshot.rules[0].nextAt, undefined)
  second.service.handle({ ...enable, schedule: { kind: 'manual' } })
  second.close()
  assert(!create(options).service.handle(list).rules[0].needsReview)
})

test('间隔和本地每日调度不并发、不补跑过期槽位，手动模式会取消后续计划', async (t) => {
  let count = 0
  const { service } = fixture(t)({
    tools: [
      read(() => {
        count++
        return 'ok'
      })
    ]
  })
  for (const schedule of [
    { kind: 'interval', minutes: 0 },
    { kind: 'interval', minutes: 0.5 },
    { kind: 'daily', time: '24:01' }
  ]) {
    assert.throws(() => service.handle({ ...enable, schedule }), /INVALID_AUTOMATION/)
  }
  const first = service.handle({ ...enable, schedule: { kind: 'interval', minutes: 10 } }).rules[0].nextAt!
  const last = () => service.handle(list).rules[0]
  service.tick(first - 1)
  assert.equal(count, 0)
  service.tick(first)
  assert.throws(() => service.handle(manual), /AUTOMATION_BUSY/)
  service.tick(first + 600000)
  await until(() => !last().active)
  assert.equal(count, 1)
  service.tick(first + 3000000)
  assert.equal(count, 1)
  const now = new Date(2026, 0, 1, 14, 45)
  assert.equal(nextAt({ kind: 'daily', time: '14:45' }, +now), +new Date(2026, 0, 2, 14, 45))
  const daily = service.handle({ ...enable, schedule: { kind: 'daily', time: '09:30' } }).rules[0]
  service.tick(daily.nextAt)
  await until(() => !last().active)
  assert.equal(count, 2)
  service.handle({ ...enable, schedule: { kind: 'manual' } })
  assert.equal(last().nextAt, undefined)
  service.tick(first + 6 * 86400000)
  assert.equal(count, 2)
})

test('自动化使用同一执行器和确认策略，审批绑定该次运行，决定后撤回可信卡片', async (t) => {
  let calls = 0
  const create = fixture(t)
  const tools = [
    write(() => {
      calls++
      return 'ok'
    })
  ]
  const definitions = [{ ...definition, name: 'submit' }]
  const disabled = create({ tools }, definitions)
  assert.equal(disabled.service.handle(list).rules.length, 0)
  assert.throws(() => disabled.service.handle(manual), /UNKNOWN_AUTOMATION/)
  disabled.close()
  const { service, approvals } = create({ tools, levels: ['write'], approvalRequired: true }, definitions)
  service.handle(enable)
  service.handle(trigger)
  const current = () => service.handle(list).runs[0]
  await until(() => !!current().pending)
  assert.equal(calls, 0)
  assert.equal(approvals[0].sessionId, 'automation')
  assert.equal(approvals[0].taskId, 'CB-1')
  const confirm = {
    type: 'decide',
    traceId: current().traceId,
    approvalId: current().pending!.id,
    decision: 'approved'
  }
  assert.throws(() => service.handle({ ...confirm, traceId: confirm.approvalId }), /CONFIRM_INVALID/)
  service.handle(confirm)
  assert.throws(() => service.handle(confirm), /CONFIRM_INVALID/)
  await until(() => current().status === 'completed')
  assert.equal(approvals.at(-1)!.expiresAt, 0)
  assert.equal(calls, 1)
})

test('关闭期间未决定的审批不重新签发或自动批准', async (t) => {
  const create = fixture(t)
  const options: ExecutorOptions = { tools: [write(() => assert.fail())], levels: ['write'] }
  const definitions = [{ ...definition, name: 'submit' }]
  const a = create(options, definitions)
  a.service.handle(manual)
  await until(() => !!a.service.handle(list).runs[0].pending)
  a.close()
  const b = create({ ...options, approvalRequired: false }, definitions)
  assert.equal(b.service.handle(list).runs[0].code, 'CONFIRM_INTERRUPTED')
  assert.equal(b.approvals.length, 0)
})

for (const verify of [true, false]) {
  test('重启时只查询已有写入，核对' + (verify ? '通过后继续等待' : '未知时阻断且不重发'), async (t) => {
    const create = fixture(t)
    let sent = 0,
      ready = false
    const tools = [
      write(
        () => {
          sent++
          return 'stored'
        },
        verify ? () => 'stored' : undefined
      ),
      read(() => (ready ? 'ok' : 'waiting'))
    ]
    const flow = defineFlow({
      name: 'release',
      title: '发布',
      description: '仅测试',
      input,
      steps: [
        { id: 'submit', tool: 'submit', args: (x) => x },
        {
          id: 'status',
          tool: 'status',
          args: (x) => x,
          wait: { everyMs: 20, timeoutMs: 30000, until: (state) => state === 'ok' }
        }
      ]
    })
    const options: ExecutorOptions = {
      tools,
      levels: ['read', 'write'],
      flows: [flow],
      approvalRequired: false
    }
    const definitions: AutomationDefinition[] = [{ ...definition, type: 'flow', name: flow.name }]
    const a = create(options, definitions)
    const first = a.service.handle(manual).receipt!.traceId
    await until(() => (a.service.handle(list).runs[0].wait?.polls ?? 0) > 2)
    a.close()
    await sleep(30)
    ready = true
    const b = create(options, definitions)
    const current = () => b.service.handle(list).runs[0]
    await until(() => !!current().endedAt)
    assert.equal(current().traceId, first)
    assert.equal(current().code, verify ? 'TOOL_COMPLETED' : 'NEEDS_HUMAN')
    assert.equal(sent, 1)
  })
}

test('本地演示有工单、SIT、UAT、回执和多种模拟用量，示例日志能定位任务', async (t) => {
  const create = fixture(t)
  let monitor: Monitor
  const demo = demoAutomation(() => monitor)
  const session = create(demo, demo.automations)
  monitor = session.monitor
  assert(!session.executor.catalog().some((entry) => entry.name.startsWith('demo_')))
  // Freeze time at a controlled instant after all gates, avoiding a real seven-second wait.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const first = session.service.handle({ type: 'run', id: 'demo_release' })
  t.mock.timers.tick(10000)
  await sleep(15)
  const status = session.service.handle(list).runs[0]
  assert.equal(status.feedback, 'sent')
  const task = monitor.tasks.get(first.receipt!.traceId)!
  assert.deepEqual(
    [...new Set(task.events.map((e) => e.op.split('.')[1]))],
    ['ticket', 'start', 'sit', 'gate', 'uat', 'receipt']
  )
  assert.equal(task.usage?.totalTokens, 1280)
  session.service.handle({ type: 'run', id: 'demo_log' })
  await sleep(10)
  assert(monitor.journal.recent.some((row) => row.code === 'DEMO_SLOW_LOOKUP' && row.taskId === 'CB-2'))
})

test('同一工作目录不能启动两个调度器，退出即释放', async (t) => {
  const { service, close, home } = fixture(t)({ tools: [read(() => 'ok')] })
  const path = join(home, 'automation.sqlite')
  assert.throws(() => new AutomationStore(path), /locked/)
  assert.equal(service.handle(list).rules.length, 1)
  close()
  new AutomationStore(path).close()
})

function releaseFixture(t: TestContext, overrides: Partial<ReleaseAdapter> = {}) {
  const submitted: string[] = []
  let sent = false,
    polls = 0,
    gates = 0
  const keys = new Map<string, string>()
  const plugin = defineReleaseAutomation({
    id: definition.id,
    source: trigger.source,
    code: trigger.code,
    version: '1',
    everyMs: 10,
    timeoutMs: 3000,
    async resolve(ref) {
      assert.equal(ref.eventId, trigger.eventId)
      assert.equal(ref.source, trigger.source)
      return 'v42'
    },
    async state(job, stage) {
      assert.equal(job.revision, 'v42')
      if (!keys.has(stage)) keys.set(stage, job.idempotencyKey)
      assert.equal(keys.get(stage), job.idempotencyKey)
      if (stage === 'sit') return ++polls < 3 ? 'running' : 'succeeded'
      return submitted.includes('uat') ? 'succeeded' : 'missing'
    },
    async submit(job, stage) {
      assert.equal(job.idempotencyKey, keys.get(stage))
      submitted.push(stage)
    },
    async gate() {
      return ++gates === 1 ? 'waiting' : 'approved'
    },
    async receipt(job) {
      if (!keys.has('receipt')) keys.set('receipt', job.idempotencyKey)
      assert.equal(job.idempotencyKey, keys.get('receipt'))
      return sent ? 'sent' : 'missing'
    },
    async send(job) {
      assert.equal(job.eventId, trigger.eventId)
      assert.equal(job.source, trigger.source)
      assert.equal(job.revision, 'v42')
      assert.equal(job.idempotencyKey, keys.get('receipt'))
      submitted.push('receipt')
      sent = true
    },
    ...overrides
  })
  const { service, executor } = fixture(t)(
    { ...plugin, levels: ['read', 'write', 'send'], approvalRequired: false },
    plugin.automations
  )
  service.handle(enable)
  const current = () => service.handle(list).runs[0]
  return { submitted, keys, current, service, executor }
}

test('发布模板只接收规定事件，跟踪已发起的 SIT，放行后仅发起一次 UAT 并核对原始回执', async (t) => {
  const { service, executor, current, submitted, keys } = releaseFixture(t)
  assert.deepEqual(executor.catalog(), [])
  const request = { type: 'flow' as const, name: definition.id, args: { eventId: trigger.eventId } }
  assert(!executor.validate(request))
  assert.equal((await executor.invoke(request)).code, 'NOT_ALLOWED')
  assert.throws(() => service.handle(manual), /EVENT_REQUIRED/)
  assert.throws(
    () => service.handle({ ...enable, schedule: { kind: 'interval', minutes: 5 } }),
    /EVENT_REQUIRED/
  )
  service.handle(trigger)
  await until(() => !!current().endedAt)
  assert.equal(current().feedback, 'sent')
  assert.equal(new Set(keys.values()).size, 3)
  assert.equal(service.handle(trigger).receipt!.duplicate, true)
  assert.deepEqual(submitted, ['uat', 'receipt'])
})

test('发布模板遇到不确定的提交状态不重发、不推进', async (t) => {
  const { service, current, submitted } = releaseFixture(t, {
    async state() {
      return 'unknown'
    }
  })
  service.handle(trigger)
  await until(() => !!current().endedAt)
  assert.equal(current().feedback, 'unknown')
  assert.equal(service.handle(trigger).receipt!.duplicate, true)
  assert.deepEqual(submitted, [])
})

test('发布模板在放行条件改变时停止，写操作前不沿用旧结果', async (t) => {
  let approved = true
  const { service, current, submitted } = releaseFixture(t, {
    async gate() {
      if (!approved) return 'rejected'
      approved = false
      return 'approved'
    }
  })
  service.handle(trigger)
  await until(() => !!current().endedAt)
  assert.equal(current().status, 'failed')
  assert.deepEqual(submitted, [])
})

test('只读发布模板等待已有流水线，不要求写入、提交或回执权限', async (t) => {
  let exists = false
  const seen: string[] = []
  const adapter: ReleaseAdapter = {
    id: definition.id,
    source: trigger.source,
    code: trigger.code,
    version: '1',
    everyMs: 10,
    timeoutMs: 3000,
    trackOnly: ['sit', 'uat'],
    async resolve() {
      return 'v1'
    },
    async state(_, stage) {
      seen.push(stage)
      return exists ? 'succeeded' : 'missing'
    },
    async gate() {
      return 'approved'
    }
  }
  const pure = defineReleaseAutomation(adapter)
  assert.equal(pure.automations[0].defaultSchedule, undefined)
  const automatic = defineReleaseAutomation({ ...adapter, defaultSchedule: { kind: 'event' } })
  assert.deepEqual(automatic.automations[0].defaultSchedule, { kind: 'event' })
  assert(pure.tools.every((tool) => tool.level === 'read'))
  assert.throws(() => defineReleaseAutomation({ ...adapter, trackOnly: ['sit'] }), /submit/)
  assert.throws(() => defineReleaseAutomation({ ...adapter, async send() {} }), /receipt/)
  const create = fixture(t)
  const { service, close } = create({ ...pure, levels: ['read'] }, pure.automations)
  service.handle(enable)
  service.handle(trigger)
  const current = () => service.handle(list).runs[0]
  await until(() => seen.length >= 2)
  assert(seen.every((s) => s === 'sit'))
  assert.equal(current().status, 'waiting')
  exists = true
  await until(() => !!current().endedAt)
  assert.equal(current().status, 'completed')
  assert.equal(current().feedback, undefined)
  assert.equal(seen.at(-1), 'uat')
  close()
  const mixed = defineReleaseAutomation({
    ...adapter,
    trackOnly: ['sit'],
    async submit() {
      assert.fail()
    }
  })
  assert.deepEqual(
    mixed.tools.filter((tool) => tool.level === 'write').map((tool) => tool.carton.action),
    ['start_uat']
  )
  const updated = create({ ...mixed, levels: ['read', 'write'] }, mixed.automations)
  assert.equal(updated.service.handle(list).rules[0].schedule.kind, 'manual')
  assert.throws(() => updated.service.handle(trigger), /TRIGGER_DISABLED/)
})

test('自动化审批过期后立即收回提醒，原事件重投不重新请求授权', async (t) => {
  const { service, approvals } = fixture(t)(
    {
      tools: [write(() => assert.fail())],
      levels: ['write'],
      confirmationMs: 60000
    },
    [{ ...definition, name: 'submit' }]
  )
  service.handle(enable)
  service.handle(trigger)
  const current = () => service.handle(list).runs[0]
  await until(() => !!current().pending)
  const { id, expiresAt } = current().pending!
  t.mock.timers.enable({ apis: ['Date'], now: expiresAt })
  const receipt = service.handle(trigger).receipt!
  assert.equal(receipt.code, 'CONFIRM_EXPIRED')
  assert.equal(receipt.duplicate, true)
  assert.equal(current().pending, undefined)
  assert.deepEqual(
    approvals.map((x) => x.expiresAt),
    [expiresAt, 0]
  )
  assert.throws(
    () => service.handle({ type: 'decide', traceId: receipt.traceId, approvalId: id, decision: 'approved' }),
    /CONFIRM_INVALID/
  )
})

test('发送回执后无法确认送达时标为待核实，原事件重试不补发', async (t) => {
  let first = true
  const { service, current, submitted } = releaseFixture(t, {
    async receipt() {
      if (!first) return 'unknown'
      first = false
      return 'missing'
    },
    async send() {
      submitted.push('receipt')
    }
  })
  service.handle(trigger)
  await until(() => !!current().endedAt)
  assert.equal(current().feedback, 'unknown')
  assert.equal(current().code, 'VERIFY_FAILED')
  assert.equal(service.handle(trigger).receipt!.duplicate, true)
  assert.deepEqual(submitted, ['uat', 'receipt'])
})
