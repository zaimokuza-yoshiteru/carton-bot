import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { Executor, defineFlow, defineTool, type ExecutorOptions, type StepEvent } from '../executor'
import crashingTool from './executor-crash'

const input = z.object({ item: z.string().min(1) })
const base = {
  name: 'inspect',
  title: '只读检查',
  description: '检查项目',
  input,
  carton: { tool: 'sample', label: '项目检查', role: 'quality', action: 'inspect', stage: 1 }
} as const
const read = defineTool({ ...base, level: 'read', handler: ({ item }) => item })
const writeBase = {
  ...base,
  name: 'assign',
  title: '分派任务',
  level: 'write',
  carton: { ...base.carton, action: 'assign', stage: 4 }
} as const
const request = { type: 'tool', name: 'assign', args: { item: 'fixture' } } as const
const actor = { sessionId: 'session_a', actor: 'ai', entry: 'chat', startSeq: 2 } as const

// Node runs after hooks in registration order. Windows needs all SQLite handles closed before unlink.
const cleanup = new WeakMap<TestContext, (() => void)[]>()
function defer(t: TestContext, fn: () => void) {
  const hooks = cleanup.get(t) ?? []
  if (!cleanup.has(t)) {
    cleanup.set(t, hooks)
    t.after(() => hooks.forEach((clean) => clean()))
  }
  hooks.unshift(fn)
}
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'carton-executor-'))
  defer(t, () => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'executor.sqlite')
}
function create(t: TestContext, options: ExecutorOptions) {
  const app = new Executor(options)
  defer(t, () => app.close())
  return app
}

test('目录和执行共享授权与严格校验，流程的任一工具被禁用时不可调用', async (t) => {
  const write = defineTool({ ...writeBase, confirm: () => ['确认变更'], handler: () => assert.fail() })
  const flow = defineFlow({
    name: 'review',
    title: '处理',
    description: '读取并处理',
    input,
    steps: [
      { id: 'check', tool: 'inspect', args: ({ item }) => ({ item }) },
      { id: 'change', tool: 'assign', args: (_, results) => ({ item: results.check }) }
    ]
  })
  const app = create(t, { tools: [write, read], flows: [flow] })
  assert.deepEqual(
    app.catalog().map((c) => c.name),
    ['inspect']
  )
  assert.equal(app.catalog()[0].input.additionalProperties, false)
  assert.deepEqual(app.registry().tools[0].actions, [['inspect', '只读检查', 1]])
  assert.equal((await app.invoke(request)).code, 'NOT_ALLOWED')
  assert.equal(app.validate({ ...request, type: 'flow', name: 'review' }), false)
  assert.equal(app.validate({ ...request, name: 'inspect', args: {} }), false)
  assert.equal(app.validate({ ...request, name: 'inspect', args: { item: 'ok', extra: 1 } }), false)
  assert.equal((await app.invoke({ ...request, name: 'inspect', args: { item: 42 } })).code, 'INVALID_INPUT')
  assert.throws(() => new Executor({ tools: [read], flows: [{ ...flow, name: 'inspect' }] }), /重复/)
  assert.throws(() => new Executor({ tools: [read, { ...read, name: 'also_inspect' }] }), /冲突/)
  assert.throws(() => new Executor({ tools: [read], flows: [flow] }), /未知/)
  // @ts-expect-error Runtime callers must be checked even if TypeScript rejects the definition.
  assert.throws(() => defineTool({ ...writeBase, handler: () => '' }), /confirm/)
})

