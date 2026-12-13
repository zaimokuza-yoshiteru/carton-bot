import { test } from 'node:test'
import assert from 'node:assert/strict'
import { playback } from '../src/core/playback'
import { active, last, type Status, type Task } from '../src/core/runtime'
import { traffic } from '../src/core/traffic'

function trace(n: number, status: Status = 'running', id = 'CB-1', start = 1): Task {
  const steps = Array.from({ length: n }, (_, i) => ({
    stage: i % 7,
    op: 'tool' + (start + i) + '.read',
    title: '只读查询',
    summary: 'OK'
  }))
  return {
    id,
    number: 1,
    scenario: 'external',
    name: '查询',
    result: '',
    confirmation: undefined,
    steps,
    events: steps.map(({ op, title, summary }, index) => ({
      version: 1,
      sequence: start + index,
      timestamp: (start + index) * 100,
      taskId: id,
      index,
      eventId: id + '-' + (start + index),
      nodeId: op.split('.')[0],
      op,
      title,
      summary,
      status: index === n - 1 ? status : 'running',
      type: 'external'
    }))
  }
}

test('初始快照直接显示最新状态，后续快照按顺序展示且不改动队列和日志', () => {
  const data = [trace(3, 'completed'), trace(1, 'running', 'CB-2')]
  const first = playback(undefined, data, 1000)
  assert.equal(last(first.tasks[0]).sequence, 3)
  assert.equal(first.nextAt, undefined)
  assert.equal(first.replaying, false)
  assert.equal(first.lingering.size, 0)
  const latest = [data[0], trace(4, 'completed', 'CB-2')]
  const frame = playback(first, latest, 2000)
  assert.equal(last(frame.tasks[1]).sequence, 2)
  assert.equal(frame.nextAt, 3200)
  assert.equal(frame.replaying, true)
  assert.equal(last(latest[1]).sequence, 4)
  assert.equal(latest.filter(active).length, 0)
  const waiting = playback(frame, latest, 3199)
  assert.equal(last(waiting.tasks[1]).sequence, 2)
  const step = playback(waiting, latest, 3200)
  assert.equal(last(step.tasks[1]).sequence, 3)
  const end = playback(step, latest, 4400)
  assert.equal(last(end.tasks[1]).status, 'completed')
  assert.equal(end.replaying, false)
  assert.deepEqual([...end.lingering], ['CB-2'])
  assert.equal(end.nextAt, 8400)
  assert.equal(
    traffic(end.tasks, new Set([end.tasks[0].id]), false, end.lingering).get('tool4')?.[0].id,
    'CB-2'
  )
  const cleared = playback(end, latest, 8400)
  assert.equal(cleared.nextAt, undefined)
  assert.equal(cleared.lingering.size, 0)
  assert(!traffic(cleared.tasks, new Set([cleared.tasks[0].id]), false, cleared.lingering).has('tool4'))
})

test('快照内完成的多条轨迹并行播放，时钟互不重置，已逐出任务释放游标', () => {
  const base = playback(undefined, [], 0)
  const one = trace(2, 'completed')
  const two = trace(3, 'failed', 'CB-2')
  const a = playback(base, [one], 1000)
  assert.equal(last(a.tasks[0]).sequence, 1)
  const b = playback(a, [two, one], 1800)
  assert.equal(b.nextAt, 2200)
  const c = playback(b, [two, one], 2200)
  assert.equal(c.nextAt, 3000)
  assert.equal(last(c.tasks[0]).sequence, 1)
  assert.equal(last(c.tasks[1]).sequence, 2)
  assert(c.lingering.has(one.id))
  const d = playback(c, [two], 3000)
  assert.equal(d.cursors.size, 1)
  assert.equal(d.lingering.size, 0)
  assert.equal(last(d.tasks[0]).sequence, 2)
  const e = playback(d, [two], 4200)
  assert.equal(last(e.tasks[0]).status, 'failed')
  assert(e.lingering.has(two.id))
})

test('突发积压限制为五个待播步骤，历史窗口滑动后按序号继续', () => {
  const input = [trace(24, 'completed')]
  let frame = playback(playback(undefined, [], 0), input, 3000)
  const sequence = [last(frame.tasks[0]).sequence]
  for (let i = 1; i <= 5; i++) {
    frame = playback(frame, input, 3000 + 1200 * i)
    sequence.push(last(frame.tasks[0]).sequence)
  }
  assert.deepEqual(sequence, [1, 20, 21, 22, 23, 24])
  const prior = playback(undefined, [trace(3)], 300)
  const shifted = playback(prior, [trace(4, 'completed', 'CB-1', 3)], 500)
  assert.equal(last(shifted.tasks[0]).sequence, 4)
  assert.equal(last(shifted.tasks[0]).index, 1)
})

test('页面隐藏时停止计时，恢复后只播放重新可见时收到的新步骤', () => {
  const frame = playback(playback(undefined, [], 0), [trace(3)], 300)
  const hidden = playback(frame, [trace(3)], 400, true)
  assert.equal(hidden.nextAt, undefined)
  const resumed = playback(hidden, [trace(3)], 850)
  assert.equal(last(resumed.tasks[0]).sequence, 3)
  const refreshed = playback(resumed, [trace(11), trace(5, 'completed', 'CB-2')], 1200)
  assert.equal(last(refreshed.tasks[0]).sequence, 9)
  assert.equal(last(refreshed.tasks[1]).sequence, 5)
  assert.equal(refreshed.lingering.size, 0)
})

test('服务端在原序号上标记超时时不需额外事件也能展示终态', () => {
  const first = playback(undefined, [trace(1)], 500)
  const blocked = playback(first, [trace(1, 'blocked')], 2000)
  assert(blocked.lingering.has('CB-1'))
  assert.equal(last(blocked.tasks[0]).status, 'blocked')
})
