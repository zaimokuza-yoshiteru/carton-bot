import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start, root } from '../local/server'
import { Journal } from '../local/journal'
import { InputError, parseRegistry, Monitor } from '../local/monitor'
import { loadRegistry, templateEnabled } from '../local/registry'
import { createReporter } from '../integrations/client'

const inheritedRegistry = process.env.CARTON_REGISTRY
delete process.env.CARTON_REGISTRY
after(() => {
  if (inheritedRegistry !== undefined) process.env.CARTON_REGISTRY = inheritedRegistry
})

const registry = JSON.parse(readFileSync(join(root, 'integrations/registry.json'), 'utf8'))
const dir = () => mkdtempSync(join(tmpdir(), 'carton-test-'))
const row = (eventId: string, traceId = 'a', seq = 1, status = 'running') => ({
  v: 1,
  kind: 'step',
  source: 'teams_feed',
  op: 'teams.teams_get_activity',
  eventId,
  traceId,
  seq,
  status,
  code: 'READ_ACTIVITY'
})
const instance = () => new Monitor(parseRegistry(registry), new Journal(dir()))

test('示例消息接收和反馈共用同一工具，操作岗位与阶段独立，展示信息不能通过事件覆盖', () => {
  const monitor = instance()
  const teams = monitor.registry.tools.filter((tool) => tool.id === 'teams')
  assert.equal(teams.length, 1)
  const [tool] = teams
  assert.equal(tool.role, 'inbox')
  assert.equal(tool.actions.length, 19)
  for (const locale of ['zh', 'en'] as const) {
    const text = tool.display?.[locale]
    assert(text?.name && text.group && text.description)
    for (const [id, name, stage, options] of tool.actions) {
      assert(options?.display?.[locale])
      const operation = monitor.registry.operations.get('teams.' + id)!
      assert.equal(operation.name, name)
      assert.equal(operation.stage, stage)
      assert.equal(operation.role, stage === 6 ? 'feedback' : 'inbox')
    }
  }
  monitor.accept(row('read'))
  monitor.accept({ ...row('reply', 'a', 2, 'completed'), op: 'teams.teams_send_message' })
  assert.deepEqual(
    monitor.tasks.get('a')!.events.map((e) => e.nodeId),
    ['teams', 'teams']
  )
  assert.throws(() => monitor.accept({ ...row('extra'), role: 'feedback' }), /UNSUPPORTED_FIELD/)
  for (const item of monitor.registry.tools) {
    assert(item.display?.en?.name && item.display.en.description)
    if (item.group) assert(item.display.en.group)
    for (const [, , stage, options] of item.actions) {
      assert(options?.display?.en)
      if (stage === 6) assert.equal(options.role, 'feedback')
    }
  }
})

test('展示元数据校验语言、字段、长度和岗位，拒绝越界声明', () => {
  const check = (fields: object, ...extra: unknown[]) =>
    parseRegistry({
      v: 1,
      sources: [],
      tools: [
        { id: 'sample', name: 'Sample', role: 'inbox', actions: [['read', 'Read', 1, ...extra]], ...fields }
      ]
    })
  for (const display of [
    null,
    {},
    { fr: { name: 'Exemple' } },
    { en: {} },
    { en: 'Sample' },
    { zh: { name: '  ' } },
    { en: { group: 'one//two' } },
    { zh: { description: 'a'.repeat(257) } },
    { en: { name: 'Name', role: 'data' } }
  ])
    assert.throws(() => check({ display }), /展示信息/)
  for (const options of [
    null,
    {},
    { role: 'other' },
    { display: { zh: { name: '错误' } } },
    { display: { en: 'a'.repeat(65) } },
    { display: { de: 'Lesen' } },
    { role: 'feedback', stage: 6 }
  ])
    assert.throws(() => check({}, options), /展示信息/)
  assert.throws(() => check({ actionRole: 'feedback' }), /工具声明/)
  assert.throws(() => check({}, { role: 'feedback' }, {}), /操作必须/)
  assert.equal(check({}, { role: 'feedback' }).operations.get('sample.read')?.stage, 1)
  assert.equal(check({ actions: [['reply', 'Reply', 6]] }).operations.get('sample.reply')?.role, 'inbox')
})

