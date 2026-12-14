import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AlertCenter, deliveryFailure } from '../desktop/alerts'
import {
  dock,
  dueDay,
  legacyCenter,
  petSize,
  placePet,
  preferences,
  validDrag,
  validTime
} from '../desktop/preferences'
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

const sessionId = 'aaaaaaaa-bbbb-4ccc-8ddd-111111111111'

test('等待码不能触发审批，只有绑定会话的真实请求可以跳转', (t) => {
  const { center, tick } = setup(t)
  center.mode(true)
  center.bindSession(sessionId)
  const other = 'aaaaaaaa-bbbb-4ccc-8ddd-222222222222'
  center.bindSession(other)
  center.receive({ ...start, phase: 'waiting', code: 'CONFIRM_REQUIRED' })
  tick(1000)
  assert.equal(center.state.bubble?.template, 'progress')
  assert.equal(center.review(center.state.bubble!.id), undefined)
  const request = { sessionId, taskId: start.taskId, expiresAt: Date.now() + 60000 }
  center.approval({ ...request, sessionId: other })
  assert.equal(center.state.pending.length, 0)
  center.approval(request)
  tick(500)
  const card = center.state.pending[0]
  assert.equal(card.id, center.state.bubble?.id)
  assert.equal(card.template, 'approval')
  assert.equal(card.body, start.title)
  assert.doesNotMatch(JSON.stringify(center.state), /aaaa|trace_1/)
  center.dismiss()
  center.approval({ ...request, sessionId: 'automation', expiresAt: 0 })
  for (let i = 0; i < 25; i++) center.receive(done)
  assert.equal(center.state.pending.length, 1)
  assert.deepEqual(center.review(card.id), { taskId: start.taskId, automation: false })
  tick(60000)
  assert.equal(center.state.pending.length, 0)
  assert.equal(center.review(card.id), undefined)
})

test('免打扰中保留待处理入口，撤销与过期立即使导航失效', (t) => {
  const { center, sent, tick } = setup(t)
  center.snooze(15)
  const request = { sessionId: 'automation', taskId: 'CB-7', expiresAt: Date.now() + 30000 }
  center.approval(request)
  const card = center.state.pending[0]
  assert.deepEqual(center.review(card.id), { taskId: 'CB-7', automation: true })
  tick(1000)
  assert.equal(sent.length, 0)
  center.approval({ ...request, expiresAt: 0 })
  assert.equal(center.review(card.id), undefined)
  center.snooze(0)
  center.approval(request)
  center.approval({ ...request, expiresAt: 0 })
  tick(1000)
  assert.equal(sent.length, 0)
  assert.equal(center.state.pending.length, 0)
})

test('摘要预览只返回统计，定时摘要走同一通道，缺失用量不补零', (t) => {
  const { center, sent, tick } = setup(t)
  const totals = {
    completed: 3,
    failed: 1,
    blocked: 0,
    rejected: 0,
    usage: { totalTokens: 1280, meters: [{ unit: 'credits', amount: 0.25 }] }
  }
  const report = {
    ...totals,
    date: '2026-01-02',
    today: '2026-01-02',
    tools: [{ id: 'hidden-tool', ...totals }],
    sources: []
  }
  const preview = center.summary(report, true)!
  assert.equal(preview.date, report.date)
  assert.match(preview.body, /成功 3.*失败 1/)
  assert.equal(preview.usage, '1,280 tokens · 0.25 credits')
  assert.doesNotMatch(JSON.stringify(preview), /hidden-tool/)
  assert.match(center.summary({ ...report, demo: true }, true)!.body, /含演示任务/)
  assert.equal(center.state.history.length, 0)
  assert.equal(center.summary({ ...report, usage: {} }, true)?.usage, undefined)
  center.summary(report)
  tick(1000)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].template, 'summary')
  center.enable(false)
  center.summary(report)
  tick(1000)
  assert.equal(sent.length, 1)
  assert.equal(center.state.history.length, 2)
})

test('按本地日期判断摘要投递，重启和时钟回拨不会重复，跨天只取当天', () => {
  const daily = { enabled: true, time: '18:00' }
  const last = '2026-01-01'
  assert.equal(dueDay(daily, last, new Date(2026, 0, 2, 17, 59)), undefined)
  assert.equal(dueDay(daily, last, new Date(2026, 0, 2, 18, 0)), '2026-01-02')
  assert.equal(dueDay(daily, last, new Date(2026, 0, 6, 23, 40)), '2026-01-06')
  assert.equal(dueDay(daily, last, new Date(2026, 0, 1, 20, 5)), undefined)
  assert.equal(dueDay(daily, last, new Date(2025, 11, 31, 20, 5)), undefined)
  assert.equal(dueDay({ ...daily, enabled: false }, last, new Date(2026, 0, 2, 18, 1)), undefined)
  assert.equal(validTime('24:00'), false)
  assert.equal(preferences({ time: '9:1', x: 0 }).position, undefined)
  assert.deepEqual(preferences(null).daily, { enabled: false, time: '18:00' })
})

