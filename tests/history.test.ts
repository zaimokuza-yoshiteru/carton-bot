import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { History, type HistoryProvider, type HistoryTask } from '../local/history'
import { Journal } from '../local/journal'
import { Ledger, localDate } from '../local/ledger'
import { Monitor, parseRegistry } from '../local/monitor'
import { start } from '../local/server'

const registry = {
  v: 1,
  sources: [
    { id: 'feed', name: '收件箱' },
    { id: 'worker', name: '处理器' },
    { id: 'executor', name: '执行器' }
  ],
  tools: [
    {
      id: 'issue',
      name: '工单',
      display: { en: { name: 'Ticket' } },
      role: 'engineering',
      actions: [['read', '查工单', 1, { display: { en: 'Lookup' } }]]
    },
    { id: 'sample', name: '查询', role: 'observe', actions: [['check', '查状态', 4]] }
  ]
}
const headers = { 'X-Carton-Client': 'dashboard' }
const yesterday = +new Date(2025, 1, 4, 12)
function directory(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'carton-history-'))
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 4 }))
  return home
}
function launch(home: string, history?: HistoryProvider) {
  return start({
    home,
    port: 0,
    config: null,
    template: false,
    extension: {
      registry,
      history,
      errorCatalog: { CHECK_FAILED: { title: { zh: '检查失败', en: 'Check failed' } } },
      async handle() {
        throw Error('Unexpected command')
      }
    }
  })
}
function fixture(t: TestContext, disk = false) {
  const home = mkdtempSync(join(tmpdir(), 'carton-archive-'))
  const ledger = new Ledger()
  const catalog = parseRegistry(registry)
  const database = disk ? join(home, 'history.sqlite') : ':memory:'
  const history = new History(database, ledger, catalog)
  const monitor = new Monitor(catalog, new Journal(home), undefined, ledger, history)
  t.after(() => {
    history.close()
    ledger.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  const load = (load: HistoryProvider['load']) =>
    history.load({ id: 'inbox', load }, monitor, new AbortController().signal)
  return { history, monitor, load, database }
}
const event = (traceId: string, seq = 1, status = 'completed') => ({
  v: 1,
  kind: 'step',
  source: 'worker',
  eventId: traceId + '_' + seq,
  traceId,
  seq,
  status,
  op: 'sample.check',
  code: 'CHECKED'
})
function sample(traceId: string, timestamp = yesterday): HistoryTask {
  return {
    traceId,
    steps: [
      {
        source: 'feed',
        eventId: traceId + '_in',
        op: 'issue.read',
        seq: 1,
        code: 'REQUEST',
        timestamp,
        status: 'running'
      },
      {
        source: 'worker',
        eventId: traceId + '_out',
        op: 'sample.check',
        seq: 2,
        code: 'CHECK_FAILED',
        timestamp: timestamp + 100,
        status: 'failed',
        durationMs: 100
      }
    ],
    usage: { inputTokens: 10, outputTokens: 5 }
  }
}

test('服务重启后按原日期回放终态，实时列表独立，迟到用量可见且不重复结算', async (t) => {
  const home = directory(t)
  const first = await launch(home)
  try {
    const monitor = first.monitor
    monitor.setTaskTitle('fixed', { zh: '版本核对', en: 'Revision check' })
    monitor.accept({ ...event('fixed', 1, 'waiting'), source: 'feed', op: 'issue.read' }, yesterday)
    assert.equal(monitor.history?.list().total, 0)
    monitor.accept(
      {
        ...event('fixed', 2, 'failed'),
        code: 'CHECK_FAILED',
        durationMs: 300,
        usage: { inputTokens: 4, outputTokens: 8 }
      },
      yesterday + 300
    )
    monitor.journal.clear()
    assert.equal(monitor.history?.list().total, 1)
  } finally {
    await first.close()
  }

  const second = await launch(home)
  try {
    const url = second.url + '/api/history'
    assert.equal((await fetch(url)).status, 404)
    assert.equal(
      (await fetch(url, { headers: { ...headers, Origin: 'https://example.invalid' } })).status,
      403
    )
    for (const params of [
      'offset=-1',
      'offset=1&offset=2',
      'date=2025-02-29',
      'traceId=a%20b',
      'tool=sample.check',
      'limit=5',
      'q=' + 'x'.repeat(129)
    ]) {
      assert.equal((await fetch(url + '?' + params, { headers })).status, 400)
    }
    const catalog = await (await fetch(second.url + '/api/catalog', { headers })).json()
    assert.equal(catalog.errorCatalog.CHECK_FAILED.title.en, 'Check failed')
    const monitor = second.monitor
    assert.equal(monitor.tasks.size, 0)
    monitor.accept({
      v: 1,
      source: 'worker',
      kind: 'usage',
      eventId: 'late',
      traceId: 'fixed',
      code: 'UPDATE',
      usage: { inputTokens: 5, outputTokens: 9 }
    })
    assert.equal(monitor.tasks.size, 0)
    assert.equal(monitor.daily(localDate(yesterday)).failed, 1)
    assert.equal(monitor.daily().usage.totalTokens, 2)
    const filter = '?date=' + localDate(yesterday) + '&source=feed&tool=sample&traceId=fixed&q=Revision'
    const page = await (await fetch(url + filter, { headers })).json()
    assert.equal(page.total, 1)
    const task = page.tasks[0]
    assert.equal(task.imported, false)
    assert.match(task.id, /^H-\d+$/)
    assert.equal(task.name, '版本核对')
    assert.equal(task.usage.totalTokens, 14)
    assert.deepEqual(
      task.events.map((row: { eventId: string }) => row.eventId),
      ['feed:fixed_1', 'worker:fixed_2']
    )
    assert.equal(task.events[1].timestamp, yesterday + 300)
    assert.equal(task.events[1].source, 'worker')
    assert.equal(task.events[1].code, 'CHECK_FAILED')
    assert.equal(task.events[1].durationMs, 300)
    assert.equal(task.events[1].taskId, task.id)
    assert.equal(monitor.history?.list({ q: '执行失败' }).total, 1)
    assert.equal(monitor.history?.list({ q: 'ticket · Lookup' }).total, 1)
    assert.equal(monitor.history?.list({ q: 'cb-1' }).total, 1)
    assert.equal(monitor.history?.list({ source: 'work' }).total, 0)
    assert.equal(monitor.history?.list({ tool: 'issue' }).total, 1)
    assert.equal(monitor.history?.list({ date: localDate() }).total, 0)
  } finally {
    await second.close()
  }
})

test('回读归档时拒绝不符合白名单的操作字段，实时工作台仍可使用', async (t) => {
  const home = directory(t)
  const app = await launch(home)
  try {
    app.monitor.accept(event('sample'))
    const db = new DatabaseSync(join(home, 'history.sqlite'))
    try {
      db.exec("UPDATE archive SET data = json_set(data, '$.steps[0].op', 'untrusted text')")
    } finally {
      db.close()
    }
    const response = await fetch(app.url + '/api/history', { headers })
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { code: 'HISTORY_UNAVAILABLE' })
    assert.throws(() => app.monitor.history!.get('sample'))
    app.monitor.accept(event('next'))
    assert.equal(app.monitor.history?.get('next')?.traceId, 'next')
  } finally {
    await app.close()
  }
})

test('同一任务保留最近 24 步和等待计数，超时有独立的终态与系统日志标识', (t) => {
  const { monitor, history } = fixture(t)
  const started = Date.now()
  for (let i = 1; i <= 25; i++)
    monitor.accept({ ...event('slow', i, 'waiting'), source: 'executor' }, started + i)
  monitor.waitProgress({ traceId: 'slow', eventId: 'slow_25', polls: 7, elapsedMs: 50 }, started + 50)
  const expired = started + 31 * 60_000
  monitor.maintain(expired)
  const task = history.get('slow')!
  assert(task.truncated)
  assert.equal(task.steps.length, 24)
  assert.equal(task.events.at(-2)?.timestamp, started + 25)
  assert.deepEqual(task.events.at(-2)?.wait, { polls: 7, elapsedMs: 50 })
  const last = task.events.at(-1)!
  assert.equal(last.status, 'blocked')
  assert.equal(last.timestamp, expired)
  assert.equal(last.code, 'TRACE_EXPIRED')
  assert.equal(last.summary, 'TRACE_EXPIRED · 30 分钟未更新')
  assert.equal(last.summary, monitor.tasks.get('slow')?.events.at(-1)?.summary)
  const warning = monitor.journal.recent.find((row) => row.code === 'TRACE_EXPIRED')!
  assert(warning.eventId)
  assert.equal(last.eventId, 'system:' + warning.eventId)
  assert.equal(monitor.daily(localDate(expired)).blocked, 1)
})

test('启动导入有独立游标，保留时间与样例用量，跳过重复项和既有任务，关闭时中断', async (t) => {
  const home = directory(t)
  const received: (string | undefined)[] = []
  let stopped = false
  const provider: HistoryProvider = {
    id: 'issue_archive',
    async load({ cursor, limit, signal }) {
      received.push(cursor)
      assert.equal(limit, 50)
      if (!cursor) return { tasks: [sample('old'), sample('local')], next: 'c1', hasMore: true }
      if (cursor === 'c1') return { tasks: [sample('old'), sample('older', yesterday - 1000)], next: 'c2' }
      return new Promise((_, reject) => {
        signal.onabort = () => {
          stopped = true
          reject(signal.reason)
        }
      })
    }
  }
  const first = await launch(home, provider)
  try {
    const { monitor } = first
    const notices: unknown[] = []
    monitor.accept(event('local'))
    monitor.subscribeNotices((notice) => notices.push(notice))
    await t.waitFor(() => assert.equal(monitor.history?.list().total, 3))
    assert.deepEqual(received, [undefined, 'c1'])
    assert.equal(monitor.history?.get('local')?.events.at(-1)?.status, 'completed')
    assert.equal(monitor.history?.get('old')?.usage?.totalTokens, 15)
    assert.equal(monitor.history?.get('old')?.imported, true)
    assert.equal(monitor.history?.get('old')?.events.at(-1)?.timestamp, yesterday + 100)
    assert.equal(monitor.daily(localDate(yesterday)).failed, 0)
    assert.equal(monitor.daily(localDate(yesterday)).usage.totalTokens, undefined)
    assert.equal(monitor.tasks.size, 1)
    assert.equal(monitor.seen.size, 1)
    assert.deepEqual(notices, [])
    assert.deepEqual(
      monitor.history?.list().tasks.map((task) => task.traceId),
      ['local', 'old', 'older']
    )
  } finally {
    await first.close()
  }
  const second = await launch(home, provider)
  try {
    await t.waitFor(() => assert.equal(received.at(-1), 'c2'))
    assert.equal(second.monitor.history?.list().sync, 'importing')
    assert.equal(second.monitor.history?.list().total, 3)
    assert.equal(second.monitor.tasks.size, 0)
  } finally {
    await second.close()
  }
  assert(stopped)
})

test('末页不能倒退到先前的游标，允许没有新数据时停在本页', async (t) => {
  const { monitor, load, history } = fixture(t)
  await load(async () => ({ tasks: [], next: 'c0' }))
  await load(async ({ cursor }) =>
    cursor === 'c0' ? { tasks: [], next: 'c1', hasMore: true } : { tasks: [sample('discard')], next: 'c0' }
  )
  assert.equal(monitor.journal.recent[0].code, 'HISTORY_INVALID_PAGE')
  assert.equal(history.list().total, 0)
  assert.equal(history.list().sync, 'interrupted')
  let lastCursor
  await load(async ({ cursor }) => {
    lastCursor = cursor
    return { tasks: [], next: cursor }
  })
  assert.equal(lastCursor, 'c1')
  assert.equal(monitor.journal.recent[0].code, 'HISTORY_IMPORT_COMPLETE')
})

test('损坏的持久化游标不会传给下游或写入诊断，已归档任务仍可读', async (t) => {
  const { monitor, history, load, database } = fixture(t, true)
  await load(async () => ({ tasks: [sample('base')], next: 'start' }))
  const db = new DatabaseSync(database)
  try {
    db.exec("UPDATE cursors SET cursor = 'INVALID CURSOR'")
  } finally {
    db.close()
  }
  let called = false
  await load(async () => {
    called = true
    return { tasks: [sample('discard')] }
  })
  assert.equal(called, false)
  assert.equal(history.list().total, 1)
  assert.equal(history.list().sync, 'interrupted')
  assert.equal(monitor.journal.recent[0].code, 'HISTORY_STORE_FAILED')
  assert.doesNotMatch(JSON.stringify(monitor.journal.recent), /INVALID CURSOR/)
})

test('坏页整页拒绝，异常消息不入日志，故障不推进游标，下次从最近提交继续', async (t) => {
  const { monitor, history, load } = fixture(t)
  const good = sample('ok')
  const [a, b] = good.steps
  const broken = [
    { ...good, body: 'PRIVATE_TEXT' },
    { ...good, usage: { token: 'PRIVATE_TEXT' } },
    { ...good, steps: [{ ...b, raw: 'PRIVATE_TEXT' }] },
    { ...good, steps: [a] },
    { ...good, steps: [b, b] },
    { ...good, steps: [a, { ...b, seq: 1 }] },
    { ...good, steps: [a, { ...b, timestamp: yesterday - 1 }] },
    { ...good, steps: [{ ...b, op: 'unknown.check' }] },
    { ...good, steps: [{ ...b, source: 'unknown' }] },
    { ...good, steps: [{ ...b, code: 'Free form' }] },
    { ...good, steps: [{ ...b, timestamp: Date.now() + 86400000 }] }
  ]
  await load(async () => ({ tasks: [sample('base')], next: 'start' }))
  await load(async () => ({ tasks: [sample('discard')], next: 'start', hasMore: true }))
  assert.equal(monitor.journal.recent[0].code, 'HISTORY_INVALID_PAGE')
  assert.equal(history.list().total, 1)
  const cursors = new Set<string | undefined>()
  for (const invalid of broken) {
    await load(async ({ cursor }) => {
      cursors.add(cursor)
      return { tasks: [sample('discard'), invalid as HistoryTask], next: 'bad' }
    })
    assert.equal(monitor.journal.recent[0].code, 'HISTORY_INVALID_PAGE')
    assert.equal(history.list().total, 1)
  }
  await load(async () => {
    throw Error('PRIVATE_TEXT')
  })
  assert.equal(monitor.journal.recent[0].code, 'HISTORY_IMPORT_FAILED')
  assert.doesNotMatch(JSON.stringify(monitor.journal.recent), /PRIVATE_TEXT/)
  await load(async ({ cursor }) => {
    cursors.add(cursor)
    return { tasks: [good], next: 'success' }
  })
  assert.deepEqual([...cursors], ['start'])
  assert.equal(history.list().total, 2)
})

test('按结束时间和记录序号分页，控制单轮读取量和归档容量', async (t) => {
  const { history, monitor, load } = fixture(t)
  let start = 0
  const batch: HistoryProvider['load'] = async ({ limit }) => {
    const tasks = Array.from({ length: limit }, () => sample('item_' + start, yesterday + start++))
    return { tasks, hasMore: true, next: String(start) }
  }
  await load(batch)
  assert.equal(start, 1000)
  assert.equal(monitor.journal.recent[0].code, 'HISTORY_IMPORT_LIMIT')
  assert.equal(history.list().sync, 'partial')
  await load(batch)
  monitor.accept(event('recent'))
  const result = history.list()
  assert.equal(result.total, 2000)
  assert.equal(result.tasks.length, 20)
  assert.equal(result.tasks[0].traceId, 'recent')
  assert.equal(history.list({ offset: 20 }).tasks[0].traceId, 'item_1980')
  assert.equal(history.list({ offset: 2000 }).tasks.length, 0)
  assert.equal(history.get('item_0'), undefined)
  assert.equal(history.list({ traceId: 'item_1' }).total, 1)
})

test('归档不可用时保留实时上报和用量，明确提示历史不可用', async (t) => {
  const home = directory(t)
  writeFileSync(join(home, 'history.sqlite'), 'not-sqlite')
  const service = await launch(home)
  try {
    service.monitor.accept(event('keep'))
    assert.equal(service.monitor.tasks.size, 1)
    assert.equal(service.monitor.daily().completed, 1)
    assert(service.monitor.journal.recent.some((r) => r.code === 'HISTORY_UNAVAILABLE'))
    assert.equal((await fetch(service.url + '/api/history', { headers })).status, 503)
  } finally {
    await service.close()
  }
})
