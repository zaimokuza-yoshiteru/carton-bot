import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { z } from 'zod'
import { defineFlow, defineTool, Executor, type Flow, type Tool, type WaitProgress } from '../executor'
import { Journal } from '../local/journal'
import { Monitor, parseRegistry } from '../local/monitor'

const minute = 60_000
const input = z.strictObject({})
const request = { type: 'flow', name: 'process', args: {} } as const
const carton = { tool: 'sample', label: '样例', role: 'quality' } as const
const write = defineTool({
  name: 'save',
  title: '保存记录',
  description: '保存样例记录',
  input,
  level: 'write',
  carton: { ...carton, action: 'save', stage: 4 },
  confirm: () => ['确认保存样例'],
  handler: () => 'saved'
})
const poll = {
  id: 'check',
  tool: 'status',
  args: () => ({}),
  wait: { everyMs: 1, timeoutMs: 4 * 60 * minute, until: (value: string) => value === 'ready' }
}

function fixture(t: TestContext, handler: Tool['handler'], steps: Flow['steps'] = [poll]) {
  const home = mkdtempSync(join(tmpdir(), 'carton-wait-'))
  const database = join(home, 'audit.sqlite')
  const progress: WaitProgress[] = []
  const read = defineTool({
    name: 'status',
    title: '查询状态',
    description: '检查是否就绪',
    input,
    level: 'read',
    carton: { ...carton, action: 'status', stage: 1 },
    handler
  })
  const flow = defineFlow({ name: request.name, title: '等待', description: '等待就绪', input, steps })
  const executor = new Executor({
    database,
    tools: [read, write],
    flows: [flow],
    levels: ['read', 'write'],
    report: (event) => monitor.accept(event),
    onWait: (update) => {
      progress.push(update)
      monitor.waitProgress(update)
    }
  })
  const monitor: Monitor = new Monitor(parseRegistry(executor.registry()), new Journal(home))
  t.after(() => {
    executor.close()
    rmSync(home, { recursive: true, force: true })
  })
  return { executor, monitor, database, progress }
}

test('确认写入后轮询 30 次，工作台保留写步骤且审计完整', async (t) => {
  let polls = 0
  const { executor, monitor, database } = fixture(t, () => (++polls === 30 ? 'ready' : 'busy'), [
    { id: 'save', tool: write.name, args: () => ({}) },
    poll
  ])
  const pending = await executor.invoke(request)
  const result = await executor.decide(pending.pending!.id, 'approved')
  assert.equal(result.code, 'TOOL_COMPLETED')
  const task = monitor.tasks.get(result.traceId)!
  assert.equal(task.truncated, undefined)
  assert.deepEqual(
    task.events.map((event) => event.sequence),
    [1, 2, 3, 4, 5, 6, 64]
  )
  assert.equal(task.steps[3].summary, 'STEP_COMPLETED')
  assert.equal(task.steps[3].op, 'sample.save')
  assert.equal(task.events[5].wait?.polls, 30)
  assert.equal(monitor.journal.recent.length, 7)
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    const rows = db.prepare('SELECT seq, result_code FROM executor_audit ORDER BY seq').all()
    assert.equal(rows.length, 64)
    assert.deepEqual(
      rows.map((row) => row.seq),
      Array.from({ length: 64 }, (_, i) => i + 1)
    )
    assert.equal(rows.filter((row) => row.result_code === 'WAIT_CONDITION').length, 29)
  } finally {
    db.close()
  }
})

test('相邻步骤和并发任务共用同一操作时分别汇总进度', async (t) => {
  const counts = new Map<string, number>()
  const { executor, monitor } = fixture(
    t,
    (_, { traceId }) => {
      const polls = (counts.get(traceId) ?? 0) + 1
      counts.set(traceId, polls)
      return polls === 2 || polls === 5 ? 'ready' : 'busy'
    },
    [poll, { ...poll, id: 'recheck' }]
  )
  const results = await Promise.all([executor.invoke(request), executor.invoke(request)])
  for (const result of results) {
    assert.equal(result.code, 'TOOL_COMPLETED')
    const task = monitor.tasks.get(result.traceId)!
    assert.deepEqual(
      task.events.flatMap((e) => e.wait?.polls ?? []),
      [2, 3]
    )
  }
})

