import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { defineTool } from '../executor'
import type { Conversation } from '../workspace/contracts'
import { configuredModel, type Model } from '../workspace/planner'
import { checkWorkspace, startWorkspace, type WorkspaceOptions } from '../workspace/start'

async function fixture(
  t: TestContext,
  options: Pick<WorkspaceOptions, 'plugin' | 'model' | 'onApproval'> = {},
  preferences?: object
) {
  const home = mkdtempSync(join(tmpdir(), 'carton-assistant-'))
  const config = join(home, 'registry.json')
  writeFileSync(config, JSON.stringify({ v: 1, sources: [{ id: 'inbox', name: '本机收件箱' }], tools: [] }))
  if (preferences) writeFileSync(join(home, 'workspace.json'), JSON.stringify(preferences))
  const start = () => startWorkspace({ home, config, template: false, port: 0, model: null, ...options })
  let app = await start()
  t.after(async () => {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  })
  const headers = { 'x-carton-client': 'dashboard' }

  function accessToken() {
    const token = new URLSearchParams(new URL(app.launchUrl).hash.slice(1)).get('access')
    assert(token)
    return token
  }
  function client(language?: string) {
    const token = accessToken()
    const sessionId = randomUUID()
    async function post(path: string, body: object) {
      return fetch(app.url + '/api/assistant/' + path, {
        method: 'POST',
        headers: {
          ...headers,
          ...(language && { 'Accept-Language': language }),
          'content-type': 'application/json',
          Origin: app.url,
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({ sessionId, ...body }),
        signal: AbortSignal.timeout(5000)
      })
    }
    async function send(path: string, body: object = {}): Promise<Conversation> {
      const res = await post(path, body)
      assert.equal(res.status, 200)
      return res.json()
    }
    return {
      sessionId,
      state: () => send('state'),
      setApproval: (approvalRequired: boolean) => send('approval', { approvalRequired }),
      ask: (question: string) => send('ask', { question }),
      decide: (id: string, decision: 'approved' | 'rejected') => send('decide', { id, decision }),
      clear: () => send('clear'),
      async denied(path: string, body: object, code: string, status = 409) {
        const res = await post(path, body)
        assert.equal(res.status, status)
        assert.deepEqual(await res.json(), { code })
      }
    }
  }

  function trace(traceId: string, codes: string[]) {
    const task = app.monitor.tasks.get(traceId)
    assert(task)
    assert.deepEqual(
      task.events.map((event) => event.sequence),
      codes.map((_, i) => i + 1)
    )
    assert.deepEqual(
      task.steps.map((step) => step.summary),
      codes
    )
    assert(task.events.every((event) => event.taskId === task.id))
    return task
  }
  function audit() {
    const db = new DatabaseSync(join(home, 'executor.sqlite'), { readOnly: true })
    try {
      return db.prepare('SELECT * FROM executor_audit ORDER BY seq').all()
    } finally {
      db.close()
    }
  }
  async function checkPrivacy(...samples: string[]) {
    const state = await fetch(app.url + '/api/state', { headers })
    const diagnostics = await fetch(app.url + '/api/diagnostics', { headers })
    assert.equal(state.status, 200)
    assert.equal(diagnostics.status, 200)
    app.monitor.journal.flush()
    const logs = readFileSync(join(home, 'logs', 'events.0.jsonl'), 'utf8')
    const data = JSON.stringify([await state.json(), await diagnostics.json(), audit()]) + logs
    for (const sample of [...samples, accessToken()])
      assert(!data.includes(JSON.stringify(sample).slice(1, -1)))
  }
  async function restart() {
    await app.close()
    app = await start()
    return client()
  }
  return {
    get app() {
      return app
    },
    home,
    client,
    trace,
    audit,
    checkPrivacy,
    restart
  }
}

const plugin = {
  name: 'archive_item',
  title: '归档条目',
  description: '将一条测试记录移入归档区',
  input: z.strictObject({ item: z.string().min(1) }),
  carton: { tool: 'notes', label: '测试记录', role: 'library', action: 'archive', stage: 4 }
} as const

test('组合预检不启动服务或写文件，启动时展示定义不会给模型授予操作权限', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'carton-first-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const tool = defineTool({
    ...plugin,
    name: 'inspect',
    level: 'read',
    carton: { ...plugin.carton, action: 'inspect' },
    handler: () => 'empty'
  })
  const meta = { id: 'notes', name: '测试记录', role: 'library' }
  const options: WorkspaceOptions = {
    home,
    port: 0,
    template: false,
    model: null,
    plugin: {
      tools: [tool],
      registry: {
        v: 1,
        sources: [{ id: 'reader', name: 'Reader' }],
        tools: [{ ...meta, actions: [['observe', '观察', 1]] }]
      }
    }
  }
  const config = join(home, 'registry.json')
  assert.equal(checkWorkspace(options).registry.operations.has('notes.observe'), true)
  assert.deepEqual(readdirSync(home), [])
  const put = (action: string) =>
    writeFileSync(
      config,
      JSON.stringify({ v: 1, sources: [], tools: [{ ...meta, actions: [[action, '操作', 1]] }] })
    )
  put('inspect')
  assert.throws(() => checkWorkspace({ ...options, config }), /操作 ID 重复/)
  await assert.rejects(startWorkspace({ ...options, config }), /操作 ID 重复/)
  put('extra')
  const loaded = checkWorkspace({ ...options, config })
  const server = await startWorkspace({ ...options, config })
  try {
    assert.deepEqual(server.monitor.registry, loaded.registry)
    const nodes = loaded.registry.tools.filter((t) => t.id === 'notes')
    assert.equal(nodes.length, 1)
    assert.deepEqual(
      nodes[0].actions.map((a) => a[0]),
      ['observe', 'extra', 'inspect']
    )
    for (const op of ['notes.observe', 'notes.inspect'])
      server.monitor.accept({
        v: 1,
        kind: 'step',
        source: 'reader',
        op,
        seq: 1,
        status: 'completed',
        code: 'TEST',
        traceId: randomUUID(),
        eventId: randomUUID()
      })
    assert.equal(server.monitor.tasks.size, 2)
  } finally {
    await server.close()
  }
  const { client } = await fixture(t, { plugin: options.plugin })
  const state = await client().state()
  assert.deepEqual(
    state.capabilities.filter((c) => ['inspect', 'observe', 'extra'].includes(c.name)).map((c) => c.name),
    ['inspect']
  )
  const reserved = defineTool({ ...tool, carton: { ...tool.carton, tool: 'carton_chat' } })
  assert.throws(() => checkWorkspace({ ...options, plugin: { tools: [reserved] } }), /保留/)
})