test('示例注册表可追加工具，拒绝重复操作和无效阶段', () => {
  const tool = JSON.parse(readFileSync(join(root, 'integrations/tool.example.json'), 'utf8'))
  const combined = parseRegistry({ ...registry, tools: [...registry.tools, tool] })
  assert.equal(combined.operations.get('ci_build.start')?.stage, 4)
  assert.deepEqual(combined.tools.at(-1), tool)
  assert(tool.actions.every((action: unknown[]) => action.length === 3))
  assert.throws(() => parseRegistry({ ...registry, tools: [tool, tool] }))
  assert.throws(() => parseRegistry({ ...registry, tools: [{ ...tool, actions: [['check', '检查', 7]] }] }))
})

test('轮询不创建任务或按次数落盘，告警可检索，拒绝额外字段', () => {
  const app = instance()
  const now = Date.now()
  for (let index = 0; index < 3000; index++)
    app.accept(
      { v: 1, eventId: 'p' + index, source: 'teams_feed', kind: 'poll', count: 1, code: 'OK', level: 'info' },
      now + 30000
    )
  assert.equal(app.journal.pending.length, 0)
  assert.equal(app.snapshot(app.session, 0), null)
  app.maintain(now + 61000)
  assert.equal(app.journal.recent[0].polls, 3000)
  app.accept({ v: 1, eventId: 'alert', source: 'teams_feed', kind: 'log', code: 'SLOW_FEED', level: 'warn' })
  assert.equal(app.journal.recent[0].code, 'SLOW_FEED')
  assert.throws(() => app.accept({ ...row('bad'), body: 'private' }), /UNSUPPORTED_FIELD/)
  assert.throws(() => app.accept({ ...row('bad'), op: 'teams.missing' }), /UNKNOWN_OPERATION/)
  assert.throws(() => app.accept({ ...row('bad'), source: 'unknown' }), /UNKNOWN_SOURCE/)
})

test('高频上报的去重窗口保持 2 万条，业务步骤不掩盖轮询失败', () => {
  const app = instance()
  const poll = (eventId: string) => ({
    v: 1,
    eventId,
    kind: 'poll',
    level: 'info',
    code: 'OK',
    count: 0,
    source: 'teams_feed'
  })
  for (let i = 0; i < 40001; i++) app.accept(poll('k' + i))
  assert.equal(app.seen.size, 20000)
  assert.equal(app.keyWindow.length, 20000)
  assert(app.accept(poll('k20001')).duplicate)
  assert(!app.accept(poll('k20000')).duplicate)
  assert(!app.seen.has('teams_feed:k20001'))
  app.accept({ ...poll('failed'), code: 'TIMEOUT', level: 'error' })
  app.accept(row('step'))
  assert.equal(app.health.get('teams_feed')?.pollLevel, 'error')
  app.accept(poll('recovered'))
  assert.equal(app.health.get('teams_feed')?.pollLevel, 'info')
})

test('事件幂等，增量只含变化的任务，过期序号和关闭后的追加被拒绝', () => {
  const app = instance()
  app.accept(row('one'))
  assert(app.accept(row('one')).duplicate)
  assert.throws(() => app.accept(row('two')), /STALE_SEQUENCE/)
  app.accept(row('three', 'b'))
  const delta = app.snapshot(app.session, 1)
  assert(delta)
  assert.equal(delta.tasks.length, 1)
  assert.equal(delta.order.length, 2)
  assert.equal(app.snapshot('old', 2)?.tasks.length, 2)
  app.accept(row('end', 'b', 2, 'completed'))
  assert.throws(() => app.accept(row('resurrect', 'b', 3)), /TRACE_CLOSED/)
  assert.equal(app.duplicates, 1)
})