test('执行器为同一工具合并翻译与操作岗位，保持原始能力目录和权限', (t) => {
  const display = { en: { name: 'Example', group: 'Checks' } }
  const actionDisplay = { en: 'Assign' }
  const inspect = defineTool({
    ...base,
    level: 'read',
    carton: { ...base.carton, group: '检查', display },
    handler: () => 'ok'
  })
  const assign = defineTool({
    ...writeBase,
    confirm: () => ['确认'],
    handler: () => 'ok',
    carton: {
      ...writeBase.carton,
      group: '检查',
      actionRole: 'feedback',
      actionDisplay,
      display: { en: { description: 'Test tool' }, zh: { name: '样例' } }
    }
  })
  display.en.name = 'Changed'
  actionDisplay.en = 'Changed'
  const tools = [inspect, assign]
  const limited = create(t, { tools })
  assert.deepEqual(limited.registry().tools[0].actions, [['inspect', '只读检查', 1]])
  assert.deepEqual(limited.registry().tools[0].display, { en: { name: 'Example', group: 'Checks' } })
  assert.deepEqual(limited.catalog(), create(t, { tools: [read] }).catalog())
  const app = create(t, { tools, levels: ['read', 'write'] })
  assert.deepEqual(app.registry().tools, [
    {
      id: 'sample',
      name: '项目检查',
      role: 'quality',
      group: '检查',
      display: { en: { name: 'Example', group: 'Checks', description: 'Test tool' }, zh: { name: '样例' } },
      actions: [
        ['inspect', '只读检查', 1],
        ['assign', '分派任务', 4, { role: 'feedback', display: { en: 'Assign' } }]
      ]
    }
  ])
  assert.equal(app.catalog()[1].title, '分派任务')
  assert.equal(app.catalog()[1].level, 'write')
  const changed = { ...assign, carton: { ...assign.carton, display: { en: { name: 'Other' } } } }
  assert.throws(() => new Executor({ tools: [inspect, changed], levels: ['read', 'write'] }), /展示信息冲突/)
  const other = {
    ...read,
    name: 'other',
    carton: { ...read.carton, tool: 'other', role: 'feedback', label: 'Example' }
  } as const
  assert.throws(
    () => new Executor({ tools: [...tools, other], levels: ['read', 'write'] }),
    /组内工具名称重复/
  )
})

test('SDK 拒绝未知岗位和格式不正确的翻译', () => {
  for (const metadata of [
    { role: 'other' },
    { actionRole: 'other' },
    { display: { en: 'Text' } },
    { actionDisplay: { en: ' ' } },
    { actionDisplay: { en: 'Read', description: 'extra' } }
  ]) {
    assert.throws(() =>
      defineTool({
        ...base,
        level: 'read',
        handler: () => 'ok',
        carton: Object.assign({}, base.carton, metadata)
      })
    )
  }
})

test('确认号绑定会话和原始参数，审批时复核目标，禁止并发重放', async (t) => {
  let count = 0,
    target = 'original'
  const events: StepEvent[] = []
  const write = defineTool({
    ...writeBase,
    confirm: ({ item }) => [item, target],
    handler: ({ item }) => {
      count++
      return item
    }
  })
  const app = create(t, { tools: [write], levels: ['write'], report: (e) => events.push(e) })
  const first = await app.invoke(request, actor)
  assert.equal(first.status, 'waiting')
  assert.equal((await app.decide(first.pending!.id, 'approved', 'session_b')).code, 'CONFIRM_INVALID')
  target = 'a different record'
  assert.equal((await app.decide(first.pending!.id, 'approved', actor.sessionId)).code, 'TARGET_CHANGED')
  assert.equal(count, 0)
  const input = { item: 'original' }
  const next = await app.invoke({ ...request, args: input }, actor)
  input.item = 'substitution'
  next.pending!.details[0] = 'forged'
  const results = await Promise.all(
    [0, 1].map(() => app.decide(next.pending!.id, 'approved', actor.sessionId))
  )
  assert.equal(results[0].text, 'original')
  assert.equal(results[1].code, 'CONFIRM_INVALID')
  assert.equal(count, 1)
  const trace = events.filter((e) => e.traceId === next.traceId)
  assert.deepEqual(
    trace.map((e) => e.seq),
    [3, 4, 5, 6]
  )
  assert.deepEqual(
    trace.map((e) => e.code),
    ['CONFIRM_REQUIRED', 'CONFIRMED', 'TOOL_STARTED', 'TOOL_COMPLETED']
  )
  assert.equal(trace.at(-1)?.status, 'completed')
  assert.equal((await app.invoke(request, { ...actor, traceId: next.traceId })).code, 'TRACE_CONFLICT')
})