test('插件模型可规划，直达不委托，显式停用时连插件模型也不初始化', async (t) => {
  let calls = 0
  const adapter: Model = async () => {
    calls++
    return { type: 'flow', name: 'workspace_check', args: {} }
  }
  const { client, audit } = await fixture(t, { plugin: { model: adapter }, model: undefined })
  const session = client()
  assert.equal((await session.state()).model, true)
  assert.equal((await session.ask('排查一下')).turns.at(-1)?.action, 'workspace_check')
  assert(audit().every((r) => r.actor === 'ai'))
  await session.ask('/source_status')
  await session.ask('检查接入状态')
  assert.equal(calls, 1)
  const disabled = await fixture(t, {
    plugin: {
      get model(): Model {
        throw Error('unexpected model initialization')
      }
    },
    model: null
  })
  assert.equal((await disabled.client().state()).model, false)
})

test('同一服务按客户端语言显示插件操作，中英文快捷项直接执行且保留原始内容', async (t) => {
  const model = t.mock.fn(async () => ({ type: 'answer', text: 'unexpected' }))
  const inspect = defineTool({
    name: 'inspect',
    title: 'Inspect',
    description: '读取测试记录',
    level: 'read',
    input: z.strictObject({}),
    carton: {
      ...plugin.carton,
      action: 'inspect',
      actionDisplay: { zh: '查看条目', en: 'View entry' }
    },
    handler: () => '插件原文'
  })
  const { client } = await fixture(t, { model, plugin: { tools: [inspect] } })
  const zh = client('zh-CN,zh;q=0.9')
  const en = client('en-US,en;q=0.9')
  const [chinese, english] = await Promise.all([zh.ask('检查接入状态'), en.ask('Check connections')])
  for (const [state, shortcut, title] of [
    [chinese, '检查接入状态', '查看条目'],
    [english, 'Check connections', 'View entry']
  ] as const) {
    assert.equal(state.capabilities.find((c) => c.name === 'source_status')?.title, shortcut)
    assert.equal(state.capabilities.find((c) => c.name === 'inspect')?.title, title)
    assert.equal(state.turns[0].action, 'source_status')
  }
  assert.match(chinese.turns[0].text, /本机收件箱 · 待接入/)
  assert.match(english.turns[0].text, /本机收件箱 · Not connected/)
  assert.equal((await en.ask('/inspect')).turns.at(-1)?.text, '插件原文')
  assert.equal(model.mock.callCount(), 0)
})

