import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { z } from 'zod'
import { ToolError, defineTool } from '../executor'
import { diagnosticKey, taskDiagnostics, type DiagnosticKey } from '../src/core/diagnosis'
import type { HistoryPage } from '../src/core/history'
import type { Conversation } from '../workspace/contracts'
import { readDetail, type DiagnosticProvider } from '../workspace/diagnostics'
import type { Model, ModelInput } from '../workspace/planner'
import type { WorkspacePlugin } from '../workspace/settings'
import { checkWorkspace, startDemo, startWorkspace } from '../workspace/start'

type App = Awaited<ReturnType<typeof startWorkspace>>
const code = 'INDEX_NOT_READY'
const errors = {
  [code]: {
    title: { zh: '索引未就绪', en: 'Index not ready' },
    suggestion: { zh: '检查进度。', en: 'Check progress.' },
    retryable: true
  }
}
const sample = {
  name: 'lookup',
  title: '查询',
  description: '虚构查询',
  input: z.strictObject({}),
  carton: { tool: 'sample', label: '示例', role: 'observe', action: 'lookup', stage: 1 }
} as const
const lookup = defineTool({
  ...sample,
  level: 'read',
  handler() {
    throw Object.assign(new ToolError(code), { message: 'private-exception' })
  }
})

// Every service gets an isolated directory and ephemeral port. Never read a configured model.
function fixture(t: TestContext, plugin: WorkspacePlugin = {}, model: Model | null = null) {
  const home = mkdtempSync(join(tmpdir(), 'carton-diagnostics-'))
  const apps: App[] = []
  const options = { home, port: 0, config: null, template: false, plugin, model }
  t.after(async () => {
    for (const app of apps) await app.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  return {
    options,
    async open() {
      const app = await startWorkspace(options)
      apps.push(app)
      return app
    }
  }
}

function client(app: App) {
  const sessionId = randomUUID()
  const headers = { 'X-Carton-Client': 'dashboard' }
  const authorization = 'Bearer ' + new URL(app.launchUrl).hash.slice('#access='.length)
  async function get(path: string) {
    const res = await fetch(app.url + '/api/' + path, { headers })
    assert.equal(res.status, 200)
    return res.json()
  }
  async function post(path: string, data: object, status = 200, override: Record<string, string> = {}) {
    const res = await fetch(app.url + '/api/assistant/' + path, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Accept-Language': 'zh',
        Origin: app.url,
        Authorization: authorization,
        ...override
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(6000)
    })
    const body = await res.json()
    assert.equal(res.status, status, path)
    return body
  }
  const chat = (path: string, data: object = {}, language = 'zh'): Promise<Conversation> =>
    post(path, { sessionId, ...data }, 200, { 'Accept-Language': language })
  return { sessionId, get, post, chat, authorization }
}

function record(app: App): DiagnosticKey {
  const key = { source: 'executor', traceId: randomUUID(), eventId: randomUUID(), code }
  app.monitor.accept({ v: 1, kind: 'log', level: 'error', op: 'sample.lookup', ...key })
  return key
}

test('工作台预检拒绝不完整的详情插件和占用控制码的目录', (t) => {
  const { options } = fixture(t)
  assert.throws(
    () => checkWorkspace({ ...options, plugin: { diagnostics: {} as DiagnosticProvider } }),
    /getDetail/
  )
  assert.throws(
    () => checkWorkspace({ ...options, plugin: { errors: { CONFIRMED: errors[code] } } }),
    /业务错误码/
  )
})

test('只有本次授权入口可以按完整事件标识读取详情，不信任页面提供的操作或正文', async (t) => {
  const calls: Parameters<DiagnosticProvider['getDetail']>[0][] = []
  let prompts = 0
  const { open, options } = fixture(
    t,
    {
      tools: [lookup],
      diagnostics: {
        async getDetail(input) {
          calls.push(input)
          return { summary: 'private-detail', suggestion: 'Check progress.' }
        }
      }
    },
    async () => {
      prompts++
      return { type: 'answer', text: 'ok' }
    }
  )
  const app = await open()
  const event = record(app)
  const { post, get, sessionId } = client(app)
  const ingest = readFileSync(join(options.home, 'ingest.token'), 'utf8').trim()
  for (const [path, input] of [
    ['diagnostic', event],
    ['explain', { sessionId, event }]
  ] as const) {
    const guest = await fetch(app.url + '/api/assistant/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Carton-Client': 'dashboard', Origin: app.url },
      body: JSON.stringify(input)
    })
    assert.equal(guest.status, 401)
    assert.deepEqual(await guest.json(), { code: 'INVALID_TOKEN' })
    for (const Authorization of ['', 'Bearer ' + ingest]) {
      assert.deepEqual(await post(path, input, 401, { Authorization }), { code: 'INVALID_TOKEN' })
    }
    assert.deepEqual(await post(path, input, 403, { Origin: 'https://example.invalid' }), {
      code: 'LOCAL_ONLY'
    })
  }
  for (const change of [
    { traceId: randomUUID() },
    { eventId: randomUUID() },
    { code: 'OTHER' },
    { source: 'chat_entry' }
  ]) {
    const wrong = { ...event, ...change }
    assert.deepEqual(await post('diagnostic', wrong, 404), { code: 'DIAGNOSTIC_EXPIRED' })
    assert.deepEqual(await post('explain', { sessionId, event: wrong }, 409), { code: 'RUN_EXPIRED' })
  }
  for (const change of [{ op: 'sample.lookup' }, { message: 'private-body' }, { code: 'invalid code' }]) {
    assert.deepEqual(await post('diagnostic', { ...event, ...change }, 400), { code: 'INVALID_REQUEST' })
    assert.deepEqual(await post('explain', { sessionId, event: { ...event, ...change } }, 400), {
      code: 'INVALID_REQUEST'
    })
  }
  assert.deepEqual(await post('explain', { sessionId, event, traceId: randomUUID() }, 400), {
    code: 'INVALID_REQUEST'
  })
  assert.equal(prompts, 0)
  assert.equal(calls.length, 0)
  const detail = await post('diagnostic', event, 200, { 'Accept-Language': 'en-US' })
  assert.deepEqual(detail, { summary: 'private-detail', suggestion: 'Check progress.' })
  assert.equal(calls.length, 1)
  const { signal, ...query } = calls[0]
  assert(signal instanceof AbortSignal)
  assert.deepEqual(query, { ...event, op: 'sample.lookup', language: 'en' })
  for (const path of ['catalog', 'diagnostics', 'history', 'state']) {
    assert.doesNotMatch(JSON.stringify(await get(path)), /private-detail|private-body/)
  }
  assert.equal(calls.length, 1)
})

