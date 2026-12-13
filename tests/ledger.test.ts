import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createReporter } from '../integrations/client'
import { Ledger, localDate } from '../local/ledger'
import { Journal } from '../local/journal'
import { Monitor, parseRegistry } from '../local/monitor'
import { start } from '../local/server'
import { parseUsage, type UsageSummary } from '../src/core/activity'
import { usageLabel } from '../src/core/desktop'
import { plan } from '../workspace/planner'

const registry = {
  v: 1,
  sources: [
    { id: 'alpha', name: 'Collector A' },
    { id: 'beta', name: 'Collector B' }
  ],
  tools: [
    { id: 'check', name: 'Check', role: 'inbox', actions: [['start', 'Start', 0]] },
    { id: 'build', name: 'Build', role: 'engineering', actions: [['run', 'Run', 4]] }
  ]
}
const day1 = new Date(2026, 2, 7, 23, 59).getTime()
const day2 = new Date(2026, 2, 8, 0, 1).getTime()
const sample = { v: 1, traceId: 'example_trace', source: 'alpha', code: 'UNIT_CHECK' }
const started = { ...sample, kind: 'step', op: 'check.start', seq: 1, status: 'running', eventId: 'start' }
const finished = { ...sample, kind: 'step', op: 'build.run', seq: 2, status: 'completed', eventId: 'finish' }
const charge = (eventId: string, usage: unknown) => ({ ...sample, kind: 'usage', eventId, usage })
const credit = (amount: number) => ({ amount, unit: 'Credits' })

