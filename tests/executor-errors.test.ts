import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import {
  Executor,
  ToolError,
  defineFlow,
  defineTool,
  validateErrorCatalog,
  type ErrorCatalog,
  type StepEvent
} from '../executor'
import { isSafeDiagnosticLine } from '../executor/errors'

const code = 'INDEX_NOT_READY'
const title = { zh: '索引尚未就绪', en: 'Index not ready' }
const suggestion = { zh: '请先检查索引进度。', en: 'Check indexing progress first.' }
const errors = { [code]: { title, suggestion, retryable: true } }
const meta = {
  name: 'lookup',
  title: '查询',
  description: '读取测试数据',
  input: z.strictObject({}),
  carton: { tool: 'sample', label: '示例', role: 'observe', action: 'lookup', stage: 1 }
} as const
const request = { type: 'tool', name: meta.name, args: {} } as const

test('静态错误目录和按需诊断共用展示边界，拦截控制符、链接、常见凭据和堆栈', () => {
  assert(isSafeDiagnosticLine('已就绪 3/4，等待最后一个副本。'))
  assert(isSafeDiagnosticLine('Check the index and retry in 5 minutes.'))
  assert(!isSafeDiagnosticLine('x'.repeat(501)))
  for (const line of [
    'trailing\n',
    '\u2066hidden',
    'visit https://example.invalid',
    'www.example.invalid',
    'Bearer example',
    'ｐａｓｓｗｏｒｄ＝example',
    'API_KEY: example',
    '密码：示例',
    'sk-' + 'x'.repeat(20),
    'ghp_' + 'x'.repeat(20),
    '-----BEGIN PRIVATE KEY-----',
    'at lookup (example.ts:3:2)',
    'at example.Client.call(Client.java:8)',
    'File "example.py", line 5'
  ]) {
    assert(!isSafeDiagnosticLine(line))
    assert.throws(() => validateErrorCatalog({ [code]: { title, suggestion: { ...suggestion, en: line } } }))
  }
})

test('业务错误目录只接受双语静态说明，禁止覆盖审批、恢复和流程控制码', () => {
  assert.deepEqual(validateErrorCatalog(), {})
  assert.deepEqual(validateErrorCatalog(errors), errors)
  for (const key of [
    'CONFIRM_REQUIRED',
    'CONFIRMED',
    'TOOL_STARTED',
    'STEP_COMPLETED',
    'TOOL_COMPLETED',
    'SHADOW_ONLY',
    'WRITE_VERIFIED',
    'WAIT_TIMEOUT',
    'VERIFY_FAILED',
    'NEEDS_HUMAN',
    'AUTOMATION_FINISHED',
    'GROUP_NOT_ALLOWED',
    'GROUPS_CHANGED',
    'HISTORY_IMPORT_COMPLETE',
    'HISTORY_STORE_FAILED',
    'USAGE_STORE_FAILED',
    'POLL_SUMMARY',
    'MONITOR_STARTED',
    'private code',
    '0INDEX',
    'X'.repeat(49),
    '__proto__'
  ]) {
    assert.throws(() => validateErrorCatalog({ [key]: { title } }), /业务错误码/)
  }
  for (const value of [
    null,
    [],
    { title: { zh: title.zh } },
    { title: { ...title, zh: ' ' } },
    { title: { ...title, en: 'line\nbreak' } },
    { title: { ...title, zh: '字'.repeat(81) } },
    { title, suggestion: { ...suggestion, en: 'x'.repeat(241) } },
    { title, retryable: 'true' },
    { title, details: 'private' }
  ])
    assert.throws(() => validateErrorCatalog({ [code]: value } as ErrorCatalog), /业务错误说明/)
  assert.throws(() => new Executor({ tools: [], errors: { CONFIRM_REJECTED: { title } } }), /业务错误码/)
})

test('工具失败时仅使用启动时注册的业务码和静态说明，不读取异常详情或自动重试', async (t) => {
  const events: StepEvent[] = []
  const declared: ErrorCatalog = structuredClone(errors)
  let calls = 0
  let thrown: unknown = Object.assign(new ToolError(code), {
    message: 'private',
    stack: 'private',
    cause: 'private'
  })
  const tool = defineTool({
    ...meta,
    level: 'read',
    async handler() {
      calls++
      throw thrown
    }
  })
  const app = new Executor({ tools: [tool], errors: declared, report: (event) => events.push(event) })
  t.after(() => app.drain())
  declared[code].title.zh = 'private'
  declared.UNKNOWN = { title }
  const result = await app.invoke(request)
  assert.equal(calls, 1)
  assert.equal(result.status, 'failed')
  assert.equal(result.code, code)
  assert.equal(result.text, title.zh + ' ' + suggestion.zh)
  assert.deepEqual(app.checkpoint(result.traceId), { status: 'failed', code })
  assert.deepEqual(
    events.map((event) => event.code),
    ['TOOL_STARTED', code]
  )
  assert.doesNotMatch(JSON.stringify(events), /索引|private/)
  for (thrown of [
    new Error(code),
    { name: 'ToolError', code },
    new ToolError('UNKNOWN'),
    new ToolError('CONFIRMED'),
    new ToolError('TOOL_COMPLETED'),
    new ToolError('toString'),
    {
      get code() {
        throw Error('private')
      }
    }
  ]) {
    const unknown = await app.invoke(request)
    assert.equal(unknown.code, 'TOOL_FAILED')
    assert.equal(unknown.status, 'failed')
    assert.doesNotMatch(JSON.stringify(unknown), /private|UNKNOWN|INDEX_NOT_READY/)
  }
})

test('流程检查和轮询可以主动停止并返回业务码，后续步骤不再执行', async (t) => {
  let checks = 0
  const tool = defineTool({ ...meta, level: 'read', handler: () => String(++checks) })
  const stop = () => {
    throw new ToolError(code)
  }
  const checksToRun = [{ verify: stop }, { wait: { everyMs: 200, timeoutMs: 3000, until: stop } }]
  for (const guard of checksToRun) {
    const flow = defineFlow({
      name: 'inspect',
      title: meta.title,
      description: meta.description,
      input: meta.input,
      steps: [
        { id: 'guard', tool: tool.name, args: () => ({}), ...guard },
        { id: 'next', tool: tool.name, args: () => ({}) }
      ]
    })
    const app = new Executor({ tools: [tool], flows: [flow], errors })
    t.after(() => app.drain())
    const result = await app.invoke({ type: 'flow', name: flow.name, args: {} })
    assert.equal(result.status, 'failed')
    assert.equal(result.code, code)
  }
  assert.equal(checks, 2)
})

test('业务异常不能替代审批或干预预览，批准后失败仍须核对结果', async (t) => {
  let calls = 0
  let previewReady = false
  const tool = defineTool({
    ...meta,
    level: 'write',
    confirm: () => {
      if (!previewReady) throw new ToolError(code)
      return ['确认更新示例']
    },
    handler: () => {
      calls++
      throw new ToolError(code)
    }
  })
  const app = new Executor({ tools: [tool], errors, levels: ['write'] })
  t.after(() => app.drain())
  assert.equal((await app.invoke(request)).code, 'TOOL_FAILED')
  previewReady = true
  const pending = await app.invoke(request)
  assert.equal(pending.code, 'CONFIRM_REQUIRED')
  assert.equal(calls, 0)
  const decision = await app.decide(pending.pending!.id, 'approved')
  assert.equal(decision.code, code)
  assert.equal(decision.status, 'failed')
  assert.equal((await app.decide(pending.pending!.id, 'approved')).code, 'CONFIRM_INVALID')
  assert.equal(calls, 1)
})
