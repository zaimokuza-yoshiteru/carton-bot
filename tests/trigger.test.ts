import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createReporter } from '../integrations/client'
import { createTransitionPoller } from '../integrations/collector.example'
import { createTrigger } from '../integrations/trigger'
import { localDate } from '../local/ledger'
import { addUsage, type UsageSummary } from '../src/core/activity'
import { startWorkspace } from '../workspace/start'
import type { WorkspacePlugin } from '../workspace/team'

const event = { type: 'trigger', source: 'demo_tracker', code: 'RELEASE_READY', eventId: 'sample_42' }
const enable = { type: 'configure', id: 'demo_release', schedule: { kind: 'event' } }
const dashboard = '/api/assistant/automation'

async function fixture(t: TestContext, plugin?: WorkspacePlugin) {
  const home = mkdtempSync(join(tmpdir(), 'carton-trigger-'))
  const open = () => startWorkspace({ home, port: 0, template: !plugin, plugin: plugin ?? {}, model: null })
  let app = await open()
  t.after(async () => {
    await app.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  const target = () => ({ home, port: new URL(app.url).port })
  const client = () => createTrigger(event.source, target())
  const token = (name: string) => readFileSync(join(home, name + '.token'), 'utf8').trim()
  function post(data: unknown, headers: Record<string, string> = {}, path = '/v1/triggers') {
    return fetch(app.url + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token('trigger'),
        ...headers
      },
      body: JSON.stringify(data)
    })
  }
  return {
    get monitor() {
      return app.monitor
    },
    get url() {
      return app.url
    },
    async restart() {
      await app.close()
      app = await open()
    },
    command(data: unknown) {
      const access = new URLSearchParams(new URL(app.launchUrl).hash.slice(1)).get('access')
      return post(
        data,
        { Origin: app.url, Authorization: 'Bearer ' + access, 'X-Carton-Client': 'dashboard' },
        dashboard
      )
    },
    reporter: () => createReporter('executor', target()),
    client,
    send: (eventId = event.eventId) => client().send(event.code, eventId),
    token,
    post
  }
}