test('个人设置可禁用模型、缩小授权及启用演练，不能提权或从 JSON 加载代码', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'carton-settings-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const settings = join(home, 'workspace.json')
  const put = (prefs: object) => writeFileSync(settings, '\uFEFF' + JSON.stringify({ v: 1, ...prefs }))
  const writer = defineTool({ ...plugin, level: 'write', confirm: () => ['确认'], handler: () => 'done' })
  const options: WorkspaceOptions = {
    home,
    port: 0,
    template: false,
    config: join(home, 'registry.json'),
    plugin: { tools: [writer], model: async () => ({ type: 'answer', text: 'ok' }) }
  }
  writeFileSync(options.config!, JSON.stringify({ v: 1, tools: [], sources: [] }))
  put({ levels: ['read', 'write'] })
  assert(!checkWorkspace(options).registry.operations.has('notes.archive'))
  const restricted = { plugin: { ...options.plugin, levels: ['read', 'write'] as const }, model: undefined }
  const { app, client } = await fixture(t, restricted, { v: 1, model: 'off', levels: ['read'] })
  assert(!app.monitor.registry.operations.has('notes.archive'))
  const state = await client().state()
  assert.equal(state.model, false)
  assert(!state.capabilities.some((c) => c.name === writer.name))
  const rehearsal = await fixture(t, restricted, { v: 1, dryRun: true })
  assert.equal((await rehearsal.client().state()).dryRun, true)
  assert.equal(
    (await rehearsal.client().ask('/archive_item {"item":"demo"}')).turns.at(-1)?.code,
    'SHADOW_ONLY'
  )
  const enforced = await fixture(
    t,
    { plugin: { ...restricted.plugin, dryRun: true } },
    { v: 1, dryRun: false }
  )
  assert.equal((await enforced.client().state()).dryRun, true)
  assert.equal((await enforced.client().ask('/source_status')).turns.at(-1)?.code, 'SHADOW_ONLY')
  const noTools = await fixture(t, {}, { v: 1, levels: [] })
  const offline = (await noTools.client().ask('检查最近失败情况')).turns.at(-1)
  assert.equal(offline?.code, 'AI_CLARIFY')
  assert.deepEqual(offline?.options, [])
  put({ command: 'not-allowed' })
  assert.throws(() => checkWorkspace(options), /workspace\.json/)
  put({ approvalRequired: 'false' })
  assert.throws(() => checkWorkspace(options), /workspace\.json/)
  put({ levels: ['admin'] })
  await assert.rejects(startWorkspace(options), /workspace\.json/)
})

test('离线巡检将对话与两个只读步骤串到同一轨迹，监控和审计不保存对话正文', async (t) => {
  const { app, client, trace, audit, checkPrivacy } = await fixture(t)
  app.monitor.accept({
    v: 1,
    kind: 'log',
    eventId: 'example',
    source: 'inbox',
    level: 'warn',
    code: 'SOURCE_WARN'
  })
  const session = client()
  const question = '请做一次巡检，备注 PRIVATE_OFFLINE_123'
  const state = await session.ask(question)
  assert.equal(state.model, false)
  assert.equal(state.busy, false)
  assert.equal(state.turns.length, 1)
  const [turn] = state.turns
  assert.equal(turn.action, 'workspace_check')
  assert.equal(turn.status, 'completed')
  assert.match(turn.text, /本机收件箱/)
  assert.match(turn.text, /SOURCE_WARN/)
  assert.equal(app.monitor.tasks.size, 1)
  const task = trace(turn.traceId, [
    'CHAT_ASK',
    'CHAT_PLAN',
    'TOOL_STARTED',
    'STEP_COMPLETED',
    'TOOL_STARTED',
    'TOOL_COMPLETED'
  ])
  assert.deepEqual(
    task.steps.map((step) => step.op),
    [
      'carton_chat.ask',
      'carton_chat.plan',
      'carton_health.sources',
      'carton_health.sources',
      'carton_logs.recent',
      'carton_logs.recent'
    ]
  )
  assert.equal(task.events.at(-1)?.status, 'completed')
  const rows = audit()
  assert.deepEqual(
    rows.map((row) => row.seq),
    [3, 4, 5, 6]
  )
  assert(rows.every((row) => row.trace_id === turn.traceId && row.actor === 'human' && row.entry === 'chat'))
  await checkPrivacy('PRIVATE_OFFLINE_123', turn.text, session.sessionId)
  assert.deepEqual((await session.clear()).turns, [])
  assert.equal(app.monitor.tasks.size, 1)
})