test('关闭审批仅跳过预览与等待，保留权限、参数、资源锁、演练和真实审计来源', async (t) => {
  const database = fixture(t)
  const events: StepEvent[] = []
  let writes = 0
  const write = defineTool({
    ...writeBase,
    resources: ['sample'],
    confirm: () => assert.fail('不应调用预览'),
    handler: () => {
      writes++
      return 'done'
    }
  })
  const opts: ExecutorOptions = {
    database,
    tools: [write, read],
    levels: ['read', 'write'],
    approvalRequired: false,
    report: (e) => events.push(e)
  }
  const app = create(t, opts)
  assert.equal((await create(t, { ...opts, levels: ['read'] }).invoke(request)).code, 'NOT_ALLOWED')
  assert.equal((await app.invoke({ ...request, args: { item: '' } })).code, 'INVALID_INPUT')
  assert.equal((await create(t, { ...opts, dryRun: true }).invoke(request)).code, 'SHADOW_ONLY')
  assert.equal((await app.invoke({ ...request, name: 'inspect' })).code, 'TOOL_COMPLETED')
  const [first, busy] = await Promise.all([app.invoke(request, actor), app.invoke(request, actor)])
  assert.equal(first.code, 'TOOL_COMPLETED')
  assert.equal(first.pending, undefined)
  assert.equal(busy.code, 'RESOURCE_BUSY')
  assert.equal(writes, 1)
  assert.deepEqual(
    events.filter((e) => e.code === 'CONFIRM_SKIPPED').map((e) => e.traceId),
    [first.traceId]
  )
  const codes = ['CONFIRM_SKIPPED', 'TOOL_STARTED', 'TOOL_COMPLETED']
  assert.deepEqual(
    events.filter((e) => e.traceId === first.traceId).map((e) => e.code),
    codes
  )
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    const rows = db.prepare('SELECT * FROM executor_audit WHERE trace_id=? ORDER BY seq').all(first.traceId)
    assert.deepEqual(
      rows.map((row) => row.result_code),
      codes
    )
    assert(rows.every((row) => row.confirm_id === null && row.actor === 'ai' && row.entry === 'chat'))
  } finally {
    db.close()
  }
})

test('发送和不可逆工具仍须显式授权，审批开关只控制确认卡', async (t) => {
  for (const level of ['send', 'irreversible'] as const) {
    let calls = 0
    const tool = defineTool({
      ...writeBase,
      level,
      confirm: () => ['测试操作'],
      handler: () => String(++calls)
    })
    const tools = [tool]
    const restricted = create(t, { tools, levels: ['read', 'write'], approvalRequired: false })
    assert.equal((await restricted.invoke(request, actor)).code, 'NOT_ALLOWED')
    const manual = create(t, { tools, levels: [level], approvalRequired: true })
    const { pending } = await manual.invoke(request, actor)
    assert(pending)
    await manual.decide(pending.id, 'rejected', actor.sessionId)
    assert.equal(calls, 0)
    const automatic = create(t, { tools, levels: [level], approvalRequired: false })
    assert.equal((await automatic.invoke(request, actor)).code, 'TOOL_COMPLETED')
    assert.equal(calls, 1)
  }
})

test('审批策略仅在任务开始时读取一次，切换开关不会替现有任务作出决定', async (t) => {
  let required = true,
    samples = 0,
    writes = 0,
    previews = 0
  const write = defineTool({
    ...writeBase,
    confirm: () => {
      previews++
      return ['确认变更']
    },
    handler: () => {
      if (++writes === 2) required = true
      return 'done'
    }
  })
  const flow = defineFlow({
    name: 'process',
    title: '处理',
    description: '连续两步变更',
    input,
    steps: [
      { id: 'one', tool: write.name, args: (i) => i },
      { id: 'two', tool: write.name, args: (i) => i }
    ]
  })
  const app = create(t, {
    tools: [write],
    flows: [flow],
    levels: ['write'],
    approvalRequired: () => {
      samples++
      return required
    }
  })
  const action = { ...request, type: 'flow', name: flow.name } as const
  const first = await app.invoke(action)
  required = false
  assert.equal(first.code, 'CONFIRM_REQUIRED')
  const second = await app.decide(first.pending!.id, 'approved')
  assert.equal(second.code, 'CONFIRM_REQUIRED')
  assert.equal((await app.decide(second.pending!.id, 'rejected')).code, 'CONFIRM_REJECTED')
  assert.deepEqual([samples, writes, previews], [1, 1, 3])

  // The first automatic write switches approval back on. The second belongs to the same run.
  assert.equal((await app.invoke(action)).code, 'TOOL_COMPLETED')
  assert.deepEqual([samples, writes, previews], [2, 3, 3])
  assert.equal((await app.invoke(request)).code, 'CONFIRM_REQUIRED')
  assert.deepEqual([samples, writes, previews], [3, 3, 4])
})