test('活动任务限流，旧轨迹超时，历史和单条轨迹均有界', () => {
  const app = instance()
  for (let index = 0; index < 40; index++) app.accept(row('a' + index, 'open' + index))
  assert.throws(() => app.accept(row('overflow')), /ACTIVE_LIMIT/)
  app.maintain(Date.now() + 31 * 60000)
  for (let index = 0; index < 500; index++) app.accept(row('z' + index, 't' + index, 1, 'completed'))
  assert.equal(app.tasks.size, 40)
  for (let index = 1; index <= 80; index++) app.accept(row('x' + index, 'latest', index))
  const task = app.tasks.get('latest')
  assert(task)
  assert.equal(task.events.length, 24)
  assert.equal(task.steps.length, 24)
  assert(task.truncated)
  assert(task.events.every((event, index) => event.index === index))
  assert.equal(app.journal.recent.length, 250)
})

test('日志轮转、重启回读与清理仅影响本程序的五个文件', () => {
  const home = dir()
  const journal = new Journal(home)
  const other = join(journal.directory, 'other.jsonl')
  writeFileSync(other, 'keep')
  for (let index = 0; index < 15; index++) {
    for (let i = 0; i < 4096; i++)
      journal.add({
        v: 1,
        kind: 'log',
        level: 'info',
        source: 'system',
        time: index,
        code: 'OK',
        traceId: 't'.repeat(64),
        eventId: `event_${index}_${i}`
      })
    journal.flush()
  }
  assert.equal(readdirSync(journal.directory).length, 6)
  assert(journal.info().bytes <= journal.info().limit)
  const restored = new Journal(home)
  assert.equal(restored.recent[0].time, 14)
  restored.add({ v: 1, kind: 'log', level: 'info', source: 'system', time: 15, code: 'PENDING' })
  restored.clear()
  restored.flush()
  assert.deepEqual(readdirSync(journal.directory), ['other.jsonl'])
  assert.equal(readFileSync(other, 'utf8'), 'keep')
})

test('旧日志保留合法步骤、轮询和无事件 ID 的系统摘要，损坏行不会进入诊断', () => {
  const home = dir()
  const journal = new Journal(home)
  const base = { v: 1, level: 'info', source: 'retired', time: 100 }
  const summary = { ...base, kind: 'log', code: 'POLL_SUMMARY', polls: 3, items: 2147483648, errors: 1 }
  const poll = { ...base, kind: 'poll', level: 'warn', code: 'DELAYED', eventId: 'poll', count: 0 }
  const step = { ...row('step'), ...base, op: 'retired.lookup', taskId: 'CB-1', durationMs: 7 }
  const invalid = [
    { body: 'private text' },
    { op: 'private text' },
    { source: 'private text' },
    { taskId: 'private text' },
    { level: 'private text' },
    { status: 'private text' },
    { code: 'private text' },
    { traceId: 'private text' },
    { eventId: 'a'.repeat(65) },
    { seq: 0 },
    { durationMs: -1 },
    { kind: 'log' },
    { time: 1.5 }
  ].map((override) => ({ ...step, ...override }))
  const lines = [summary, ...invalid, { ...poll, count: -1 }, poll, step]
  writeFileSync(journal.paths[0], lines.map((item) => JSON.stringify(item)).join('\n'))
  const restored = new Journal(home)
  assert.match(restored.error, /损坏/)
  assert.deepEqual(restored.info().rows, [step, poll, summary])
})

test('末行被截断后自动写入下一批，重启保留截断前后所有合法行', () => {
  const home = dir()
  const old = { v: 1, kind: 'log', level: 'info', source: 'system', time: 0, code: 'OK' } as const
  writeFileSync(new Journal(home).paths[0], JSON.stringify(old) + '\n{"v":1')
  const restored = new Journal(home)
  assert.match(restored.error, /损坏/)
  assert.deepEqual(restored.recent, [old])
  for (let time = 1; time <= 128; time++) restored.add({ ...old, time, eventId: 'e' + time })
  assert.equal(restored.pending.length, 0)
  assert.deepEqual(new Journal(home).recent, restored.recent)
})