test('模型输出格式错误或要求未授权能力时只允许修正一次，直达命令不会委托模型', async (t) => {
  const requests: Parameters<Model>[0][] = []
  let invoked = 0
  const hidden = defineTool({
    ...plugin,
    level: 'write',
    confirm: () => ['归档'],
    handler: () => {
      invoked++
      return '已归档'
    }
  })
  const { client, audit, trace } = await fixture(t, {
    plugin: { tools: [hidden] },
    model: async (input) => {
      requests.push(input)
      if (input.question === '修正格式')
        return input.retry
          ? { type: 'answer', text: '有效答复' }
          : { type: 'answer', text: '格式错误', extra: 1 }
      if (input.question === '越权调用') return { type: 'tool', name: hidden.name, args: { item: 'x' } }
      return { type: 'tool', name: 'source_status', args: input.retry ? {} : { extra: 1 } }
    }
  })
  const session = client()
  const first = await session.ask('修正格式')
  assert.equal(first.turns[0].text, '有效答复')
  trace(first.turns[0].traceId, ['CHAT_ASK', 'CHAT_PLAN', 'AI_ANSWER'])
  assert(!first.capabilities.some((cap) => cap.name === hidden.name))
  const denied = (await session.ask('越权调用')).turns[1]
  assert.equal(denied.code, 'AI_INVALID_OUTPUT')
  assert.equal(denied.status, 'failed')
  trace(denied.traceId, ['CHAT_ASK', 'CHAT_PLAN', 'AI_INVALID_OUTPUT'])
  assert.equal((await session.ask('/archive_item {"item":"x"}')).turns[2].code, 'CAPABILITY_NOT_FOUND')
  assert.equal((await session.ask('/source_status {"extra":1}')).turns[3].code, 'INVALID_ARGUMENTS')
  assert.equal(invoked, 0)
  assert.deepEqual(audit(), [])
  const allowed = (await session.ask('修正参数')).turns[4]
  assert.equal(allowed.action, 'source_status')
  assert.equal(allowed.status, 'completed')
  assert.deepEqual(
    requests.map((input) => input.retry),
    [false, true, false, true, false, true]
  )
  assert(requests.every((input) => input.catalog.every((cap) => cap.name !== hidden.name)))
  assert.deepEqual(requests.at(-1)?.history, [{ question: '修正格式', reply: '有效答复' }])
  assert.deepEqual(
    audit().map((row) => row.actor),
    ['ai', 'ai']
  )
})

test('同一轮修正计入已上报的两次模型用量，执行器沿用原始轨迹，直达指令不带用量', async (t) => {
  let calls = 0
  const model = configuredModel(
    { CARTON_AI_URL: 'https://model.invalid/', CARTON_AI_MODEL: 'sample' },
    async () => {
      const content = ++calls === 1 ? 'invalid' : '{"type":"tool","name":"source_status","args":{}}'
      return Response.json({
        choices: [{ message: { content } }],
        usage: {
          prompt_tokens: 10,
          completion_tokens: calls,
          total_tokens: 10 + calls,
          prompt_tokens_details: { cached_tokens: 4 },
          extra: 'PRIVATE_BILLING_METADATA'
        }
      })
    }
  )
  const { app, client, checkPrivacy } = await fixture(t, { model })
  const session = client()
  const [turn] = (await session.ask('请检查来源')).turns
  assert.equal(turn.action, 'source_status')
  assert.equal(turn.status, 'completed')
  const task = app.monitor.tasks.get(turn.traceId)!
  assert.deepEqual(task.usage, { inputTokens: 20, outputTokens: 3, totalTokens: 23 })
  assert.equal(task.events.at(-1)?.op, 'carton_health.sources')
  const direct = (await session.ask('/source_status')).turns[1]
  assert.equal(app.monitor.tasks.get(direct.traceId)!.usage, undefined)
  assert.equal(calls, 2)
  await checkPrivacy('PRIVATE_BILLING_METADATA')
})