test('缺省、读取失败或非布尔审批设置都要求人工确认', async (t) => {
  const tool = defineTool({ ...writeBase, confirm: () => ['变更'], handler: () => assert.fail() })
  for (const approvalRequired of [
    undefined,
    true,
    () => {
      throw Error('unavailable')
    },
    () => 0 as unknown as boolean
  ]) {
    const app = create(t, { tools: [tool], levels: ['write'], approvalRequired })
    assert.equal((await app.invoke(request)).code, 'CONFIRM_REQUIRED')
  }
})

test('拒绝、过期和演练都不执行写操作，演练也不查凭据或预览', async (t) => {
  const events: StepEvent[] = []
  let calls = 0,
    previews = 0
  const write = defineTool({
    ...writeBase,
    credentials: ['token'],
    confirm: () => {
      previews++
      return ['提交']
    },
    handler: () => {
      calls++
      return ''
    }
  })
  const opts: ExecutorOptions = {
    tools: [write],
    levels: ['write'],
    credentials: { get: async () => 'key' },
    report: (event) => events.push(event)
  }
  const app = create(t, opts)
  const first = await app.invoke(request)
  assert.equal((await app.decide(first.pending!.id, 'rejected')).code, 'CONFIRM_REJECTED')
  const short = create(t, { ...opts, confirmationMs: 5 })
  const second = await short.invoke(request)
  await sleep(15)
  short.expire()
  assert.equal(events.at(-1)?.code, 'CONFIRM_EXPIRED')
  assert.equal((await short.decide(second.pending!.id, 'approved')).code, 'CONFIRM_INVALID')
  const dry = create(t, { ...opts, dryRun: true, credentials: undefined })
  assert.equal((await dry.invoke(request)).code, 'SHADOW_ONLY')
  assert.equal(previews, 2)
  assert.equal(calls, 0)
})

test('凭据按需获取，敏感结果和异常不泄漏，审计仅存参数摘要及状态', async (t) => {
  const database = fixture(t)
  const secret = 'credential_secret'
  const credentials = {
    get: async (name: string) => {
      assert.equal(name, 'token')
      return secret
    }
  }
  const events: StepEvent[] = []
  const task = { ...request, name: 'inspect', args: { item: 'private_input' } }
  const inspect = defineTool({
    ...base,
    level: 'read',
    credentials: ['token'],
    handler: (_, ctx) => ctx.credentials.token
  })
  const sensitive = defineTool({
    ...base,
    level: 'read',
    name: 'hidden',
    carton: { ...base.carton, action: 'hidden' },
    sensitive: true,
    handler: () => 'private_result'
  })
  const fail = defineTool({
    ...base,
    level: 'read',
    name: 'fail',
    carton: { ...base.carton, action: 'fail' },
    handler: () => {
      throw Error('private_error')
    }
  })
  const app = create(t, {
    database,
    tools: [inspect, sensitive, fail],
    credentials,
    report: (e) => events.push(e)
  })
  const results = await Promise.all(
    ['inspect', 'hidden', 'fail'].map((name) => app.invoke({ ...task, name }, actor))
  )
  assert.deepEqual(
    results.map((r) => r.status),
    ['completed', 'completed', 'failed']
  )
  const db = new DatabaseSync(database, { readOnly: true })
  const audit = db.prepare('SELECT * FROM executor_audit').all()
  db.close()
  assert.equal(audit.length, 6)
  assert.equal(audit[0].actor, 'ai')
  assert.equal(audit[0].entry, 'chat')
  assert.match(String(audit[0].args_digest), /^[a-f0-9]{64}$/)
  assert.doesNotMatch(JSON.stringify({ results, events, audit }), /private_|credential_secret|session_a/)
  assert.equal((await create(t, { tools: [inspect] }).invoke(task)).code, 'CREDENTIAL_MISSING')
})

test('共用数据库的执行器互斥资源，异常后释放锁且监控中断不重试', async (t) => {
  const database = fixture(t)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let attempts = 0
  const tool = defineTool({
    ...base,
    level: 'read',
    resources: ['profile', 'browser'],
    handler: async () => {
      if (++attempts === 1) {
        await gate
        throw Error('no')
      }
      return 'done'
    }
  })
  const options = {
    database,
    tools: [tool],
    report: () => {
      throw Error('monitor offline')
    }
  }
  const a = create(t, options),
    b = create(t, options)
  const action = { ...request, name: 'inspect' }
  const run = a.invoke(action)
  assert.equal((await b.invoke(action)).code, 'RESOURCE_BUSY')
  release()
  assert.equal((await run).status, 'failed')
  assert.equal((await b.invoke(action)).text, 'done')
  assert.equal(attempts, 2)
})