test('缺少详情时返回空值，插件报错、私密字段和未脱敏回复只返回固定失败码', async (t) => {
  const plain = await fixture(t, { tools: [lookup] }).open()
  assert.equal(await client(plain).post('diagnostic', record(plain)), null)
  const replies = [
    { summary: 'ok', details: 'private-body' },
    { summary: 'ok', suggestion: 'Bearer private-token' },
    { summary: 'https://example.invalid/private-url' },
    { summary: 'private\nstack' },
    { summary: 'private'.repeat(80) },
    new Error('private-exception')
  ]
  const app = await fixture(t, {
    tools: [lookup],
    diagnostics: {
      async getDetail() {
        const next = replies.shift()
        if (next instanceof Error) throw next
        return next
      }
    }
  }).open()
  const event = record(app)
  const { post, get } = client(app)
  const count = replies.length
  for (let i = 0; i < count; i++)
    assert.deepEqual(await post('diagnostic', event, 503), { code: 'DETAIL_UNAVAILABLE' })
  assert.equal(await post('diagnostic', event), null)
  assert.doesNotMatch(JSON.stringify(await get('diagnostics')), /private/)
})

test('超时会中断详情读取，即使插件不理会取消也能退出', async (t) => {
  const app = await fixture(t, { tools: [lookup] }).open()
  const event = record(app)
  let aborted = false
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const pending = readDetail(
      app.monitor,
      event,
      {
        getDetail({ signal }) {
          signal.addEventListener('abort', () => {
            aborted = true
          })
          return new Promise(() => {})
        }
      },
      'zh'
    )
    t.mock.timers.tick(3001)
    await assert.rejects(pending, /DETAIL_UNAVAILABLE/)
    assert(aborted)

    const late = readDetail(
      app.monitor,
      event,
      {
        getDetail({ signal }) {
          return new Promise((resolve) => {
            signal.addEventListener('abort', () => resolve({ summary: '过期摘要' }))
          })
        }
      },
      'zh'
    )
    t.mock.timers.tick(3001)
    await assert.rejects(late, /DETAIL_UNAVAILABLE/)
  } finally {
    t.mock.timers.reset()
  }
})

