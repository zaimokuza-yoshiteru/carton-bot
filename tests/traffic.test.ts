import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cadence, demoFrames, pathFor, stackFront, signal, traffic } from '../src/core/traffic'
import { connectors } from '../src/core/catalog'
import { last } from '../src/core/runtime'

test('演示从三条独立路径汇流，再分流到审批与反馈', () => {
  const frames = demoFrames(0)
  const initial = frames[0].tasks
  assert.equal(signal(initial[0]), signal(initial[1]))
  assert.notEqual(signal(initial[0]), signal(initial[2]))
  assert.deepEqual(
    [...traffic(initial, new Set([initial[0].id]), false).keys()],
    ['teams', 'outlook', 'jira']
  )
  const joined = frames[2].tasks
  assert.notEqual(signal(initial[0]), signal(joined[0]))
  assert.equal(signal(joined[0]), signal(joined[1]))
  assert.deepEqual(
    traffic(joined, new Set([joined[1].id]), false)
      .get('devin')
      ?.map((task) => task.number),
    [429, 428]
  )
  assert.deepEqual(pathFor(frames[4].tasks[0], false), ['teams', 'devin', 'bitbucket'])
  assert.equal(pathFor(frames[4].tasks[0], true).at(-1), 'stage3')
  assert.equal(last(frames[4].tasks[0]).status, 'waiting')
  assert(frames.at(-1)!.tasks.every((task) => last(task).status === 'completed'))
})

test('回放帧内的事件按任务单调递增且不超前，已完成任务不占用并行通道', () => {
  const frames = demoFrames(1000)
  frames.forEach((state, index) => {
    const [task] = state.tasks
    for (const item of state.tasks) {
      assert(last(item).timestamp <= 1000 + cadence * index)
      assert(
        item.events.every(
          (event, position) => position === 0 || event.timestamp >= item.events[position - 1].timestamp
        )
      )
    }
    for (const group of traffic(state.tasks, new Set([task.id]), false).values()) {
      assert(group.every((member) => member.id === task.id || last(member).status !== 'completed'))
    }
  })
})

test('堆叠标签优先展示所选任务的工具，其次是活跃工具和首个工具', () => {
  const tools = Array.from({ length: 60 }, (_, index) => ({
    ...connectors[0],
    id: 'tool' + index,
    group: ['项目组', '服务' + index]
  }))
  const activeTools = [tools[33], tools[41], tools[59]]
  assert.equal(stackFront(tools, activeTools, 'tool59'), tools[59])
  assert.equal(stackFront(tools, activeTools, 'other'), tools[33])
  assert.equal(stackFront(tools, [], ''), tools[0])
  assert.equal(stackFront([], [], ''), undefined)
  assert.equal(tools.length, 60)
})

test('多选保留结束任务的连线，逐项取消后回到无焦点状态', () => {
  const tasks = demoFrames(0).at(-1)!.tasks
  const selected = new Set(tasks.slice(0, 2).map(({ id }) => id))
  for (const system of [true, false]) {
    const members = (ids: Set<string>) => Array.from(traffic(tasks, ids, system).values()).flat()
    assert.deepEqual(new Set(members(selected).map(({ id }) => id)), selected)
    assert.deepEqual(members(new Set([tasks[1].id])), [tasks[1]])
    assert.deepEqual(members(new Set()), [])
  }
})