test('流程只轮询读操作，等待有心跳、校验和截止时间', async (t) => {
  let checks = 0
  const events: StepEvent[] = []
  const poll = defineTool({ ...base, level: 'read', handler: () => (++checks >= 2 ? 'ready' : 'starting') })
  const flow = defineFlow({
    name: 'polling',
    title: '等待',
    description: '状态检查',
    input,
    steps: [
      {
        id: 'first',
        tool: 'inspect',
        args: (i) => i,
        wait: { everyMs: 5, timeoutMs: 3000, until: (result) => result === 'ready' }
      },
      {
        id: 'next',
        tool: 'inspect',
        args: (_, results) => ({ item: results.first }),
        verify: (result) => result === 'ready'
      }
    ]
  })
  const timeout = defineFlow({
    ...flow,
    input,
    name: 'timeout',
    steps: [
      {
        id: 'first',
        tool: 'inspect',
        args: (i) => i,
        wait: { everyMs: 20, timeoutMs: 10, until: () => false }
      }
    ]
  })
  const app = create(t, { tools: [poll], flows: [flow, timeout], report: (e) => events.push(e) })
  const action = { ...request, name: 'polling', type: 'flow' } as const
  assert.equal((await app.invoke(action)).text, 'ready\nready')
  assert.equal(checks, 3)
  assert.deepEqual(
    events.map((event) => event.code),
    ['TOOL_STARTED', 'WAIT_CONDITION', 'TOOL_STARTED', 'STEP_COMPLETED', 'TOOL_STARTED', 'TOOL_COMPLETED']
  )
  assert(events.some((e) => e.code === 'WAIT_CONDITION' && e.status === 'waiting'))
  assert(events.slice(0, -1).every((e) => ['running', 'waiting'].includes(e.status)))
  assert.equal((await app.invoke({ ...action, name: 'timeout' })).code, 'WAIT_TIMEOUT')
  assert.throws(
    () =>
      new Executor({
        tools: [defineTool({ ...writeBase, name: 'inspect', confirm: () => ['...'], handler: () => '' })],
        flows: [flow],
        levels: ['write']
      }),
    /轮询/
  )
})

test('流程只接受明确的布尔判断，错误的适配器返回值不能放行后续写入', async (t) => {
  let writes = 0
  const write = defineTool({
    ...writeBase,
    confirm: () => ['分派'],
    handler: () => {
      writes++
      return 'unexpected'
    }
  })
  // JS callers do not get the SDK's compile-time check for synchronous predicates.
  const wrong = [
    { verify: () => 'false' as unknown as boolean },
    { wait: { everyMs: 100, timeoutMs: 5000, until: () => Promise.resolve(false) as unknown as boolean } }
  ]
  for (const predicate of wrong) {
    const flow = defineFlow({
      name: 'checked',
      title: '校验后分派',
      description: '检查条件',
      input,
      steps: [
        { id: 'check', tool: 'inspect', args: (i) => i, ...predicate },
        { id: 'write', tool: 'assign', args: (i) => i }
      ]
    })
    const app = create(t, {
      tools: [read, write],
      flows: [flow],
      approvalRequired: false,
      levels: ['read', 'write']
    })
    const result = await app.invoke({ ...request, name: flow.name, type: 'flow' })
    assert.equal(result.code, 'VERIFY_FAILED')
    assert.equal(writes, 0)
  }
})