test('失败的规划保留已测 ACU，重复和迟到的用量回调不增加统计', async (t) => {
  let late: (() => void) | undefined
  const { client, trace } = await fixture(t, {
    model: async ({ retry }, _signal, reportUsage) => {
      reportUsage?.({ acu: retry ? 0.2 : 0.1 })
      reportUsage?.({ acu: 7 })
      late = () => reportUsage?.({ acu: 99 })
      return { type: 'answer', text: 'invalid', usage: { acu: 900 } }
    }
  })
  const [turn] = (await client().ask('试运行')).turns
  late?.()
  const task = trace(turn.traceId, ['CHAT_ASK', 'CHAT_PLAN', 'AI_INVALID_OUTPUT'])
  assert.deepEqual(task.usage, { acu: 0.3 })
})

test('模型服务异常不传递原始错误，不重试网络错误，之后可继续使用本机指令', async (t) => {
  let calls = 0
  const { client, trace, checkPrivacy } = await fixture(t, {
    model: async () => {
      calls++
      throw Error('PRIVATE_PROVIDER_MESSAGE')
    }
  })
  const session = client()
  const answer = await session.ask('PRIVATE_QUESTION')
  assert.equal(answer.busy, false)
  assert.equal(answer.turns[0].code, 'AI_UNAVAILABLE')
  assert(!JSON.stringify(answer).includes('PRIVATE_PROVIDER_MESSAGE'))
  trace(answer.turns[0].traceId, ['CHAT_ASK', 'CHAT_PLAN', 'AI_UNAVAILABLE'])
  assert.equal((await session.ask('检查接入状态')).turns[1].status, 'completed')
  assert.equal(calls, 1)
  await checkPrivacy('PRIVATE_PROVIDER_MESSAGE', 'PRIVATE_QUESTION')
})

test('工作台默认关闭审批，模型和指令仅直达已授权操作，切换不放行已有确认卡', async (t) => {
  const notices: import('../workspace/assistant').ApprovalNotice[] = []
  const writes: string[] = []
  let previews = 0
  const archive = defineTool({
    ...plugin,
    level: 'write',
    confirm: () => {
      previews++
      return ['归档']
    },
    handler: ({ item }) => {
      writes.push(item)
      return 'done'
    }
  })
  const { app, home, client, trace, audit } = await fixture(t, {
    onApproval: (message) => notices.push(message),
    plugin: { levels: ['read', 'write'], tools: [archive] },
    model: async () => ({ type: 'tool', name: 'archive_item', args: { item: 'first' } })
  })
  const owner = client(),
    other = client()
  assert.equal((await owner.state()).approvalRequired, false)
  assert.equal((await owner.state()).dryRun, false)
  const [automatic] = (await owner.ask('归档一下')).turns
  assert.equal(automatic.status, 'completed')
  assert.equal(automatic.pending, undefined)
  trace(automatic.traceId, ['CHAT_ASK', 'CHAT_PLAN', 'CONFIRM_SKIPPED', 'TOOL_STARTED', 'TOOL_COMPLETED'])
  assert(audit().every((row) => row.actor === 'ai' && row.confirm_id === null))
  assert.equal(previews, 0)
  assert.equal((await other.setApproval(true)).approvalRequired, true)
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'workspace.json'), 'utf8')), {
    v: 1,
    approvalRequired: true
  })
  assert.equal((await owner.state()).approvalRequired, true)
  const pending = (await owner.ask('/archive_item {"item":"second"}')).turns[1].pending
  assert(pending)
  const taskId = app.monitor.tasks.get((await owner.state()).turns[1].traceId)!.id
  assert.deepEqual(notices, [{ sessionId: owner.sessionId, taskId, expiresAt: pending.expiresAt }])
  assert.equal((await owner.setApproval(false)).turns[1].pending?.id, pending.id)
  assert.equal((await other.state()).approvalRequired, false)
  await other.denied('ask', { question: '归档一下', expectedApprovalRequired: true }, 'APPROVAL_CHANGED')
  assert.deepEqual((await other.state()).turns, [])
  await owner.denied('clear', {}, 'CONFIRM_REQUIRED')
  assert.deepEqual(writes, ['first'])
  await owner.decide(pending.id, 'rejected')
  assert.deepEqual(notices[1], { sessionId: owner.sessionId, taskId, expiresAt: 0 })
  const direct = (await owner.ask('/archive_item {"item":"third"}')).turns[2]
  assert.equal(direct.status, 'completed')
  assert.equal(previews, 1)
  assert.deepEqual(writes, ['first', 'third'])
  assert.equal(audit().at(-1)?.actor, 'human')
  assert.deepEqual(
    app.monitor.journal.recent.map((row) => row.code).filter((code) => code.startsWith('APPROVAL_')),
    ['APPROVAL_CHANGED', 'APPROVAL_DISABLED', 'APPROVAL_ENABLED']
  )
})

