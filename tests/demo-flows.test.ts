import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { demoAutomation } from '../examples'
import { Executor } from '../executor'
import { Journal } from '../local/journal'
import { Ledger } from '../local/ledger'
import { Monitor, parseRegistry } from '../local/monitor'
import { metersOf } from '../src/core/activity'
import { AutomationService } from '../workspace/automation'
import { checkWorkspace } from '../workspace/start'

test('常规工作台不加载演练工具', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'carton-no-examples-'))
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 4 }))
  const { registry } = checkWorkspace({ home, config: null, plugin: {}, template: false, model: null })
  assert(registry.tools.length > 0)
  assert(!registry.tools.some((tool) => tool.id.startsWith('demo_')))
})

test('四个演练可以与公开样例同时注册，全部只读并且不暴露给模型', (t) => {
  const examples = demoAutomation(() => assert.fail('注册不能启动演练'))
  const executor = new Executor(examples)
  t.after(() => executor.close())
  assert(
    examples.tools.every((tool) => tool.level === 'read' && tool.automationOnly && !tool.credentials?.length)
  )
  assert.deepEqual(executor.catalog(), [])
  assert(!executor.validate({ type: 'flow', name: 'demo_teams', args: { ref: 'thread-17' } }))
  assert(!executor.validate({ type: 'tool', name: 'demo_log', args: {} }))
  const sample = JSON.parse(readFileSync('integrations/registry.json', 'utf8'))
  const registry = parseRegistry(sample, executor.registry())
  assert.equal(registry.operations.get('demo_teams.message')?.role, 'inbox')
  assert.equal(registry.operations.get('demo_teams.reply')?.role, 'feedback')
  assert.equal(registry.tools.filter((tool) => tool.id === 'demo_jira').length, 1)
  for (const tool of examples.tools) {
    const action = registry.operations.get(tool.carton.tool + '.' + tool.carton.action)
    assert(action?.name && action.display?.en)
  }
})

test('并发演练按原会话核对同一版本的日志和副本，回执、受阻原因与用量按任务分开', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'carton-inquiries-'))
  // Advance the simulated latency together and keep both runs in the same accounting day.
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: +new Date(2026, 0, 1, 12) })
  let monitor: Monitor
  const examples = demoAutomation(() => monitor)
  const executor = new Executor({ ...examples, report: (step) => monitor.accept(step) })
  const ledger = new Ledger()
  monitor = new Monitor(
    parseRegistry(executor.registry()),
    new Journal(home),
    { template: true, registryOrigin: 'demo' },
    ledger
  )
  const service = new AutomationService({ home, executor, monitor, definitions: examples.automations })
  t.after(async () => {
    service.close()
    await executor.close()
    ledger.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  const list = () => service.handle({ type: 'list' })
  const { rules } = list()
  assert.deepEqual(
    rules.map((rule) => rule.id),
    ['demo_teams', 'demo_outlook', 'demo_release', 'demo_log']
  )
  for (const { id, guide, demo, schedule } of rules) {
    assert(demo && guide)
    assert.equal(schedule.kind, id === 'demo_teams' ? 'event' : 'manual')
    for (const locale of ['zh', 'en'] as const) {
      assert(guide.input[locale].trim())
      assert(guide.expected[locale].trim())
    }
  }
  // The event route starts closed to every group. Manual runs still use the local fixture.
  assert.deepEqual(rules[0].collection?.selected, [])
  assert.throws(
    () =>
      service.handle({
        type: 'trigger',
        source: 'demo_teams',
        code: 'MESSAGE_SEEN',
        eventId: 'sample_17',
        group: 'ops'
      }),
    /GROUP_NOT_ALLOWED/
  )
  assert.equal(list().runs.length, 0)
  assert.throws(
    () => service.handle({ type: 'run', id: 'demo_teams', args: { ref: 'mail-23' } }),
    /INVALID_AUTOMATION/
  )
  const teams = service.handle({ type: 'run', id: 'demo_teams' }).receipt!
  const outlook = service.handle({ type: 'run', id: 'demo_outlook' }).receipt!
  await nextTurn()
  for (let step = 0; step < 5; step++) {
    t.mock.timers.tick(600)
    await nextTurn()
  }
  const { runs } = list()
  const chat = runs.find((run) => run.traceId === teams.traceId)!
  const mail = runs.find((run) => run.traceId === outlook.traceId)!
  const checks = ['demo_jira.issue', 'demo_kibana.errors', 'demo_openshift.replicas']
  assert.deepEqual(chat.path, ['demo_teams.message', ...checks, 'demo_teams.reply'])
  assert.deepEqual(mail.path, ['demo_outlook.read', ...checks, 'demo_outlook.draft'])
  assert.deepEqual([chat.status, chat.code, chat.feedback], ['completed', 'TOOL_COMPLETED', 'sent'])
  assert.deepEqual([mail.status, mail.code, mail.feedback], ['blocked', 'VERIFY_FAILED', undefined])
  assert.equal(monitor.tasks.get(teams.traceId)?.taskTitle?.zh, 'Teams 恢复确认')
  assert.equal(monitor.tasks.get(outlook.traceId)?.taskTitle?.en, 'Outlook release blocked')
  assert.equal(chat.usage?.totalTokens, 640)
  assert.equal(mail.usage?.totalTokens, 800)
  assert.equal(metersOf(chat.usage!)[0].amount, 0.1)
  assert.equal(metersOf(mail.usage!)[0].amount, 0.2)
  const day = monitor.daily()
  assert.deepEqual([day.demo, day.completed, day.blocked, day.usage.totalTokens], [true, 1, 1, 1440])
  const rows = monitor.journal.recent.filter((row) => row.code.startsWith('DEMO_'))
  assert.equal(rows.length, 2)
  assert(
    rows.some(
      (row) =>
        row.code === 'DEMO_THREAD_REPLIED' && row.traceId === chat.traceId && row.taskId === chat.taskId
    )
  )
  assert(
    rows.some(
      (row) =>
        row.code === 'DEMO_ROLLOUT_STALLED' &&
        row.traceId === mail.traceId &&
        row.taskId === mail.taskId &&
        row.level === 'warn'
    )
  )
  assert.doesNotMatch(
    JSON.stringify(monitor.journal.recent),
    /thread-17|mail-23|DEMO-17|DEMO-23|rev-17|rev-23/
  )
})