test('恢复已开始的轮询时，前一步读到另一个目标也不改查新目标或继续写入', async (t) => {
  const database = fixture(t)
  let target = 'revision_a'
  const inspected: string[] = []
  const resolve = defineTool({
    ...base,
    name: 'resolve',
    carton: { ...base.carton, action: 'resolve' },
    level: 'read',
    handler: () => target
  })
  const inspect = defineTool({
    ...base,
    level: 'read',
    handler: ({ item }) => {
      inspected.push(item)
      return item === 'revision_a' ? 'waiting' : 'ready'
    }
  })
  const write = defineTool({ ...writeBase, confirm: () => ['分派'], handler: () => assert.fail() })
  const flow = defineFlow({
    name: 'tracking',
    title: '跟踪',
    description: '跟踪同一个版本',
    input,
    steps: [
      { id: 'ref', tool: 'resolve', args: (i) => i },
      {
        id: 'wait',
        tool: 'inspect',
        args: (_, results) => ({ item: results.ref }),
        wait: { everyMs: 60_000, timeoutMs: 300_000, until: (result) => result === 'ready' }
      },
      { id: 'write', tool: 'assign', args: (_, results) => ({ item: results.ref }) }
    ]
  })
  const opts: ExecutorOptions = {
    database,
    tools: [resolve, inspect, write],
    flows: [flow],
    levels: ['read', 'write'],
    approvalRequired: false
  }
  const first = create(t, {
    ...opts,
    report: (event) => {
      if (event.code === 'WAIT_CONDITION') first.close()
    }
  })
  const task = { ...request, type: 'flow', name: flow.name } as const
  const stopped = await first.invoke(task)
  assert.equal(stopped.code, 'HOST_STOPPED')
  target = 'revision_b'
  const resumed = await create(t, opts).resume(stopped.traceId, task)
  assert.equal(resumed.code, 'VERIFY_FAILED')
  assert.equal(resumed.status, 'blocked')
  assert.deepEqual(inspected, ['revision_a'])
})

test('宿主重启后验证原请求，已完成的写步骤仅回读，失效确认需重新审批', async (t) => {
  const database = fixture(t)
  let writes = 0,
    reconciles = 0
  const tool = defineTool({
    ...writeBase,
    confirm: ({ item }) => [item],
    handler: () => {
      writes++
      return 'done'
    },
    reconcile: () => {
      reconciles++
      return 'done'
    }
  })
  const flow = defineFlow({
    name: 'two_changes',
    title: '两次变更',
    description: '每步独立确认',
    input,
    steps: [
      { id: 'one', tool: 'assign', args: (i) => i },
      { id: 'two', tool: 'assign', args: (i) => i }
    ]
  })
  const options: ExecutorOptions = { database, levels: ['write'], tools: [tool], flows: [flow] }
  const app = create(t, options)
  const action = { ...request, type: 'flow', name: 'two_changes' } as const
  const { traceId, pending } = await app.invoke(action, actor)
  const before = await app.decide(pending!.id, 'approved', actor.sessionId)
  assert.equal(writes, 1)
  const other = create(t, { ...options, approvalRequired: true })
  assert.equal((await other.resume(traceId, action, actor)).code, 'TRACE_CONFLICT')
  app.close()
  const automatic = create(t, { ...options, approvalRequired: false })
  assert.equal((await automatic.resume(traceId, action, actor)).code, 'TRACE_CONFLICT')
  assert.equal(writes, 1)
  assert.equal(
    (await other.resume(traceId, { ...action, args: { item: 'changed' } }, actor)).code,
    'TRACE_CONFLICT'
  )
  const after = await other.resume(traceId, action, actor)
  assert.notEqual(after.pending!.id, before.pending!.id)
  assert.equal((await other.decide(before.pending!.id, 'approved', actor.sessionId)).code, 'CONFIRM_INVALID')
  assert.equal(reconciles, 1)
  assert.equal(writes, 1)
  const result = await other.decide(after.pending!.id, 'approved', actor.sessionId)
  assert.equal(result.status, 'completed')
  assert.equal(writes, 2)
  assert.equal((await other.resume(traceId, action, actor)).code, 'TRACE_CONFLICT')
})

test('关闭审批时中断写入，恢复要求策略一致且只核实结果', async (t) => {
  const database = fixture(t)
  let writes = 0
  const events: StepEvent[] = []
  const tool = defineTool({
    ...writeBase,
    confirm: () => assert.fail(),
    handler: () => {
      writes++
      app.close()
      throw Error('interrupted')
    },
    reconcile: () => 'saved'
  })
  const options: ExecutorOptions = {
    database,
    tools: [tool],
    levels: ['write'],
    approvalRequired: false,
    report: (event) => events.push(event)
  }
  const app = create(t, options)
  const stopped = await app.invoke(request, actor)
  assert.equal(stopped.code, 'HOST_STOPPED')
  const restarted = create(t, { ...options, approvalRequired: true })
  assert.equal((await restarted.resume(stopped.traceId, request, actor)).code, 'TRACE_CONFLICT')
  const automatic = create(t, { ...options, approvalRequired: () => false })
  const result = await automatic.resume(stopped.traceId, request, actor)
  assert.equal(result.text, 'saved')
  assert.equal(writes, 1)
  assert.deepEqual(
    events.map((event) => event.code),
    ['CONFIRM_SKIPPED', 'TOOL_STARTED', 'WRITE_VERIFIED', 'TOOL_COMPLETED']
  )
})