test('旧版桌宠窗口使用负坐标和吸附规则，迁移时保持球心', () => {
  const work = { x: -1440, y: -400, width: 1440, height: 900 }
  assert.deepEqual(dock(work, { x: -1425, y: -420 }), { edge: 'left', position: { x: -1440, y: -400 } })
  assert.deepEqual(dock(work, { x: -367, y: 550 }), { edge: 'right', position: { x: -360, y: 148 } })
  assert.equal(dock(work, { x: -865, y: 0 }).edge, null)
  assert.deepEqual(dock({ ...work, x: 0, y: 0 }, { x: -865, y: -20 }).position, { x: 0, y: 0 })
  assert.deepEqual(legacyCenter(work, { x: -1425, y: -420 }), { x: -1378, y: -110 })
  assert.deepEqual(legacyCenter(work, { x: -367, y: 550 }), { x: -62, y: 438 })
  assert.deepEqual(preferences({ centerX: -400, centerY: 0 }).center, { x: -400, y: 0 })
  assert.equal(preferences({ centerX: 0, centerY: null }).center, undefined)
  assert.equal(preferences({ autoHide: false }).autoHide, false)
})

test('桌宠自由落点覆盖工作区四角、顶部和中间，变更显示器后仍完整可见', () => {
  const area = { x: -1440, y: -400, width: 1440, height: 900 }
  for (const x of [-1378, -1357, -1250, -820, -72, -62]) {
    for (const y of [-338, -100, 20, 438]) {
      const { center, origin, anchor } = placePet(area, { x, y })
      assert.deepEqual(center, { x, y })
      assert.deepEqual(center, { x: origin.x + anchor.x, y: origin.y + anchor.y })
      assert.ok(origin.x >= area.x && origin.x + petSize.width <= area.x + area.width)
      assert.ok(origin.y >= area.y && origin.y + petSize.height <= area.y + area.height)
      assert.ok(anchor.x >= 62 && anchor.x <= petSize.width - 62)
      assert.ok(anchor.y === 62 || anchor.y === petSize.height - 62)
    }
  }
  assert.deepEqual(placePet({ ...area, x: 0, y: 0 }, { x: -1200, y: -200 }).center, { x: 62, y: 62 })
})

test('手柄最外侧与中心均能拖到对侧屏幕边缘，拖球时保持原始位移', () => {
  const area = { x: -1440, y: -400, width: 1440, height: 900 }
  for (const grip of [76, 90, 104]) {
    for (const dragging of [true, false]) {
      const left = { x: area.x + grip, y: area.y - 36 }
      const right = { x: area.x + area.width - grip - 1, y: area.y + area.height - 20 }
      assert.deepEqual(placePet(area, left, false, dragging, -grip).center, { x: -1378, y: -338 })
      assert.deepEqual(placePet(area, right, false, dragging, grip).center, { x: -62, y: 438 })
      assert.equal(placePet(area, left, false, dragging).center.x, left.x)
      assert.equal(placePet(area, right, false, dragging).center.x, right.x)
      const middle = { x: -700, y: 88 }
      assert.deepEqual(placePet(area, middle, false, dragging, grip).center, middle)
    }
  }
})

test('小工作区不会将透明窗口延伸到相邻屏幕', () => {
  const area = { x: -320, y: 50, width: 320, height: 275 }
  const { origin, width, height, anchor } = placePet(area, { x: -62, y: 263 })
  assert.deepEqual({ ...origin, width, height }, area)
  assert.deepEqual(anchor, { x: 258, y: 213 })
})

test('吸附默认关闭，仅在松手时生效。贴边状态与自动收起分别判断', () => {
  const area = { x: 0, y: 0, width: 1280, height: 800 }
  assert.equal(preferences().snap, false)
  assert.equal(preferences().autoHide, true)
  assert.equal(preferences({ snap: true, autoHide: false }).snap, true)
  for (const [x, edge] of [
    [80, 'left'],
    [1210, 'right']
  ] as const) {
    const point = { x, y: 200 }
    assert.equal(placePet(area, point).edge, null)
    assert.deepEqual(placePet(area, point, true, true).center, point)
    assert.equal(placePet(area, point, true).edge, edge)
  }
  assert.equal(placePet(area, { x: 62, y: 200 }).edge, 'left')
  assert.equal(placePet(area, { x: 85, y: 200 }, true).edge, null)
})

test('桌宠位移只接受有效手势及有界整数', () => {
  assert.ok(validDrag({ phase: 'move', dx: -2000, dy: 0 }))
  assert.ok(validDrag({ phase: 'drop', dx: 12, dy: 30 }))
  assert.ok(validDrag({ phase: 'drop', dx: 12, dy: 30, gripX: -93 }))
  for (const gripX of [NaN, 0.2, 121, -180, '90']) {
    assert.equal(validDrag({ phase: 'move', dx: 1, dy: 2, gripX }), false)
  }
  for (const dx of [NaN, Infinity, null, 1.1, 1e12, '12']) {
    assert.equal(validDrag({ phase: 'move', dx, dy: 10 }), false)
  }
  assert.equal(validDrag({ phase: 'other', dx: 0, dy: 0 }), false)
})