test('本机 HTTP 接口、接入 SDK、跨站拒绝和清理确认', async () => {
  const home = dir()
  const service = await start({ home, port: 0, template: true })
  const { url } = service
  const headers = { 'x-carton-client': 'dashboard' }
  try {
    const reporter = createReporter('teams_feed', { port: new URL(url).port, home })
    assert.equal((await fetch(url + '/v1/events', { method: 'POST' })).status, 401)
    assert.equal(
      (await fetch(url + '/api/state', { headers: { ...headers, Origin: 'https://example.com' } })).status,
      403
    )
    await reporter.poll(1, 92)
    const result = await reporter.step('trace_1', 1, 'teams.teams_get_activity', 'running', 'MENTION')
    assert.equal(result.taskId, 'CB-1')
    await reporter.log('error', 'TEST_ERROR', { traceId: 'trace_1' })
    const state = await (await fetch(url + '/api/state', { headers })).json()
    assert.equal(state.tasks[0].traceId, 'trace_1')
    assert.equal(
      (await fetch(url + '/api/state?session=' + state.session + '&since=1', { headers })).status,
      204
    )
    assert.equal((await fetch(url + '/api/diagnostics', { method: 'DELETE', headers })).status, 404)
    assert.equal(
      (
        await fetch(url + '/api/diagnostics', {
          method: 'DELETE',
          headers: { ...headers, Origin: url, 'x-carton-confirm': 'clear-logs' }
        })
      ).status,
      200
    )
    assert.equal(service.monitor.journal.recent.length, 0)
    assert(existsSync(join(home, 'ingest.token')))
    assert.equal(service.monitor.tasks.size, 1)
  } finally {
    await service.close()
  }
})

test('关闭模板可从空白启动，用户文件与指定文件二选一，加载失败不可退回样例', () => {
  const home = dir()
  assert.equal(templateEnabled(undefined), false)
  assert.equal(templateEnabled('0'), false)
  assert.equal(templateEnabled('1'), true)
  assert.throws(() => templateEnabled('false'), /CARTON_TEMPLATE/)
  const clean = loadRegistry({ home, template: false })
  assert.equal(clean.registry.sources.size, 0)
  assert.equal(clean.registry.tools.length, 0)
  assert.equal(clean.registryOrigin, 'empty')
  assert.deepEqual(readdirSync(home), [])
  const custom = join(home, 'registry.json')
  const customLayer = {
    v: 1,
    sources: [{ id: 'sample_feed', name: '示例采集器' }],
    tools: [{ id: 'teams', name: '示例会话', role: 'inbox', actions: [['read', '读取', 1]] }]
  }
  writeFileSync(custom, '\uFEFF' + JSON.stringify(customLayer))
  const real = loadRegistry({ home, template: false })
  assert.equal(real.registryOrigin, '~/.carton-bot/registry.json')
  assert.deepEqual([...real.registry.operations.keys()], ['teams.read'])
  assert.throws(() => loadRegistry({ home, template: true }), /工具 ID 重复 teams/)
  const config = join(home, 'other.json')
  assert.throws(() => loadRegistry({ home, config, template: true }), /ENOENT/)
  writeFileSync(config, '{')
  assert.throws(() => loadRegistry({ home, config, template: false }), SyntaxError)
  writeFileSync(config, JSON.stringify({ ...customLayer, tools: [] }))
  const merged = loadRegistry({ home, template: true, config })
  assert.equal(merged.registryOrigin, 'template + CARTON_REGISTRY')
  assert.equal(merged.registry.operations.size, 49)
  assert.equal(merged.registry.sources.size, 4)
  assert(!merged.registry.operations.has('teams.read'))
  assert.equal(readFileSync(custom, 'utf8'), '\uFEFF' + JSON.stringify(customLayer))
})

test('独立注册层拒绝重复来源、工具 ID 和组内重名，拒绝为样例追加操作', () => {
  const extra = { v: 1, sources: [], tools: [] }
  const [tool] = registry.tools
  assert.throws(() => parseRegistry(registry, { ...extra, sources: registry.sources }), /来源 ID 重复/)
  assert.throws(
    () => parseRegistry(registry, { ...extra, tools: [{ ...tool, actions: [['extra', '额外查询', 1]] }] }),
    /工具 ID 重复/
  )
  assert.throws(
    () => parseRegistry(registry, { ...extra, tools: [{ ...tool, id: 'new_id', name: ' TEAMS ' }] }),
    /组内工具名称重复/
  )
  assert.throws(() => parseRegistry(registry, { ...extra, tools: [null] }), /工具 ID 无效/)
  assert.throws(() => parseRegistry(registry, { ...extra, sources: [null] }), /来源声明无效/)
  assert.throws(() => parseRegistry(registry, null), /v1/)
})

