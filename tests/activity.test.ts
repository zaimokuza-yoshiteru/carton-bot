import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createReporter } from '../integrations/client'
import { Monitor, parseRegistry } from '../local/monitor'
import { Journal } from '../local/journal'
import { start } from '../local/server'
import { addUsage, parseUsage, type Notice } from '../src/core/activity'

const registry = {
  v: 1,
  sources: [
    { id: 'collector', name: 'Collector' },
    { id: 'worker', name: 'Worker' }
  ],
  tools: [
    {
      id: 'example',
      role: 'inbox',
      name: '示例',
      display: { en: { name: 'Example' } },
      actions: [
        ['read', '读取', 0, { display: { en: 'Read' } }],
        ['run', '运行', 4]
      ]
    }
  ]
}
function temp(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'carton-activity-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}
const create = (t: TestContext) => new Monitor(parseRegistry(registry), new Journal(temp(t)))
const base = { v: 1, source: 'collector', traceId: 'a', eventId: 'sample', code: 'REPORT_READY' }
const step = (seq: number, status = 'running', op = 'example.read') => ({
  ...base,
  kind: 'step',
  seq,
  status,
  op,
  eventId: 'e' + seq
})

test('通知跟随已接收的岗位变化和终态，同一操作连续轮询不重复提醒', (t) => {
  const monitor = create(t)
  const notices: Notice[] = []
  monitor.subscribeNotices(() => {
    throw Error('Unavailable')
  })
  monitor.subscribeNotices(async () => {
    throw Error('Unavailable')
  })
  const unsubscribe = monitor.subscribeNotices((notice) => notices.push(notice))
  monitor.accept(step(1))
  assert.equal(monitor.accept(step(1)).duplicate, true)
  monitor.accept(step(2))
  monitor.accept(step(3, 'running', 'example.run'))
  monitor.accept(step(4, 'waiting', 'example.run'))
  monitor.accept(step(5, 'waiting', 'example.run'))
  monitor.accept({
    ...step(6, 'completed', 'example.run'),
    count: 3,
    usage: { inputTokens: 4, outputTokens: 1 }
  })
  assert.throws(() => monitor.accept(step(7)), /TRACE_CLOSED/)
  assert.equal(notices[0].title, '示例 · 读取')
  assert.equal(notices[0].titles?.en, 'Example · Read')
  assert.equal(notices[1].title, '示例 · 运行')
  assert.ok(notices.every((n) => n.automatic && n.taskId === 'CB-1' && n.traceId === 'a'))
  assert.deepEqual(
    notices.map((n) => [n.phase, n.level]),
    [
      ['start', 'info'],
      ['progress', 'info'],
      ['waiting', 'info'],
      ['completed', 'success']
    ]
  )
  assert.equal(notices.at(-1)!.usage?.totalTokens, 5)
  assert.equal(notices.at(-1)!.count, 3)
  assert.ok(!('count' in monitor.journal.recent[0]))
  assert.ok(!('usage' in monitor.journal.recent[0]))
  for (const status of ['failed', 'rejected', 'blocked']) {
    monitor.accept({ ...step(1, status), eventId: status, traceId: status })
    assert.equal(notices.at(-1)!.level, 'failure')
    assert.equal(notices.at(-1)!.phase, status)
  }
  unsubscribe()
  monitor.accept({ ...base, kind: 'notify', level: 'success' })
  assert.equal(notices.length, 7)
})

test('用量按来源记录累计值，补报不退回、不改变终态与轨迹顺序、不会触发提醒', (t) => {
  const monitor = create(t)
  const notices: Notice[] = []
  monitor.subscribeNotices((notice) => notices.push(notice))
  monitor.accept({ ...step(1), usage: { inputTokens: 0 } })
  const task = monitor.tasks.get('a')!
  assert.deepEqual(task.usage, { inputTokens: 0 })
  monitor.recordUsage('a', 'collector', { inputTokens: 2, outputTokens: 1, acu: 0.1 })
  monitor.recordUsage('a', 'worker', { totalTokens: 8, acu: 0.2 })
  monitor.accept(step(2, 'completed'))
  monitor.accept({ ...step(1), traceId: 'b', eventId: 'other' })
  assert.deepEqual(task.usage, { inputTokens: 2, outputTokens: 1, totalTokens: 11, acu: 0.3 })
  const version = monitor.version
  const update = { ...base, kind: 'usage', usage: { totalTokens: 5, acu: 0.12 } }
  monitor.accept(update)
  const snapshot = monitor.snapshot(monitor.session, version)!
  assert.equal(snapshot.tasks.length, 1)
  assert.deepEqual(snapshot.order, ['CB-2', 'CB-1'])
  assert.deepEqual(task.usage, { inputTokens: 2, outputTokens: 1, totalTokens: 13, acu: 0.32 })
  assert.equal(task.events.length, 2)
  assert.equal(task.events[1].status, 'completed')
  assert.equal(notices.length, 3)
  assert.equal(notices[1].usage!.acu, 0.3)
  assert.ok(monitor.accept({ ...update, usage: { totalTokens: 33 } }).duplicate)
  monitor.accept({ ...update, eventId: 'older', usage: { totalTokens: 4 } })
  monitor.recordUsage('a', 'collector', { acu: 0.12 })
  monitor.recordUsage('a', 'collector', { totalTokens: -4 })
  monitor.recordUsage('a', 'unknown', { acu: 1 })
  assert.equal(monitor.snapshot(monitor.session, snapshot.version), null)
  assert.equal(monitor.journal.recent.length, 3)
  assert.doesNotMatch(monitor.journal.pending.join(''), /usage|Tokens|acu/)
})

test('先校验用量和提醒字段，再更新任务、序号和去重记录', (t) => {
  const monitor = create(t)
  for (const usage of [
    null,
    {},
    [],
    { inputTokens: 0.1 },
    { outputTokens: -1 },
    { totalTokens: 2147483648 },
    { totalTokens: '12' },
    { totalTokens: 1, inputTokens: 1, outputTokens: 2 },
    { acu: Infinity },
    { acu: NaN },
    { acu: 0.0000001 },
    { acu: -0.1 },
    { totalTokens: 1, partial: true },
    { acu: 1, details: 'example' }
  ]) {
    assert.throws(() => monitor.accept({ ...step(1), usage }), /INVALID_USAGE/)
    assert.throws(() => monitor.accept({ ...base, kind: 'usage', usage }), /INVALID_USAGE/)
  }
  assert.equal(monitor.version, 0)
  assert.equal(monitor.tasks.size, 0)
  const notice = { ...base, kind: 'notify', level: 'info' }
  assert.throws(() => monitor.accept(notice), /UNKNOWN_TRACE/)
  assert.throws(() => monitor.accept({ ...base, kind: 'usage', usage: { acu: 0 } }), /UNKNOWN_TRACE/)
  assert.equal(monitor.accept(step(1)).taskId, 'CB-1')
  for (const extra of [{ title: 'example' }, { body: 'example' }, { op: 'example.read' }, { durationMs: 4 }])
    assert.throws(() => monitor.accept({ ...notice, ...extra }), /UNSUPPORTED_FIELD/)
  assert.throws(() => monitor.accept({ ...notice, code: 'not a code' }), /INVALID_METADATA/)
  assert.throws(() => monitor.accept({ ...notice, level: 'warn' }), /INVALID_LEVEL/)
  assert.throws(() => monitor.accept({ ...notice, count: -1 }), /INVALID_COUNT/)
  assert.throws(() => monitor.accept({ ...step(2, 'completed'), count: 0.5 }), /INVALID_COUNT/)
  assert.throws(() => monitor.accept({ ...step(2, 'completed'), usage: { acu: -1 } }), /INVALID_USAGE/)
  assert.equal(monitor.accept(notice).duplicate, false)
  assert.equal(monitor.accept(step(2)).duplicate, false)
  assert.deepEqual(parseUsage({ acu: 0.000001 }), { acu: 0.000001 })
})

test('不同来源仅提供部分计量时标明已知下限，后续完整快照解除标记', (t) => {
  const monitor = create(t)
  monitor.accept(step(1))
  const amount = () => monitor.tasks.get('a')!.usage
  assert.deepEqual(addUsage({ inputTokens: 4 }, { totalTokens: 3 }), {
    inputTokens: 4,
    totalTokens: 7,
    partial: true
  })
  assert.deepEqual(addUsage({ totalTokens: 3 }, { inputTokens: 4 }), {
    inputTokens: 4,
    totalTokens: 7,
    partial: true
  })
  assert.deepEqual(addUsage({ outputTokens: 3 }, { inputTokens: 4 }), {
    inputTokens: 4,
    outputTokens: 3,
    totalTokens: 7,
    partial: true
  })
  monitor.recordUsage('a', 'collector', { inputTokens: 5 })
  monitor.recordUsage('a', 'collector', { totalTokens: 1 })
  assert.deepEqual(amount(), { inputTokens: 5, totalTokens: 5, partial: true })
  monitor.recordUsage('a', 'worker', { totalTokens: 100 })
  assert.deepEqual(amount(), { inputTokens: 5, totalTokens: 105, partial: true })
  monitor.recordUsage('a', 'collector', { outputTokens: 2 })
  assert.deepEqual(amount(), { inputTokens: 5, outputTokens: 2, totalTokens: 107 })
  monitor.recordUsage('a', 'worker', { totalTokens: 110, partial: true })
  assert.deepEqual(amount(), { inputTokens: 5, outputTokens: 2, totalTokens: 117, partial: true })
})

test('提醒和用量都不会延长轨迹期限，超时只发一次失败提醒', (t) => {
  const monitor = create(t)
  const notices: Notice[] = []
  monitor.subscribeNotices((notice) => notices.push(notice))
  const now = Date.now()
  monitor.accept(step(1), now)
  monitor.accept({ ...base, kind: 'notify', level: 'info' }, now + 29 * 60000)
  monitor.accept({ ...base, kind: 'usage', usage: { acu: 0.1 }, eventId: 'charge' }, now + 29 * 60000)
  monitor.maintain(now + 31 * 60000)
  monitor.maintain(now + 32 * 60000)
  assert.equal(notices.length, 3)
  assert.equal(notices[2].level, 'failure')
  assert.equal(notices[2].code, 'TRACE_EXPIRED')
})

test('上报客户端复用接入令牌，支持附带用量、结果数量与通知重试', async (t) => {
  const home = temp(t)
  const config = join(home, 'registry.json')
  writeFileSync(config, JSON.stringify(registry))
  const service = await start({ home, config, template: false, port: 0 })
  try {
    const reporter = createReporter('worker', { home, port: new URL(service.url).port })
    const notices: Notice[] = []
    service.monitor.subscribeNotices((notice) => notices.push(notice))
    const res = await fetch(service.url + '/v1/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base, kind: 'notify', level: 'info' })
    })
    assert.equal(res.status, 401)
    await assert.rejects(reporter.usage('a', { acu: 0 }), /UNKNOWN_TRACE/)
    await reporter.step('a', 1, 'example.read', 'completed', 'DONE', 80, { totalTokens: 320 })
    await reporter.usage('a', { acu: 0.25 }, 'charge')
    const options = { count: 0, eventId: 'sent' }
    const version = service.monitor.version
    assert.equal((await reporter.notify('a', 'success', 'REPORT_READY', options)).taskId, 'CB-1')
    assert.ok((await reporter.notify('a', 'success', 'REPORT_READY', options)).duplicate)
    await reporter.notify('a', 'failure', 'SEND_FAILED')
    assert.equal(service.monitor.version, version)
    assert.deepEqual(
      notices.map((n) => n.level),
      ['success', 'success', 'failure']
    )
    assert.equal(notices[1].count, 0)
    assert.equal(notices[1].automatic, false)
    assert.deepEqual(notices[1].usage, { totalTokens: 320, acu: 0.25 })
  } finally {
    await service.close()
  }
})
