import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalog, connectors, roleIds, toolsFor, matrixColumns, type Role } from '../src/core/catalog'
import { flows, scenarioForFlow } from '../src/simulator/workflows'
import { plan } from '../src/simulator/scenarios'
import { active, delay, last, update, type State } from '../src/core/runtime'
import { demoFrames, pathFor, workload } from '../src/core/traffic'

const demoRoles: Role[] = [
  'inbox',
  'insight',
  'library',
  'engineering',
  'observe',
  'platform',
  'batch',
  'release',
  'quality',
  'data'
]

test('十个岗位均有至少十个独立工具，预留位不会被当成执行步骤', () => {
  assert(roleIds.length >= 10)
  assert(matrixColumns >= 10)
  assert.equal(new Set(connectors.map((tool) => tool.id)).size, connectors.length)
  for (const role of demoRoles) {
    const tools = toolsFor(role)
    assert(tools.length >= 10, role)
    assert(
      tools.some((tool) => !tool.planned),
      role
    )
  }
  for (const tool of Object.values(flows)) {
    const scenario = scenarioForFlow.get(tool.id)!
    const steps = plan(scenario, 111).steps
    assert.deepEqual(
      steps.map((step) => step.op),
      tool.workflow.steps.map((step) => step.op)
    )
    for (const step of steps) {
      const binding = catalog.get(step.op)
      assert(binding && !binding.connector.planned, step.op)
    }
  }
})

function workflowsRun() {
  let now = 0
  let state: State = update(
    { version: 1, paused: false, next: 111, tasks: [] },
    { type: 'launch', scenario: 'workflows' },
    now
  )
  return {
    tick(times: number) {
      for (let count = 0; count < times; count++) state = update(state, { type: 'tick' }, (now += delay))
      return state.tasks
    },
    decide(index: number, type: 'accept' | 'reject') {
      const task = state.tasks[index]
      state = update(state, { type, id: task.id, eventId: last(task).eventId }, now)
    },
    restore() {
      state = JSON.parse(JSON.stringify(state))
    }
  }
}

test('部署和同步批次独立等待，拒绝部署不影响校验和日志排查', () => {
  const run = workflowsRun()
  const tasks = run.tick(3)
  assert.deepEqual(
    tasks.map((task) => last(task).status),
    ['waiting', 'running', 'waiting']
  )
  assert.equal(workload(tasks), '1 运行 · 2 待确认')
  assert.equal(workload([tasks[0], tasks[1]]), '1 运行 · 1 待确认')
  assert.match(tasks[0].confirmation!.scope, /demo-service/)
  assert.match(tasks[2].confirmation!.scope, /SYNC-01/)
  run.restore()
  run.decide(0, 'reject')
  run.decide(2, 'accept')
  const [deploy, logs, batch] = run.tick(8)
  assert.equal(last(deploy).status, 'rejected')
  assert(!deploy.events.some((event) => event.op === 'openshift.rollout' || event.op === 'teams.reply'))
  assert.equal(last(logs).status, 'completed')
  assert(logs.events.some((event) => event.op === 'kibana.search'))
  assert.equal(last(batch).status, 'completed')
  assert.deepEqual(pathFor(batch, false), ['outlook', 'nightly', 'batch-runner', 'reconcile'])
  assert.equal(
    batch.events.find((event) => event.type === 'approval.granted')?.summary,
    batch.confirmation?.scope
  )
})

test('模拟部署须在确认后执行，测试和日志核验在回复之前', () => {
  const run = workflowsRun()
  run.tick(5)
  run.decide(0, 'accept')
  run.decide(2, 'reject')
  const [deploy, , batch] = run.tick(8)
  assert.deepEqual(
    deploy.events.filter((event) => event.type.endsWith('.started')).map((event) => event.op),
    [
      'teams.mentions',
      'app-rollout.prepare',
      'devin.classify',
      'openshift.rollout',
      'smoke.check',
      'kibana.search',
      'teams.reply'
    ]
  )
  assert.equal(last(deploy).status, 'completed')
  assert(!batch.events.some((event) => event.op === 'batch-runner.run'))
})

test('只读循环呈现所有十个岗位，最终没有残留未完成任务', () => {
  const frames = demoFrames(0)
  const final = frames.at(-1)!.tasks
  assert(!final.some(active))
  const visited = new Set(
    final.flatMap((task) => task.events.map((event) => catalog.get(event.op)?.connector.role))
  )
  for (const role of demoRoles) assert(visited.has(role), role)
})
