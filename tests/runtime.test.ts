import { test } from 'node:test'
import assert from 'node:assert/strict'
import { delay, initialState, last, update, type State } from '../src/core/runtime'
import { makeCatalog, connectors } from '../src/core/catalog'
import { scenarios, type Scenario } from '../src/simulator/scenarios'

function simulation(scenario: Scenario) {
  let now = 0
  let state: State = update(
    { version: 1, paused: false, next: 429, tasks: [] },
    { type: 'launch', scenario },
    now
  )
  const current = () => state.tasks[0]
  return {
    current,
    event: () => last(current()),
    run() {
      for (let index = 0; index < 15 && last(current()).status === 'running'; index++) {
        state = update(state, { type: 'tick' }, (now += delay))
      }
      return last(current()).status
    },
    action(type: 'accept' | 'reject' | 'retry', eventId = last(current()).eventId) {
      state = update(state, { type, id: current().id, eventId }, now)
    },
    restore() {
      state = JSON.parse(JSON.stringify(state))
    }
  }
}

test('模拟器所有场景均可达到预定状态', () => {
  for (const scenario of Object.keys(scenarios) as Scenario[]) {
    const sim = simulation(scenario)
    if (sim.run() === 'failed') sim.action('retry')
    if (sim.run() === 'waiting') sim.action('accept')
    if (sim.run() === 'failed') sim.action('retry')
    assert.equal(sim.run(), scenario === 'changed' ? 'blocked' : 'completed', scenario)
    const { events } = sim.current()
    assert.deepEqual(
      events.map((event) => event.sequence),
      events.map((_, index) => index + 1)
    )
    assert.equal(
      events.some((event) => event.op === 'skills.publish'),
      false
    )
  }
})

test('等待可跨存档恢复，过期确认及双击不会推进任务', () => {
  const sim = simulation('pr')
  assert.equal(sim.run(), 'waiting')
  sim.restore()
  const waiting = sim.event()
  sim.action('accept', 'CB-429:1')
  assert.deepEqual(sim.event(), waiting)
  sim.action('accept')
  sim.action('accept', waiting.eventId)
  assert.equal(sim.run(), 'completed')
  assert.equal(sim.current().events.filter((event) => event.type === 'approval.started').length, 1)
})

test('拒绝或确认后变更都不得产生批准、反馈', () => {
  for (const scenario of ['pr', 'changed'] as const) {
    const sim = simulation(scenario)
    sim.run()
    sim.action(scenario === 'pr' ? 'reject' : 'accept')
    sim.action('retry')
    assert.equal(sim.run(), scenario === 'pr' ? 'rejected' : 'blocked')
    assert(
      !sim.current().events.some((event) => event.type === 'approval.started' || event.op === 'teams.reply')
    )
  }
})

test('补发只重试回复，不重做审批', () => {
  const sim = simulation('reply')
  sim.run()
  sim.action('accept')
  assert.equal(sim.run(), 'failed')
  sim.restore()
  const count = sim.current().events.length
  sim.action('retry')
  assert.equal(sim.run(), 'completed')
  assert(
    sim
      .current()
      .events.slice(count)
      .every((event) => event.op === 'teams.reply')
  )
})

test('暂停阻止推进和确认，并发任务互相隔离', () => {
  let state = update(initialState(0), { type: 'launch', scenario: 'parallel' }, 0)
  state = update(state, { type: 'pause' }, 1)
  assert.equal(update(state, { type: 'tick' }, delay), state)
  assert.equal(update(state, { type: 'accept', id: 'CB-428', eventId: 'CB-428:5' }, delay), state)
  state = update(state, { type: 'resume' }, delay)
  for (let tick = 1; tick <= 6; tick++) state = update(state, { type: 'tick' }, delay * tick)
  assert.deepEqual(
    state.tasks.slice(0, 4).map((task) => last(task).status),
    ['waiting', 'completed', 'completed', 'waiting']
  )
  assert.equal(new Set(state.tasks.map((task) => task.id)).size, state.tasks.length)
})

test('拒绝注册重复节点', () => {
  assert.throws(() => makeCatalog([...connectors, connectors[0]]))
})