const forge = { id: 'forge', name: 'Forge', role: 'engineering', group: 'Demo' }
const layer = (action: string) => ({
  v: 1,
  sources: [{ id: action, name: action }],
  tools: [{ ...forge, actions: [[action, action, 1]] }]
})

test('分层补充翻译保留原分组，拒绝字段冲突及次岗位的本地化重名', () => {
  const opts = { home: dir(), template: false }
  const data = (...tools: object[]) => ({ v: 1, sources: [], tools })
  const base = {
    ...forge,
    display: { en: { group: 'Examples' } },
    actions: [['reply', '回复', 6, { role: 'feedback', display: { en: 'Reply' } }]]
  }
  const extra = {
    ...forge,
    display: { en: { name: 'Demo tool' }, zh: { name: '工具' } },
    actions: [['get', '查询', 1]]
  }
  writeFileSync(join(opts.home, 'registry.json'), JSON.stringify(layer('list')))
  const loaded = loadRegistry(opts, data(extra), data(base)).registry
  assert.equal(loaded.tools.length, 1)
  assert.equal(loaded.tools[0].group, forge.group)
  assert.deepEqual(loaded.tools[0].display, {
    en: { group: 'Examples', name: 'Demo tool' },
    zh: { name: '工具' }
  })
  assert.deepEqual(loaded.tools[0].actions[1], ['list', 'list', 1])
  assert.deepEqual(base.display, { en: { group: 'Examples' } })
  const conflict = { ...extra, display: { en: { group: 'Other' } } }
  assert.throws(() => loadRegistry(opts, data(conflict), data(base)), /展示信息冲突/)
  const other = { id: 'other', name: ' DEMO TOOL ', role: 'feedback', actions: [['get', '读取', 1]] }
  assert.throws(() => loadRegistry(opts, data(extra, other), data(base)), /组内工具名称重复/)
  assert.throws(
    () => loadRegistry(opts, data(extra, { ...other, name: 'Forge' }), data(base)),
    /组内工具名称重复/
  )
  assert.equal(
    loadRegistry(opts, data(extra, { ...other, role: 'data' }), data(base)).registry.tools.length,
    2
  )
})

test('团队、个人和执行器按顺序向同一展示节点添加操作，保留来源且不改写输入', () => {
  const home = dir()
  const team = layer('approve')
  const personal = layer('review')
  const extension = layer('get')
  const path = join(home, 'registry.json')
  writeFileSync(path, JSON.stringify(personal))
  const loaded = loadRegistry({ home, template: false }, extension, team)
  assert.equal(loaded.registryOrigin, 'team + ~/.carton-bot/registry.json + extension')
  assert.deepEqual(loaded.registry.tools, [
    {
      ...forge,
      actions: [
        ['approve', 'approve', 1],
        ['review', 'review', 1],
        ['get', 'get', 1]
      ]
    }
  ])
  const monitor = new Monitor(loaded.registry, new Journal(home))
  for (const [index, source] of ['approve', 'review', 'get'].entries()) {
    monitor.accept({ ...row(source, 'trace', index + 1), source, op: 'forge.' + source })
  }
  assert.deepEqual(
    monitor.tasks.get('trace')?.events.map((e) => e.nodeId),
    ['forge', 'forge', 'forge']
  )
  assert.deepEqual(team, layer('approve'))
  assert.deepEqual(extension, layer('get'))
  assert.equal(readFileSync(path, 'utf8'), JSON.stringify(personal))

  const config = join(home, 'other.json')
  writeFileSync(config, JSON.stringify(layer('check')))
  const custom = loadRegistry({ home, template: true, config }, extension, team)
  assert.equal(custom.registryOrigin, 'template + team + CARTON_REGISTRY + extension')
  assert(custom.registry.operations.has('forge.check'))
  assert(!custom.registry.operations.has('forge.review'))
  assert(custom.registry.operations.has('forge.approve'))
  assert(custom.registry.operations.has('forge.get'))
})