test('群组选择仅由授权页面修改，采集前只返回别名，投递与重试都复核允许范围', async (t) => {
  const title = { zh: '事件巡检', en: 'Event check' }
  const rule = {
    id: 'message_check',
    type: 'flow' as const,
    name: 'workspace_check',
    title,
    description: title,
    event: { source: event.source, code: event.code },
    defaultSchedule: { kind: 'event' as const },
    collection: {
      groups: [
        { id: 'ops_team', title: { zh: '运维群', en: 'Operations' } },
        { id: 'design_team', title: { zh: '设计群', en: 'Design' } }
      ]
    }
  }
  const second = { ...rule, id: 'another_check', event: { ...rule.event, code: 'OTHER' } }
  const app = await fixture(t, { automations: [rule, second] })
  const request = { type: 'groups', ...rule.event }
  const select = { type: 'setGroups', id: rule.id, expected: [], groups: ['ops_team'] }
  const client = app.client()
  assert.deepEqual(await client.groups(event.code), [])
  assert.equal((await app.post(request, { Authorization: 'Bearer ' + app.token('ingest') })).status, 401)
  assert.equal((await app.post(request, { Origin: app.url })).status, 403)
  assert.equal((await app.post({ ...request, args: {} })).status, 400)
  assert.equal((await app.command(request)).status, 403)
  assert.equal((await app.post(select)).status, 400)
  assert.equal(
    (await app.post(select, { Origin: app.url, 'X-Carton-Client': 'dashboard' }, dashboard)).status,
    401
  )
  await assert.rejects(client.send(event.code, event.eventId, 'ops_team'), /GROUP_NOT_ALLOWED/)
  assert.equal((await app.command(select)).status, 200)
  assert.deepEqual(await (await app.post(request)).json(), { groups: ['ops_team'] })
  assert.deepEqual(await client.groups(event.code), ['ops_team'])
  assert.deepEqual(await client.groups('OTHER'), [])
  assert.deepEqual(await client.groups('UNKNOWN'), [])
  const stale = await app.command({ ...select, groups: ['design_team'] })
  assert.equal(stale.status, 409)
  assert.deepEqual(await stale.json(), { code: 'GROUPS_CHANGED' })
  await assert.rejects(app.send(), /GROUP_NOT_ALLOWED/)
  await assert.rejects(client.send(event.code, event.eventId, 'design_team'), /GROUP_NOT_ALLOWED/)
  await assert.rejects(client.send(event.code, event.eventId, 'invalid alias'), /GROUP_NOT_ALLOWED/)
  await assert.rejects(client.send('OTHER', event.eventId, 'ops_team'), /GROUP_NOT_ALLOWED/)
  assert.equal((await app.post({ ...event, group: 'ops_team', text: 'sample' })).status, 400)
  assert.equal(app.monitor.tasks.size, 0)
  const first = await client.send(event.code, event.eventId, 'ops_team')
  assert.equal(first.duplicate, false)
  await t.waitFor(() =>
    assert.equal(app.monitor.tasks.get(first.traceId)?.events.at(-1)?.status, 'completed')
  )
  assert.equal((await client.send(event.code, event.eventId, 'ops_team')).duplicate, true)
  const clear = { ...select, expected: ['ops_team'], groups: [] }
  assert.equal((await app.command(clear)).status, 200)
  assert.deepEqual(await client.groups(event.code), [])
  await assert.rejects(client.send(event.code, event.eventId, 'ops_team'), /GROUP_NOT_ALLOWED/)
  assert.equal((await app.command({ ...enable, id: rule.id, schedule: { kind: 'manual' } })).status, 200)
  assert.equal((await app.command(select)).status, 200)
  assert.deepEqual(await client.groups(event.code), [])
  await assert.rejects(client.send(event.code, event.eventId, 'ops_team'), /TRIGGER_DISABLED/)
  assert.doesNotMatch(JSON.stringify(app.monitor.journal.recent), /ops_team|design_team|运维群|Operations/)
  await app.restart()
  assert.deepEqual(await app.client().groups(event.code), [])
  assert.equal((await app.command({ ...enable, id: rule.id })).status, 200)
  assert.deepEqual(await app.client().groups(event.code), ['ops_team'])
  assert.equal((await app.client().send(event.code, event.eventId, 'ops_team')).traceId, first.traceId)
})

test('代码声明的事件在首次启动和更新后无需访问页面即可通过 SDK 触发', async (t) => {
  const rule = {
    id: 'requested_check',
    type: 'flow' as const,
    name: 'workspace_check',
    title: { zh: '按需巡检', en: 'Requested check' },
    description: { zh: '检查来源和异常。', en: 'Check sources and errors.' },
    event: { source: event.source, code: event.code },
    defaultSchedule: { kind: 'event' as const },
    version: '1'
  }
  const app = await fixture(t, { automations: [rule] })
  assert.deepEqual(await app.client().groups(event.code), [])
  await assert.rejects(app.client().send(event.code, event.eventId, 'ops'), /GROUP_NOT_ALLOWED/)
  assert.equal(
    (await app.command({ type: 'setGroups', id: rule.id, groups: ['ops'], expected: [] })).status,
    400
  )
  const first = await app.send()
  assert.equal(first.duplicate, false)
  await t.waitFor(() =>
    assert.equal(app.monitor.tasks.get(first.traceId)?.events.at(-1)?.status, 'completed')
  )
  rule.version = '2'
  await app.restart()
  assert.equal((await app.send()).traceId, first.traceId)
  const next = await app.send('sample_43')
  assert.notEqual(next.traceId, first.traceId)
  await t.waitFor(() => assert.equal(app.monitor.tasks.get(next.traceId)?.events.at(-1)?.status, 'completed'))
})

test('触发器拒绝监控令牌、浏览器和非触发命令，启用前无任务产生', async (t) => {
  const app = await fixture(t)
  await assert.rejects(app.send(), /TRIGGER_DISABLED/)
  await assert.rejects(app.send('free text'), /INVALID_EVENT_ID/)
  assert.equal((await app.post(event, { Authorization: 'Bearer ' + app.token('ingest') })).status, 401)
  assert.equal((await app.post(enable)).status, 400)
  assert.equal((await app.command(enable)).status, 200)
  assert.equal((await app.command(event)).status, 403)
  assert.equal((await app.post(event, { Origin: app.url })).status, 403)
  assert.equal((await app.post(event, { Origin: 'https://example.invalid' })).status, 403)
  assert.equal((await app.post(event, { 'Sec-Fetch-Site': 'same-origin' })).status, 403)
  assert.equal((await app.post({ ...event, args: {} })).status, 400)
  assert.equal(app.monitor.tasks.size, 0)
})