test('审批设置要求本机对话授权，重启保留偏好，保存失败不改动原配置或运行状态', async (t) => {
  const prefs = { v: 1, levels: ['read'], dryRun: true, model: 'off' }
  const { app, home, client, restart } = await fixture(t, {}, prefs)
  const session = client()
  const path = join(home, 'workspace.json')
  for (const [origin, status] of [
    [app.url, 401],
    ['https://example.invalid', 403]
  ] as const) {
    const result = await fetch(app.url + '/api/assistant/approval', {
      method: 'POST',
      headers: { 'x-carton-client': 'dashboard', Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: session.sessionId, approvalRequired: true })
    })
    assert.equal(result.status, status)
  }
  await session.denied('approval', { approvalRequired: 'false' }, 'INVALID_REQUEST', 400)
  await session.denied('approval', { approvalRequired: false, levels: ['write'] }, 'INVALID_REQUEST', 400)
  await session.denied('ask', { question: 'test', approvalRequired: false }, 'INVALID_REQUEST', 400)
  assert.equal((await session.state()).approvalRequired, false)
  await session.setApproval(true)
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { ...prefs, approvalRequired: true })
  const next = await restart()
  assert.equal((await next.state()).approvalRequired, true)
  const separate = await fixture(t)
  assert.equal((await separate.client().state()).approvalRequired, false)
  writeFileSync(path, '{')
  await next.denied('approval', { approvalRequired: false }, 'APPROVAL_SAVE_FAILED', 500)
  assert.equal((await next.state()).approvalRequired, true)
  assert.equal(readFileSync(path, 'utf8'), '{')
})

test('模型规划期间切换审批，不改变提交请求时的策略', async (t) => {
  const gate = Promise.withResolvers<void>()
  let writes = 0
  const archive = defineTool({
    ...plugin,
    level: 'write',
    confirm: () => ['归档'],
    handler: () => String(++writes)
  })
  const { client } = await fixture(
    t,
    {
      plugin: { levels: ['read', 'write'], tools: [archive] },
      model: async () => {
        await gate.promise
        return { type: 'tool', name: 'archive_item', args: { item: 'queued' } }
      }
    },
    { v: 1, approvalRequired: true }
  )
  const owner = client()
  try {
    assert((await owner.ask('归档记录')).busy)
    await client().setApproval(false)
  } finally {
    gate.resolve()
  }
  let result = await owner.state()
  for (let i = 0; result.busy && i < 100; i++) {
    await sleep(10)
    result = await owner.state()
  }
  assert.equal(result.approvalRequired, false)
  assert(result.turns[0]?.pending)
  assert.equal(writes, 0)
  await owner.decide(result.turns[0].pending.id, 'approved')
  assert.equal(writes, 1)
})