test('首轮慢调用与跨小时等待通过独立心跳续期，更新同一事件且保留原时间', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
  const first = Promise.withResolvers<string>()
  const second = Promise.withResolvers<string>()
  const started = Promise.withResolvers<void>()
  let polls = 0
  const { executor, monitor, progress } = fixture(t, () => {
    if (++polls === 1) return first.promise
    started.resolve()
    return second.promise
  })
  const run = executor.invoke(request, { traceId: 'slow' })
  const task = monitor.tasks.get('slow')!
  t.mock.timers.tick(31 * minute)
  monitor.maintain()
  assert.equal(task.events[0].status, 'running')
  first.resolve('busy')
  await started.promise
  const event = task.events[1]
  assert.equal(event.wait?.polls, 2)
  const stamp = event.timestamp
  const version = monitor.version
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(31 * minute)
    monitor.maintain()
    assert.equal(event.status, 'waiting')
    assert.equal(event.timestamp, stamp)
    assert.equal(task.events.length, 2)
  }
  assert.equal(monitor.snapshot(monitor.session, version)?.tasks[0].traceId, 'slow')
  assert.deepEqual(event.wait, { polls: 2, elapsedMs: 155 * minute })
  assert.equal(monitor.journal.recent.length, 2)
  second.resolve('ready')
  assert.equal((await run).code, 'TOOL_COMPLETED')
  const sent = progress.length
  t.mock.timers.tick(10 * minute)
  assert.equal(progress.length, sent)
})

test('旧进度不能给同一轨迹的下一步续期', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
  const started = Promise.withResolvers<void>()
  const result = Promise.withResolvers<string>()
  let polls = 0
  const { executor, monitor, progress } = fixture(t, () => {
    if (++polls === 1) return 'busy'
    if (polls === 2) return 'ready'
    started.resolve()
    return result.promise
  }, [poll, { id: 'next', tool: 'status', args: () => ({}) }])
  const run = executor.invoke(request, { traceId: 'next' })
  await started.promise
  const sent = progress.length
  t.mock.timers.tick(31 * minute)
  monitor.waitProgress(progress.at(-1)!)
  monitor.maintain()
  assert.equal(progress.length, sent)
  assert.match(monitor.tasks.get('next')!.events.at(-1)!.summary, /TRACE_EXPIRED/)
  result.resolve('done')
  await run
})

test('到期或关闭时停止发送心跳，延迟到达的进度无法复活已过期的任务', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
  for (const close of [false, true]) {
    const late = Promise.withResolvers<string>()
    const { executor, monitor, progress } = fixture(t, () => late.promise, [
      { ...poll, wait: { ...poll.wait, timeoutMs: 5 * minute } }
    ])
    const run = executor.invoke(request, { traceId: 'late' })
    t.mock.timers.tick(minute)
    const sent = progress.length
    assert(sent > 0)
    if (close) executor.close()
    t.mock.timers.tick(5 * minute)
    t.mock.timers.tick(31 * minute)
    monitor.maintain()
    assert.equal(progress.length, sent)
    const task = monitor.tasks.get('late')!
    assert.match(task.events.at(-1)!.summary, /TRACE_EXPIRED/)
    const version = monitor.version
    monitor.waitProgress(progress.at(-1)!)
    assert.equal(monitor.version, version)
    late.resolve('ready')
    assert.equal((await run).code, close ? 'HOST_STOPPED' : 'WAIT_TIMEOUT')
    assert.equal(progress.length, sent)
  }
})