test('本机 SDK 在流程等待和结束后重试事件，重启仍按同一任务累计用量', async (t) => {
  const app = await fixture(t)
  assert.equal((await app.command(enable)).status, 200)
  const started = localDate()
  const first = await app.send()
  assert.deepEqual(Object.keys(first).sort(), ['code', 'duplicate', 'status', 'traceId'])
  assert.equal(first.duplicate, false)
  const last = () => app.monitor.tasks.get(first.traceId)?.events.at(-1)
  await t.waitFor(() => assert.equal(last()?.status, 'waiting'), { timeout: 10_000 })
  await app.restart()
  const resumed = await app.send()
  assert.equal(resumed.traceId, first.traceId)
  assert.equal(resumed.duplicate, true)
  await t.waitFor(() => assert.equal(last()?.status, 'completed'), { timeout: 30_000, interval: 100 })
  await app.restart()
  assert.deepEqual(await app.send(), {
    traceId: first.traceId,
    duplicate: true,
    status: 'completed',
    code: 'TOOL_COMPLETED'
  })
  const reporter = app.reporter()
  for (const amount of [12.5, 12.75]) {
    await reporter.usage(first.traceId, { unit: 'Credits', amount })
    // A CI worker may cross local midnight while this flow is waiting.
    const reports = [...new Set([started, localDate()])].map((day) => app.monitor.daily(day))
    assert.equal(
      reports.reduce((n, day) => n + day.completed, 0),
      1
    )
    assert.ok(reports.some((day) => day.demo))
    const usage = reports.reduce<UsageSummary>((sum, day) => addUsage(sum, day.usage), {})
    const runs = (await (await app.command({ type: 'list' })).json()).runs
    assert.equal(runs.length, 1)
    assert.equal(runs[0].traceId, first.traceId)
    assert.deepEqual(runs[0].usage, usage)
    assert.deepEqual(usage, {
      inputTokens: 1024,
      outputTokens: 256,
      totalTokens: 1280,
      acu: 0.25,
      meters: [{ source: 'executor', unit: 'Credits', amount }]
    })
  }
  assert.equal(app.monitor.tasks.size, 0)
})

test('流转采集器只提交整页，重叠、超时和诊断失败不重启已接收的任务', async () => {
  let cursor: string | undefined
  const received = new Set<string>(),
    delivered: string[] = []
  const polls: { count: number; failureCode?: string }[] = []
  const poll = createTransitionPoller({
    async loadCursor() {
      return cursor
    },
    async readPage(after) {
      return { next: 'after-2', eventIds: after ? [] : ['a', 'a', 'b'] }
    },
    async trigger(eventId) {
      const duplicate = received.has(eventId)
      received.add(eventId)
      if (!duplicate && eventId === 'b') throw Error('SIMULATED_TIMEOUT')
      return { traceId: eventId, duplicate, status: 'running', code: 'AUTOMATION_STARTED' }
    },
    async commit(next, rows) {
      cursor = next
      delivered.push(...rows.map((row) => row.eventId))
    },
    async observe(entry) {
      polls.push(entry)
      throw Error('SIMULATED_DIAGNOSTIC_FAILURE')
    }
  })
  const signal = new AbortController().signal
  const first = poll(signal)
  assert.equal(await poll(signal), 'busy')
  await assert.rejects(first, /SIMULATED_TIMEOUT/)
  assert.equal(cursor, undefined)
  assert.equal(polls[0].failureCode, 'POLL_INCOMPLETE')
  assert.equal(await poll(signal), 'saved')
  assert.equal(cursor, 'after-2')
  assert.equal(polls[1].count, 0)
  assert.deepEqual(delivered, ['a', 'b'])
  assert.deepEqual([...received], ['a', 'b'])
  await assert.rejects(poll(AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(polls[2].failureCode, 'POLL_INTERRUPTED')
})