test('写入瞬间宿主崩溃后收回资源锁，结果未核实前不自动重写', async (t) => {
  const database = fixture(t)
  const exited = spawnSync(process.execPath, [join(__dirname, 'executor-crash.js'), database], {
    timeout: 5000
  })
  assert.equal(exited.status, 42, exited.stderr.toString())
  let retries = 0
  const tool = defineTool({
    ...crashingTool,
    handler: () => {
      retries++
      return 'unexpected'
    }
  })
  const app = create(t, { database, tools: [tool], levels: ['irreversible'] })
  const result = await app.resume('crashed', { ...request, name: 'change' })
  assert.equal(result.code, 'NEEDS_HUMAN')
  assert.equal(result.status, 'blocked')
  assert.equal(retries, 0)
})

test('清理临时工作目录前可以等候活动调用结束和数据库释放', async (t) => {
  const database = fixture(t)
  const release = Promise.withResolvers<void>()
  let interrupted = false
  const tool = defineTool({
    ...base,
    level: 'read',
    resources: ['sample'],
    async handler(_, { signal }) {
      signal.addEventListener(
        'abort',
        () => {
          interrupted = true
        },
        { once: true }
      )
      await release.promise
      signal.throwIfAborted()
      return 'unexpected'
    }
  })
  const app = create(t, { database, tools: [tool] })
  const action = { ...request, name: tool.name }
  const job = app.invoke(action, { traceId: 'draining' })
  app.close()
  let closed = false
  const done = app.drain().then(() => {
    closed = true
  })
  assert(interrupted)
  assert.equal((await app.invoke(action)).code, 'HOST_STOPPED')
  assert(!closed)
  assert.equal(app.checkpoint('draining')?.code, 'TOOL_STARTED')
  release.resolve()
  await Promise.all([done, app.drain()])
  assert.equal((await job).code, 'HOST_STOPPED')
  assert.throws(() => app.checkpoint('draining'))
  await app.drain()
  await create(t, { database, tools: [read] }).drain()
})

test('等待阶段关闭宿主并恢复，持久化序号继续递增且沿用第一次轮询的截止时间', async (t) => {
  const database = fixture(t)
  const events: StepEvent[] = []
  const task = { ...request, name: 'poll', type: 'flow' } as const
  const flow = defineFlow({
    name: 'poll',
    title: '等待完成',
    description: '持续等待',
    input,
    steps: [
      {
        id: 'loop',
        tool: 'inspect',
        args: (i) => i,
        wait: { everyMs: 60_000, timeoutMs: 300_000, until: () => false }
      }
    ]
  })
  const opts = { database, tools: [read], flows: [flow], onWait: () => {} }
  const app = create(t, {
    ...opts,
    report: (e) => {
      events.push(e)
      if (e.status === 'waiting') app.close()
    }
  })
  const result = await app.invoke(task)
  assert.equal(result.code, 'HOST_STOPPED')
  assert.equal(events.at(-1)?.status, 'waiting')
  const db = new DatabaseSync(database)
  db.prepare('UPDATE executor_audit SET at=at-600000').run()
  db.close()
  const restarted = create(t, { ...opts, report: (e) => events.push(e) })
  assert.equal((await restarted.resume(result.traceId, task)).code, 'WAIT_TIMEOUT')
  assert.deepEqual(
    events.map((e) => e.seq),
    [1, 2, 3]
  )
})

