import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AlertCenter, deliveryFailure } from '../desktop/alerts'
import { usageLabel, type AlertItem, type DesktopState } from '../src/core/desktop'
import type { Notice } from '../src/core/activity'

test('系统通知区分 macOS 未授权和其他失败，不透传原始诊断', () => {
  assert.equal(deliveryFailure('darwin', '未能完成操作。（UNErrorDomain错误1。）'), 'notAllowed')
  assert.equal(deliveryFailure('darwin', 'UNErrorDomain Code=1'), 'notAllowed')
  assert.equal(deliveryFailure('darwin', 'UNErrorDomain error 10.'), 'failed')
  assert.equal(deliveryFailure('win32', 'Error 1'), 'failed')
})

const start: Notice = {
  taskId: 'CB-1',
  traceId: 'trace_1',
  title: '示例 · 读取',
  titles: { en: 'Sample · Read' },
  level: 'info',
  code: 'STARTED',
  automatic: true,
  phase: 'start'
}

test('用量只在总数上标记下限，区分缺报、零和实际的 ACU 精度', () => {
  assert.equal(
    usageLabel({ totalTokens: 120, partial: true, acu: 0.000001 }, 'en'),
    '≥ 120 tokens · 0.000001 ACU'
  )
  assert.equal(usageLabel({ acu: 0 }, 'zh'), '0 ACU')
  assert.equal(usageLabel({ inputTokens: 3 }, 'zh'), '输入 3')
})
const done: Notice = {
  ...start,
  phase: 'completed',
  level: 'success',
  code: 'DONE',
  usage: { totalTokens: 1280, acu: 0.25 }
}
const failed: Notice = {
  ...start,
  taskId: 'CB-2',
  traceId: 'trace_2',
  phase: 'failed',
  level: 'failure',
  code: 'CHECK_FAILED'
}

function setup(t: TestContext, supported = true) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const sent: AlertItem[] = []
  const replies: ((status: DesktopState['delivery']) => void)[] = []
  const center = new AlertCenter(
    { enabled: true, progress: false },
    supported,
    (item, reply) => {
      sent.push(item)
      replies.push(reply)
    },
    () => {},
    { REPORT_READY: { zh: '报告就绪', en: 'Report ready' } }
  )
  t.after(() => center.close())
  return { center, sent, replies, tick: (ms: number) => t.mock.timers.tick(ms) }
}

test('同一任务的连续步骤合并，保留主动推送的结果和最后一步实测用量', (t) => {
  const { center, sent, tick } = setup(t)
  center.receive(start)
  center.receive({
    ...start,
    automatic: false,
    phase: undefined,
    code: 'REPORT_READY',
    level: 'success',
    count: 3
  })
  center.receive(done)
  tick(1000)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].taskId, 'CB-1')
  assert.match(sent[0].body, /示例.*读取.*报告就绪.*3 项/)
  assert.equal(sent[0].usage, '1,280 tokens · 0.25 ACU')
  assert.ok(!JSON.stringify(sent).includes('trace_1'))
  center.state.language = 'en'
  center.refresh()
  assert.ok(center.state.history.some((item) => /Sample.*Read.*Report ready.*3/.test(item.body)))
  tick(5000)
  assert.equal(sent.length, 1)
})

test('切换模式只迁移尚未投递的提醒，已显示的气泡不会转发给系统', (t) => {
  const { center, sent, tick } = setup(t)
  center.receive(start)
  center.mode(true)
  tick(1000)
  assert.equal(center.state.bubble?.taskId, 'CB-1')
  assert.equal(sent.length, 0)
  center.mode(false)
  tick(12000)
  assert.equal(center.state.bubble, undefined)
  assert.equal(sent.length, 0)
  center.mode(true)
  center.receive(done)
  center.mode(false)
  tick(1000)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].level, 'success')
  assert.equal(center.state.bubble, undefined)
  tick(12000)
  assert.equal(sent.length, 1)
})

test('桌面中间步骤可独立关闭，桌宠显示进展且优先处理失败', (t) => {
  const { center, sent, tick } = setup(t)
  const bubble = () => center.state.bubble
  center.receive({ ...start, phase: 'progress' })
  tick(1000)
  assert.equal(sent.length, 0)
  center.mode(true)
  center.receive({ ...start, phase: 'progress' })
  tick(1000)
  assert.equal(bubble()?.level, 'info')
  center.receive(failed)
  tick(1000)
  assert.equal(bubble()?.taskId, 'CB-2')
  assert.match(bubble()!.body, /CHECK_FAILED/)
  center.dismiss()
  assert.equal(bubble(), undefined)
  assert.equal(sent.length, 0)
  center.mode(false)
  center.state.progress = true
  center.receive({ ...start, phase: 'progress' })
  tick(1000)
  assert.equal(sent.length, 1)
})

test('暂停立即清空在途提醒，15 分钟后只投递新消息，测试按钮始终可用', (t) => {
  const { center, sent, tick } = setup(t)
  center.receive(start)
  center.snooze(15)
  center.receive(failed)
  tick(15 * 60000 - 1)
  assert.equal(sent.length, 0)
  assert.ok(center.state.quietUntil > Date.now())
  tick(1)
  assert.equal(center.state.quietUntil, 0)
  center.receive(done)
  tick(1000)
  assert.deepEqual(
    sent.map((item) => item.level),
    ['success']
  )
  center.enable(false)
  for (let i = 0; i < 25; i++) center.receive(start)
  assert.equal(center.state.history.length, 20)
  center.test('failure')
  assert.equal(sent.length, 2)
  assert.equal(sent[1].taskId, undefined)
  assert.equal(sent[1].level, 'failure')
  assert.equal(center.state.enabled, false)
})

test('系统拒绝和迟到的投递回调不会覆盖更新的状态', (t) => {
  const { center, replies, sent } = setup(t)
  center.test('info')
  replies[0]('failed')
  assert.equal(center.state.delivery, 'failed')
  center.test('success')
  replies[1]('sent')
  replies[0]('failed')
  assert.equal(center.state.delivery, 'sent')
  assert.equal(sent.length, 2)
  center.close()
  replies[1]('failed')
  assert.equal(center.state.delivery, 'sent')
})

test('系统不支持通知时保留最近动态，桌宠气泡可独立运行', (t) => {
  const { center, sent, tick } = setup(t, false)
  center.receive(done)
  tick(1000)
  assert.equal(center.state.delivery, 'unavailable')
  assert.equal(center.state.history[0].taskId, 'CB-1')
  center.mode(true)
  center.test('success')
  assert.equal(center.state.bubble?.level, 'success')
  tick(12000)
  assert.equal(center.state.bubble, undefined)
  assert.equal(sent.length, 0)
})