test('审批绑定发起会话和原始目标，拒绝替换参数、重复确认和文字批准', async (t) => {
  const writes: string[] = []
  const archive = defineTool({
    ...plugin,
    level: 'write',
    confirm: ({ item }) => ['归档 ' + item],
    handler: ({ item }) => {
      writes.push(item)
      return 'PRIVATE_RECEIPT'
    }
  })
  const requests: Parameters<Model>[0][] = []
  const { client, trace, audit, checkPrivacy } = await fixture(
    t,
    {
      plugin: { levels: ['read', 'write'], tools: [archive] },
      model: async (input) => {
        requests.push(input)
        return { type: 'tool', name: 'archive_item', args: { item: 'PRIVATE_ITEM' } }
      }
    },
    { v: 1, approvalRequired: true }
  )
  const owner = client(),
    other = client()
  await owner.denied('ask', { question: '请求', traceId: 'forged', actor: 'human' }, 'INVALID_REQUEST', 400)
  await owner.denied('state', { sessionId: 'forged' }, 'INVALID_REQUEST', 400)
  const [waiting] = (await owner.ask('PRIVATE_PROMPT')).turns
  assert.equal(waiting.status, 'waiting')
  const pending = waiting.pending
  assert(pending)
  assert.deepEqual(pending.details, ['归档 PRIVATE_ITEM'])
  const decision = { id: pending.id, decision: 'approved' }
  assert.deepEqual((await other.state()).turns, [])
  await other.denied('decide', decision, 'INVALID_CONFIRMATION')
  await owner.denied('decide', { ...decision, args: { item: 'different' } }, 'INVALID_CONFIRMATION')
  await owner.denied('ask', { question: '批准' }, 'CONFIRM_REQUIRED')
  await owner.denied('clear', {}, 'CONFIRM_REQUIRED')
  assert.deepEqual(writes, [])
  const approved = (await owner.decide(pending.id, 'approved')).turns[0]
  assert.equal(approved.traceId, waiting.traceId)
  assert.equal(approved.pending, undefined)
  assert.equal(approved.status, 'completed')
  assert.equal(approved.text, 'PRIVATE_RECEIPT')
  await owner.denied('decide', decision, 'INVALID_CONFIRMATION')
  trace(approved.traceId, [
    'CHAT_ASK',
    'CHAT_PLAN',
    'CONFIRM_REQUIRED',
    'CONFIRMED',
    'TOOL_STARTED',
    'TOOL_COMPLETED'
  ])
  assert.deepEqual(
    audit().map((row) => row.actor),
    ['ai', 'human', 'ai', 'ai']
  )
  const retry = (await owner.ask('再归档')).turns[1]
  assert(retry.pending)
  assert.notEqual(retry.pending.id, pending.id)
  const rejected = (await owner.decide(retry.pending.id, 'rejected')).turns[1]
  assert.equal(rejected.status, 'rejected')
  trace(rejected.traceId, ['CHAT_ASK', 'CHAT_PLAN', 'CONFIRM_REQUIRED', 'CONFIRM_REJECTED'])
  assert.deepEqual(writes, ['PRIVATE_ITEM'])
  assert.deepEqual(
    requests.map((input) => input.history),
    [[], []]
  )
  await checkPrivacy('PRIVATE_ITEM', 'PRIVATE_PROMPT', 'PRIVATE_RECEIPT', owner.sessionId)
})

test('长任务约 250 毫秒后返回忙状态，可查询进度且不会因轮询重复执行', async (t) => {
  let resume!: () => void
  const ready = new Promise<void>((resolve) => {
    resume = resolve
  })
  let calls = 0
  const slow = defineTool({
    ...plugin,
    name: 'slow_read',
    level: 'read',
    async handler() {
      calls++
      await ready
      return 'PRIVATE_RESULT'
    }
  })
  const { client, trace, checkPrivacy } = await fixture(t, { plugin: { tools: [slow] } })
  const session = client()
  const question = '/slow_read {"item":"PRIVATE_TARGET"}'
  const start = performance.now()
  const pending = await session.ask(question)
  try {
    assert(performance.now() - start >= 220)
    assert.equal(pending.busy, true)
    assert(pending.running)
    assert.equal(pending.running.question, question)
    assert.deepEqual(pending.turns, [])
    assert.deepEqual(await session.state(), pending)
    trace(pending.running.traceId, ['CHAT_ASK', 'CHAT_PLAN', 'TOOL_STARTED'])
    await session.denied('ask', { question }, 'SESSION_BUSY')
    await session.denied('clear', {}, 'SESSION_BUSY')
    assert.equal((await client().ask('运行工作台巡检')).turns[0].status, 'completed')
  } finally {
    resume()
  }
  let done = await session.state()
  for (let attempt = 0; done.busy && attempt < 20; attempt++) {
    await sleep(10)
    done = await session.state()
  }
  assert.equal(done.busy, false)
  assert.equal(done.running, undefined)
  assert.equal(done.turns.length, 1)
  assert.equal(done.turns[0].traceId, pending.running.traceId)
  assert.equal(done.turns[0].text, 'PRIVATE_RESULT')
  assert.equal(calls, 1)
  trace(done.turns[0].traceId, ['CHAT_ASK', 'CHAT_PLAN', 'TOOL_STARTED', 'TOOL_COMPLETED'])
  await checkPrivacy('PRIVATE_TARGET', 'PRIVATE_RESULT')
})