test('跨层合并拒绝元数据冲突、重复操作、来源、同层重名和示例节点扩展', () => {
  const options = { home: dir(), template: false }
  const team = layer('approve')
  const extension = layer('get')
  const [tool] = extension.tools
  for (const change of [{ name: 'Other' }, { role: 'data' }, { group: 'Other' }, { group: undefined }]) {
    const conflict = { ...extension, tools: [{ ...tool, ...change }] }
    assert.throws(() => loadRegistry(options, conflict, team), /工具 ID 重复 forge/)
  }
  assert.throws(
    () => loadRegistry(options, { ...extension, tools: team.tools }, team),
    /操作 ID 重复 forge\.approve/
  )
  assert.throws(() => loadRegistry(options, { ...extension, sources: team.sources }, team), /来源 ID 重复/)
  assert.throws(
    () => loadRegistry(options, { ...extension, tools: [{ ...tool, id: 'other' }] }, team),
    /组内工具名称重复/
  )
  const repeated = { ...extension, tools: [tool, { ...tool, actions: [['list', 'list', 1]] }] }
  assert.throws(() => loadRegistry(options, repeated, team), /工具 ID 重复 forge/)
  assert.throws(() => loadRegistry(options, undefined, repeated), /工具 ID 重复 forge/)
  const extra = { ...team, tools: [{ ...registry.tools[0], actions: [['extra', 'extra', 1]] }] }
  assert.throws(() => loadRegistry({ ...options, template: true }, extension, extra), /工具 ID 重复/)
})

test('团队和个人文件不能声明工作台内置工具', () => {
  const home = dir()
  const options = { home: dir(), template: false }
  for (const id of ['carton_health', 'carton_logs', 'carton_chat']) {
    const input = { ...layer('get'), tools: [{ ...forge, id, actions: [['get', 'get', 1]] }] }
    assert(loadRegistry(options, input).registry.operations.has(id + '.get'))
    assert.throws(() => loadRegistry(options, undefined, input), /保留/)
    writeFileSync(join(home, 'registry.json'), JSON.stringify(input))
    assert.throws(() => loadRegistry({ home, template: false }), /保留/)
  }
})

test('任务标题随主要操作更新，归档、回读不会覆盖执行名称', () => {
  const monitor = instance()
  monitor.accept(row('one'))
  monitor.accept({ ...row('two', 'a', 2), op: 'kibana.search' })
  assert.equal(monitor.tasks.get('a')?.name, 'Kibana · 检索服务日志')
  monitor.accept({ ...row('three', 'a', 3), op: 'bitbucket.approve' })
  monitor.accept({ ...row('four', 'a', 4), op: 'bitbucket.verify' })
  monitor.accept({ ...row('five', 'a', 5, 'completed'), op: 'outlook.outlook_send_draft' })
  assert.equal(monitor.tasks.get('a')?.name, 'Bitbucket · 执行审批')
  assert.equal(monitor.tasks.get('a')?.events.length, 5)
})