test('业务码在对话中按语言展示，日志清除后仍可用原事件从归档读取并安全解读', async (t) => {
  const prompts: ModelInput[] = []
  let reads = 0
  const { open } = fixture(
    t,
    {
      tools: [lookup],
      errors,
      diagnostics: {
        async getDetail() {
          reads++
          return { summary: 'private-detail' }
        }
      }
    },
    async (input) => {
      prompts.push(input)
      return { type: 'answer', text: 'Check status.' }
    }
  )
  const first = await open()
  const actor = client(first)
  assert.deepEqual((await actor.get('catalog')).errorCatalog, errors)
  assert.deepEqual(first.noticeLabels[code], errors[code].title)
  const last = (await actor.chat('ask', { question: '/lookup' })).turns.at(-1)!
  assert.equal(last.status, 'failed')
  assert.equal(last.code, code)
  assert.equal(last.text, '索引未就绪 检查进度。')
  const shown = await actor.chat('state', {}, 'en')
  assert.equal(shown.turns.at(-1)!.text, 'Index not ready Check progress.')
  assert.doesNotMatch(JSON.stringify(shown), /private-exception/)
  assert.equal(reads, 0)
  const task = first.monitor.tasks.get(last.traceId)!
  const event = diagnosticKey(taskDiagnostics(task).at(-1)!)!
  assert.equal(event.code, code)
  first.monitor.journal.clear()
  assert.equal((await actor.post('diagnostic', event)).summary, 'private-detail')
  await first.close()
  const second = await open()
  const archived = client(second)
  assert(!second.monitor.tasks.has(last.traceId))
  assert(!second.monitor.journal.recent.some((row) => row.traceId === last.traceId))
  assert.deepEqual(await archived.post('diagnostic', event, 401, { Authorization: actor.authorization }), {
    code: 'INVALID_TOKEN'
  })
  assert.equal((await archived.post('diagnostic', event)).summary, 'private-detail')
  assert.equal((await archived.chat('explain', { event }, 'en')).turns.at(-1)?.code, 'AI_ANSWER')
  assert.equal(prompts.length, 1)
  assert.equal(reads, 2)
  assert.deepEqual(prompts[0].catalog, [])
  assert.deepEqual(prompts[0].history, [])
  assert.match(prompts[0].question, /INDEX_NOT_READY/)
  assert.match(prompts[0].question, /"status":"failed"/)
  assert(!prompts[0].question.includes(event.eventId))
  assert(!prompts[0].question.includes(event.traceId))
  assert.doesNotMatch(prompts[0].question, /private|Check progress/)
})

test('事件解读隔离同会话历史、详情和工具，拒绝模型调用与待审批期间的解读', async (t) => {
  let writes = 0
  let details = 0
  const prompts: ModelInput[] = []
  const submit = defineTool({
    ...sample,
    name: 'submit',
    level: 'write',
    carton: { ...sample.carton, action: 'submit' },
    confirm: () => ['private-preview'],
    handler: () => {
      writes++
      return 'ok'
    }
  })
  const app = await fixture(
    t,
    {
      tools: [lookup, submit],
      levels: ['read', 'write'],
      diagnostics: {
        async getDetail() {
          details++
          return { summary: 'private-detail' }
        }
      }
    },
    async (input) => {
      prompts.push(input)
      return prompts.length === 1
        ? { type: 'answer', text: 'private-reply' }
        : { type: 'tool', name: 'submit', args: {} }
    }
  ).open()
  const event = record(app)
  const { chat, post, sessionId } = client(app)
  await chat('ask', { question: 'private-message' })
  const turn = (await chat('explain', { event })).turns.at(-1)!
  assert.equal(turn.code, 'AI_INVALID_OUTPUT')
  assert.equal(prompts.length, 3)
  for (const input of prompts.slice(1)) {
    assert.deepEqual(input.catalog, [])
    assert.deepEqual(input.history, [])
    const facts = JSON.parse(input.question.slice(input.question.indexOf('{')))
    assert.deepEqual(facts, { status: 'error', code, op: 'sample.lookup' })
    assert.doesNotMatch(input.question, /private/)
  }
  await chat('approval', { approvalRequired: true })
  const waiting = (await chat('ask', { question: '/submit' })).turns.at(-1)!
  assert(waiting.pending)
  assert.deepEqual(await post('explain', { sessionId, event }, 409), { code: 'CONFIRM_REQUIRED' })
  assert.equal(prompts.length, 3)
  assert.equal(writes, 0)
  assert.equal(details, 0)
})

test('独立演练可读取已归档示例的双语详情，未接模型时不启动解读', async (t) => {
  const app = await startDemo()
  t.after(() => app.close())
  const { get, post, sessionId } = client(app)
  const page: HistoryPage = await get('history?q=DEMO_LOOKUP_TIMEOUT')
  assert.equal(page.tasks.length, 1)
  const event = diagnosticKey(taskDiagnostics(page.tasks[0]).at(-1)!)!
  assert.equal(event.code, 'DEMO_LOOKUP_TIMEOUT')
  assert.equal(app.monitor.tasks.size, 0)
  assert.match((await post('diagnostic', event)).summary, /30 秒/)
  assert.match((await post('diagnostic', event, 200, { 'Accept-Language': 'en' })).summary, /30 seconds/)
  assert.deepEqual(await post('explain', { sessionId, event }, 409), { code: 'AI_UNAVAILABLE' })
  assert.equal(app.monitor.tasks.size, 0)
})

test('解读适配器报错不向对话或日志泄露异常内容，也不会改写原事件', async (t) => {
  const app = await fixture(t, { tools: [lookup] }, async () => {
    throw new Error('private-provider-error')
  }).open()
  const event = record(app)
  const { chat, get } = client(app)
  const response = await chat('explain', { event }, 'en')
  const turn = response.turns.at(-1)!
  assert.equal(turn.code, 'AI_UNAVAILABLE')
  assert.equal(turn.status, 'failed')
  assert.notEqual(turn.traceId, event.traceId)
  assert.doesNotMatch(
    JSON.stringify([response, await get('diagnostics'), await get('history')]),
    /private-provider-error/
  )
  const original = app.monitor.journal.recent.filter((row) => row.traceId === event.traceId)
  assert.equal(original.length, 1)
  assert.deepEqual(diagnosticKey(original[0]), event)
})