test('关闭工作台会中断延迟返回的模型请求和工具调用', async (t) => {
  const interrupted: string[] = []
  function wait(name: string, signal: AbortSignal): Promise<string> {
    return new Promise((_, reject) => {
      signal.addEventListener(
        'abort',
        () => {
          interrupted.push(name)
          reject(signal.reason)
        },
        { once: true }
      )
    })
  }
  const tool = defineTool({
    ...plugin,
    name: 'slow_read',
    level: 'read',
    handler: (_, ctx) => wait('tool', ctx.signal)
  })
  const { app, client } = await fixture(t, {
    model: undefined,
    plugin: {
      tools: [tool],
      model: Object.assign((_: unknown, signal: AbortSignal) => wait('model', signal), {
        async drain() {
          assert(interrupted.includes('model'))
          await sleep(10)
          interrupted.push('drained')
        }
      })
    }
  })
  const replies = await Promise.all([client().ask('等待模型'), client().ask('/slow_read {"item":"sample"}')])
  assert(replies.every((reply) => reply.busy))
  assert.deepEqual(interrupted, [])
  await Promise.all([app.close(), app.close()])
  assert.deepEqual(interrupted.sort(), ['drained', 'model', 'tool'])
})

test('自动化解读仅接收已知状态，不接收对话历史、事件参数或可执行目录', async (t) => {
  const requests: import('../workspace/planner').ModelInput[] = []
  let malicious = false
  const { app, client } = await fixture(t, {
    model: async (input, _signal, report) => {
      requests.push(input)
      report?.({ inputTokens: 10, outputTokens: 2 })
      return malicious
        ? { type: 'tool', name: 'source_status', args: {} }
        : { type: 'answer', text: '检查采集器' }
    }
  })
  const owner = client()
  const token = new URLSearchParams(new URL(app.launchUrl).hash.slice(1)).get('access')
  const result = await fetch(app.url + '/api/assistant/automation', {
    method: 'POST',
    headers: {
      Origin: app.url,
      'x-carton-client': 'dashboard',
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token
    },
    body: JSON.stringify({ type: 'run', id: 'workspace_check' })
  })
  assert.equal(result.status, 200)
  const {
    receipt: { traceId }
  } = await result.json()
  await owner.denied('explain', { traceId: randomUUID() }, 'RUN_EXPIRED')
  await owner.denied('explain', { traceId, code: 'FAKE_CODE' }, 'INVALID_REQUEST', 400)
  assert.equal(requests.length, 0)
  async function explain() {
    const response = await fetch(app.url + '/api/assistant/explain', {
      method: 'POST',
      headers: {
        Origin: app.url,
        'x-carton-client': 'dashboard',
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
      },
      body: JSON.stringify({ sessionId: owner.sessionId, traceId })
    })
    assert.equal(response.status, 200)
    return ((await response.json()) as Conversation).turns.at(-1)!
  }
  assert.equal((await explain()).text, '检查采集器')
  malicious = true
  const denied = await explain()
  assert.equal(denied.code, 'AI_INVALID_OUTPUT')
  assert.equal(requests.length, 3)
  for (const { question, catalog, history } of requests) {
    assert.deepEqual(catalog, [])
    assert.deepEqual(history, [])
    assert(!question.includes(traceId))
    assert.match(question, /"status":/)
    assert(!question.includes('检查采集器'))
  }
  assert(!app.monitor.tasks.get(denied.traceId)!.steps.some((row) => row.summary === 'TOOL_STARTED'))
})