test('等待已完成后停在审批，重启只复核一次当前条件，不受旧轮询期限影响', async (t) => {
  const database = fixture(t)
  let checks = 0,
    writes = 0,
    state = 'ready'
  const poll = defineTool({
    ...base,
    level: 'read',
    handler: () => {
      checks++
      return state
    }
  })
  const write = defineTool({
    ...writeBase,
    confirm: ({ item }) => [item],
    handler: () => {
      writes++
      return 'done'
    }
  })
  const flow = defineFlow({
    name: 'ready_then_assign',
    title: '就绪后分派',
    description: '先等待，再由人确认分派',
    input,
    steps: [
      {
        id: 'check',
        tool: 'inspect',
        args: (i) => i,
        wait: { everyMs: 20, timeoutMs: 1000, until: (value) => value.startsWith('ready') }
      },
      { id: 'assign', tool: 'assign', args: (_, results) => ({ item: results.check }) }
    ]
  })
  const opts: ExecutorOptions = {
    database,
    tools: [poll, write],
    levels: ['read', 'write'],
    flows: [flow],
    onWait: () => {}
  }
  const task = { ...request, type: 'flow', name: flow.name } as const
  const app = create(t, opts)
  const first = await app.invoke(task, actor)
  const changed = await app.invoke(task, actor)
  assert.equal(checks, 2)
  app.close()
  const db = new DatabaseSync(database)
  db.prepare('UPDATE executor_audit SET at=at-600000').run()
  db.close()
  const restarted = create(t, opts)
  state = 'ready now'
  const result = await restarted.resume(first.traceId, task, actor)
  assert.equal(result.code, 'CONFIRM_REQUIRED')
  assert.notEqual(result.pending!.id, first.pending!.id)
  assert.deepEqual(result.pending!.details, [state])
  assert.equal(writes, 0)
  assert.equal((await restarted.decide(result.pending!.id, 'approved', actor.sessionId)).status, 'completed')
  state = 'offline'
  assert.equal((await restarted.resume(changed.traceId, task, actor)).code, 'VERIFY_FAILED')
  assert.equal(checks, 4)
  assert.equal(writes, 1)
})

test('默认关闭的工具和相关流程均不出现在模型目录和监控注册表，工具凭据名不对外公开', async (t) => {
  const tool = defineTool({
    ...writeBase,
    credentials: ['private_credential'],
    resources: ['private_resource'],
    confirm: () => ['确认'],
    handler: () => ''
  })
  const app = create(t, { tools: [tool], levels: ['read'] })
  assert.doesNotMatch(JSON.stringify([app.registry(), app.catalog()]), /assign|private_/)
  const allowed = create(t, { tools: [tool], levels: ['write'] })
  assert.match(JSON.stringify(allowed.catalog()), /assign/)
  assert.doesNotMatch(JSON.stringify([allowed.registry(), allowed.catalog()]), /private_/)
  const denied = await app.invoke(request)
  assert.equal(denied.code, 'NOT_ALLOWED')
  assert.equal(denied.text, (await app.invoke({ ...request, name: 'missing' })).text)
})

test('保留策略会清理结束轨迹的审计，不打断仍有宿主管理的审批', async (t) => {
  const database = fixture(t)
  const write = defineTool({ ...writeBase, confirm: () => ['确认'], handler: () => '' })
  const opts: ExecutorOptions = {
    database,
    tools: [read, write],
    levels: ['read', 'write'],
    retentionDays: 1
  }
  const first = create(t, opts)
  await first.invoke({ ...request, name: 'inspect' })
  const pending = await first.invoke(request)
  const db = new DatabaseSync(database)
  db.prepare('UPDATE executor_runs SET at=at-172800000').run()
  create(t, opts)
  const audit = db.prepare('SELECT DISTINCT trace_id FROM executor_audit').all()
  db.close()
  assert.deepEqual(
    audit.map((e) => e.trace_id),
    [pending.traceId]
  )
  assert.equal((await first.decide(pending.pending!.id, 'approved')).status, 'completed')
})

test('拒绝后续写步骤时提醒用户核对已完成的变更', async (t) => {
  let writes = 0
  const tool = defineTool({
    ...writeBase,
    confirm: ({ item }) => [item],
    handler: () => {
      writes++
      return 'ok'
    }
  })
  const flow = defineFlow({
    name: 'batch',
    input,
    title: '批量分派',
    description: '逐个确认',
    steps: [
      { id: 'first', tool: tool.name, args: () => ({ item: 'first' }) },
      { id: 'second', tool: tool.name, args: () => ({ item: 'second' }) }
    ]
  })
  const app = create(t, { tools: [tool], flows: [flow], levels: ['write'] })
  const one = await app.invoke({ type: 'flow', name: 'batch', args: { item: 'batch' } })
  const two = await app.decide(one.pending!.id, 'approved')
  const result = await app.decide(two.pending!.id, 'rejected')
  assert.equal(writes, 1)
  assert.match(result.text, /当前步骤未执行.*不会回滚/)
})