test('只读服务无对话接口，显式开启的执行器需独立密钥、同源和 JSON', async () => {
  const home = dir()
  const path = '/api/assistant/send'
  const readOnly = await start({ home, port: 0, template: false })
  const headers = { 'x-carton-client': 'dashboard', 'content-type': 'application/json' }
  try {
    assert.equal(readOnly.launchUrl, readOnly.url + '/')
    assert.equal((await fetch(readOnly.url + path, { method: 'POST', headers })).status, 404)
    assert.deepEqual(await (await fetch(readOnly.url + '/api/catalog', { headers })).json(), {
      tools: [],
      template: false,
      registryOrigin: 'empty'
    })
    assert(!(await (await fetch(readOnly.url)).text()).includes('carton-assistant" content="1"'))
  } finally {
    await readOnly.close()
  }
  let calls = 0
  let closed = 0
  let attached: Monitor | undefined
  const app = await start({
    home,
    port: 0,
    template: false,
    extension: {
      registry,
      attach(monitor) {
        attached = monitor
      },
      async handle(route, input, monitor) {
        calls++
        if (route.endsWith('error')) throw Error('private message')
        if (route.endsWith('invalid')) throw new InputError('INVALID_INTENT')
        assert.equal(route, path)
        assert.equal(monitor, attached)
        assert.deepEqual(input, { text: 'private message' })
        return monitor.accept(row('begin'))
      },
      close() {
        closed++
      }
    }
  })
  try {
    const token = new URLSearchParams(new URL(app.launchUrl).hash.slice(1)).get('access')
    assert(token && /^[a-f0-9]{64}$/.test(token))
    assert.equal(attached, app.monitor)
    const ingest = readFileSync(join(home, 'ingest.token'), 'utf8')
    assert.notEqual(ingest, token)
    const html = await (await fetch(app.url)).text()
    assert(html.includes('<meta name="carton-assistant" content="1">'))
    assert(!html.includes(token))
    assert(!html.includes(ingest))
    const auth = { ...headers, Origin: app.url, Authorization: 'Bearer ' + token }
    const post = async (
      extra: Record<string, string> = {},
      body = '{"text":"private message"}',
      endpoint = path
    ) => fetch(app.url + endpoint, { method: 'POST', headers: { ...auth, ...extra }, body })
    assert.equal((await fetch(app.url + path, { headers: auth })).status, 404)
    assert.equal((await post({ Authorization: '' })).status, 401)
    assert.equal((await post({ Authorization: 'Bearer ' + ingest })).status, 401)
    assert.equal((await post({ Origin: 'https://example.com' })).status, 403)
    assert.equal((await post({ Origin: '' })).status, 403)
    assert.equal((await post({ 'x-carton-client': 'other' })).status, 404)
    assert.equal((await post({ 'content-type': 'text/plain' })).status, 415)
    assert.equal((await post({}, '{')).status, 400)
    assert.equal((await post({}, 'x'.repeat(8193))).status, 413)
    assert.equal((await post({}, '{}', '/v1/events')).status, 401)
    assert.equal(calls, 0)
    assert.deepEqual(await (await post()).json(), { taskId: 'CB-1', duplicate: false })
    assert.equal(calls, 1)
    assert.deepEqual(await (await post({}, '{}', path + '/invalid')).json(), { code: 'INVALID_INTENT' })
    assert.deepEqual(await (await post({}, '{}', path + '/error')).json(), { code: 'INTERNAL_ERROR' })
    const diagnostics = app.monitor.diagnostics()
    assert.equal(diagnostics.registryOrigin, 'extension')
    assert.equal(diagnostics.template, false)
    assert(diagnostics.startedAt <= Date.now())
    const metadata = JSON.stringify([diagnostics, app.monitor.snapshot(null, -1)])
    for (const text of [token, ingest, 'private message']) assert(!metadata.includes(text))
  } finally {
    await Promise.all([app.close(), app.close()])
  }
  assert.equal(closed, 1)
})

test('服务退出先中断执行器轮询，再等待 HTTP 请求结束', async () => {
  let received!: () => void
  let stop!: () => void
  const started = new Promise<void>((resolve) => {
    received = resolve
  })
  const interrupted = new Promise<void>((resolve) => {
    stop = resolve
  })
  const service = await start({
    home: dir(),
    port: 0,
    template: false,
    extension: {
      registry,
      async handle() {
        received()
        await interrupted
        return { stopped: true }
      },
      close: stop
    }
  })
  const token = new URLSearchParams(new URL(service.launchUrl).hash.slice(1)).get('access')
  const response = fetch(service.url + '/api/assistant/poll', {
    method: 'POST',
    headers: {
      'x-carton-client': 'dashboard',
      Authorization: 'Bearer ' + token,
      Origin: service.url,
      'content-type': 'application/json'
    },
    body: '{}'
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      started.then(service.close),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('服务退出超时')), 3000)
      })
    ])
    assert.deepEqual(await (await response).json(), { stopped: true })
  } finally {
    clearTimeout(timer)
    stop()
    await service.close()
  }
})