function home(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'carton-ledger-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

function open(dir: string) {
  const ledger = new Ledger(join(dir, 'usage.sqlite'))
  const monitor = new Monitor(parseRegistry(registry), new Journal(dir), undefined, ledger)
  return { monitor, close: () => ledger.close() }
}

test('用量允许独立 token 或单个单位，用量数值和单位必须成对且通过白名单', (t) => {
  assert.deepEqual(parseUsage({ amount: 0.25, unit: 'ACU' }), { acu: 0.25 })
  assert.deepEqual(parseUsage({ outputTokens: 2 }), { outputTokens: 2 })
  assert.deepEqual(parseUsage({ amount: 0, unit: 'GPU_MINUTES' }), { amount: 0, unit: 'GPU_MINUTES' })
  const { monitor, close } = open(home(t))
  try {
    for (const usage of [
      { amount: 1 },
      { unit: 'Credits' },
      { unit: '', amount: 0 },
      { amount: '3', unit: 'Credits' },
      { amount: 1, unit: 'bad unit' },
      { amount: 0.0000001, unit: 'Credits' },
      { amount: 2, unit: 1 },
      { amount: 1, unit: 'A'.repeat(33) },
      { amount: 1, unit: 'ACU', acu: 1 },
      { amount: 1, unit: 'https://example.invalid/' },
      { meters: [credit(4)] }
    ])
      assert.throws(() => monitor.accept({ ...started, usage }), /INVALID_USAGE/)
    assert.equal(monitor.version, 0)
    monitor.accept({ ...started, usage: credit(0) }, day1)
    monitor.accept(charge('zero', { unit: 'ACU', amount: 0 }), day1)
    assert.equal(usageLabel(monitor.daily(localDate(day1)).usage, 'en'), '0 ACU · 0 Credits')
  } finally {
    close()
  }
})

test('同任务多来源和多单位分别累计，高水位去重，不同来源的同名积分分别展示', (t) => {
  const { monitor, close } = open(home(t))
  try {
    monitor.accept({ ...started, usage: credit(12.5) }, day1)
    monitor.accept(charge('other', { unit: 'GPU_MINUTES', amount: 0.25 }), day1)
    monitor.accept({ ...charge('c', credit(25)), source: 'beta' }, day1)
    monitor.accept(charge('d', { acu: 0.3 }), day1)
    monitor.accept(charge('e', { unit: 'ACU', amount: 0.2 }), day1)
    monitor.accept(charge('f', credit(10)), day1)
    monitor.accept({ ...finished, usage: { ...credit(16), totalTokens: 40 } }, day1)
    const report = monitor.daily(localDate(day1))
    assert.equal(report.completed, 1)
    assert.equal(report.usage.acu, 0.3)
    assert.equal(report.usage.totalTokens, 40)
    assert.deepEqual(report.usage.meters, [
      { unit: 'Credits', source: 'alpha', amount: 16 },
      { unit: 'GPU_MINUTES', source: 'alpha', amount: 0.25 },
      { unit: 'Credits', source: 'beta', amount: 25 }
    ])
    assert.deepEqual(report.usage, monitor.tasks.get(sample.traceId)?.usage)
    assert.equal(report.tools.find((tool) => tool.id === 'build')?.usage.meters?.[0].amount, 3.5)
    assert.equal(report.sources.find((source) => source.id === 'beta')?.usage.meters?.[0].amount, 25)
    assert.match(usageLabel(report.usage, 'en'), /alpha 16 Credits.*beta 25 Credits/)
    assert.doesNotMatch(JSON.stringify(report), /example_trace|UNIT_CHECK|Collector A|CB-1/)
  } finally {
    close()
  }
})

test('跨夜和重启后按增量统计，恢复的任务保留累计，晚到或重复终态不重复入账', (t) => {
  const dir = home(t)
  let app = open(dir)
  try {
    app.monitor.accept({ ...started, usage: { ...credit(100), inputTokens: 80, outputTokens: 20 } }, day1)
  } finally {
    app.close()
  }
  app = open(dir)
  try {
    const m = app.monitor
    m.accept({ ...started, seq: 2, eventId: 'resumed' }, day2)
    assert.equal(m.tasks.get(sample.traceId)?.usage?.totalTokens, 100)
    m.accept({ ...finished, seq: 3, usage: { ...credit(140), inputTokens: 112, outputTokens: 28 } }, day2)
    const before = m.daily(localDate(day1))
    assert.equal(before.completed, 0)
    assert.equal(before.usage.meters?.[0].amount, 100)
    assert.equal(m.tasks.get(sample.traceId)?.usage?.meters?.[0].amount, 140)
    const after = m.daily(localDate(day2))
    assert.equal(after.completed, 1)
    assert.deepEqual(after.usage, {
      inputTokens: 32,
      outputTokens: 8,
      totalTokens: 40,
      meters: [{ unit: 'Credits', source: 'alpha', amount: 40 }]
    })
  } finally {
    app.close()
  }
  app = open(dir)
  try {
    const m = app.monitor
    m.accept({ ...finished, usage: credit(140) }, day2)
    m.accept(charge('c', credit(140.001)), day2)
    assert.equal(m.daily(localDate(day2)).completed, 1)
    assert.equal(m.daily(localDate(day2)).usage.meters?.[0].amount, 40.001)
  } finally {
    app.close()
  }
  assert.equal(readFileSync(join(dir, 'usage.sqlite')).includes(sample.traceId), false)
})

test('跨天先上报总量后补充拆分，不把前一天用量再次记入当天', (t) => {
  const { monitor, close } = open(home(t))
  try {
    monitor.accept({ ...started, usage: { totalTokens: 100 } }, day1)
    monitor.accept(charge('delta', { inputTokens: 20, outputTokens: 110 }), day2)
    assert.deepEqual(monitor.daily(localDate(day2)).usage, { totalTokens: 30 })
    assert.deepEqual(monitor.tasks.get(sample.traceId)?.usage, {
      inputTokens: 20,
      outputTokens: 110,
      totalTokens: 130
    })
  } finally {
    close()
  }
})

test('存储异常不改变操作结果，避免重做已提交的工具调用', (t) => {
  const { monitor, close } = open(home(t))
  monitor.accept(started)
  close()
  monitor.recordUsage(sample.traceId, 'alpha', credit(10))
  assert.throws(() => monitor.accept(charge('retry', credit(10))), /USAGE_UNAVAILABLE/)
  assert.throws(() => monitor.daily(), /USAGE_UNAVAILABLE/)
  assert.equal(monitor.accept({ ...finished, usage: credit(10) }).duplicate, false)
  assert.equal(monitor.accept(finished).duplicate, true)
  assert.equal(monitor.tasks.get(sample.traceId)?.events.at(-1)?.status, 'completed')
  assert.equal(monitor.journal.recent.filter((e) => e.code === 'USAGE_STORE_FAILED').length, 1)
})

test('超过快照容量仍保留各终态，清理诊断和补报都不恢复旧任务或更改结果', (t) => {
  const dir = home(t)
  const first = open(dir)
  try {
    first.monitor.accept({ ...finished, usage: credit(2) }, day1)
    for (let i = 0; i < 44; i++)
      first.monitor.accept(
        {
          ...finished,
          traceId: 'case' + i,
          eventId: 'e' + i,
          status: ['completed', 'failed', 'blocked', 'rejected'][i % 4]
        },
        day1
      )
    assert.equal(first.monitor.tasks.size, 40)
    assert.ok(!first.monitor.tasks.has(sample.traceId))
    first.monitor.accept(charge('late', credit(3)), day1)
    first.monitor.journal.clear()
  } finally {
    first.close()
  }
  const { monitor, close } = open(dir)
  try {
    monitor.accept(charge('retry', credit(3)), day2)
    assert.equal(monitor.tasks.size, 0)
    const report = monitor.daily(localDate(day1))
    assert.deepEqual([report.completed, report.failed, report.blocked, report.rejected], [12, 11, 11, 11])
    assert.equal(report.usage.meters?.[0].amount, 3)
    assert.deepEqual(monitor.daily(localDate(day2)).usage, {})
    assert.throws(
      () => monitor.accept({ ...sample, kind: 'notify', level: 'info', eventId: 'new' }),
      /UNKNOWN_TRACE/
    )
  } finally {
    close()
  }
})

test('规划重试累加不同单位，可信的演示标识可见，轨迹过期只记一次', async (t) => {
  const { monitor, close } = open(home(t))
  try {
    monitor.accept(started)
    const snapshots: UsageSummary[] = []
    await plan(
      'example',
      [],
      [],
      () => false,
      async ({ retry }, _signal, measure) => {
        measure?.(retry ? { amount: 0.5, unit: 'GPU_MINUTES' } : credit(2))
        return retry ? { type: 'answer', text: 'ok' } : {}
      },
      undefined,
      'en',
      (usage) => {
        snapshots.push(usage)
        monitor.recordUsage(sample.traceId, 'alpha', usage, true)
      }
    )
    assert.equal(snapshots.length, 2)
    assert.equal(monitor.daily().demo, true)
    assert.equal(monitor.daily().usage.meters?.length, 2)
    const now = Date.now() + 31 * 60_000
    monitor.maintain(now)
    monitor.maintain(now + 61_000)
    assert.equal(monitor.daily(localDate(now)).blocked, 1)
  } finally {
    close()
  }
})

test('日报需要本机读取请求头，校验日期，SDK 兼容新旧用量并可跨服务重启补报', async (t) => {
  const dir = home(t)
  const config = join(dir, 'registry.json')
  writeFileSync(config, JSON.stringify(registry))
  const options = { home: dir, config, port: 0, template: false }
  let service = await start(options)
  const headers = { 'x-carton-client': 'dashboard' }
  const client = () => createReporter('alpha', { home: dir, port: new URL(service.url).port })
  try {
    await client().step('abc', 1, 'check.start', 'completed', 'DONE', 12, { unit: 'ACU', amount: 0.25 })
    const path = service.url + '/api/usage'
    assert.equal((await fetch(path)).status, 404)
    assert.equal(
      (await fetch(path, { headers: { ...headers, origin: 'https://example.invalid' } })).status,
      403
    )
    for (const date of ['2026-02-29', '2026-04-31', '', '2026-01-01&date=2026-01-02']) {
      assert.equal((await fetch(path + '?date=' + date, { headers })).status, 400)
    }
  } finally {
    await service.close()
  }
  service = await start(options)
  try {
    await client().usage('abc', { acu: 0.3 })
    const response = await fetch(service.url + '/api/usage', { headers })
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.completed, 1)
    assert.equal(result.usage.acu, 0.3)
    assert.equal(result.today, result.date)
    assert.ok(result.coverageStart <= Date.now())
  } finally {
    await service.close()
  }
})
