import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildWorkspace,
  defaultGroups,
  registerObservers,
  type Connector,
  type Role
} from '../src/core/catalog'
import { cell, toolkitLayout, toolkitsFor, toolPoint } from '../src/core/toolkits'
import { setLocale, type Locale } from '../src/i18n'

test('不同主岗位的同名工具包投射到反馈岗位后仍独立，翻译只改变展示路径', (t) => {
  t.after(() => setLocale('zh'))
  registerObservers(
    (['inbox', 'observe'] as const).map((role) => ({
      id: role,
      name: role,
      role,
      group: '消息/通知',
      display: { en: { group: 'Messages/Alerts' } },
      actions: [
        ['read', '读取', 0],
        ['send', '发送', 6, { role: 'feedback' }]
      ]
    }))
  )
  function directory(language: Locale) {
    setLocale(language)
    const groups = defaultGroups()
    for (const group of groups) for (const kit of group.kits) kit.id = 'shared'
    return [...toolkitsFor(buildWorkspace(groups).views).values()].flat()
  }
  const zh = directory('zh')
  const en = directory('en')
  assert.equal(new Set(zh.map((kit) => kit.id)).size, 4)
  assert.deepEqual(
    en.map((kit) => kit.id),
    zh.map((kit) => kit.id)
  )
  assert.ok(zh.every((kit) => kit.path === '消息 / 通知'))
  assert.ok(en.every((kit) => kit.path === 'Messages / Alerts'))
  assert.deepEqual(
    en.filter((kit) => kit.role === 'feedback').map((kit) => kit.tools.map((tool) => tool.id)),
    [['inbox@feedback'], ['observe@feedback']]
  )
})

// Use top-left coordinates for both the canvas and a card's local frame.
type Rect = { x: number; y: number; w: number; h: number }
function place(others: Rect[], box: Rect, width: number, height: number) {
  const { x, y, w, h } = box
  assert.ok(x >= 0 && y >= 0 && x + w <= width && y + h <= height, JSON.stringify(box))
  for (const other of others) {
    assert.ok(
      x + w <= other.x || other.x + other.w <= x || y + h <= other.y || other.y + other.h <= y,
      JSON.stringify([box, other])
    )
  }
  others.push(box)
}

for (const narrow of [false, true]) {
  test((narrow ? '窄屏' : '宽屏') + '全展开保留全部岗位与工具，卡片和工具按钮均不重叠或越界', () => {
    const roles = Array.from({ length: 14 }, (_, i): Role => `custom_${i}`)
    const tools: Connector[] = []
    function add(role: Role, kitId: string, count: number) {
      const group = kitId ? ['网站', kitId] : undefined
      for (let i = 0; i < count; i++) {
        const id = 'tool' + tools.length
        tools.push({ id, role, kitId, name: id, group, description: '', capabilities: [] })
      }
    }
    add(roles[0], 'large', 60)
    add(roles[1], '', 1)
    add(roles[1], 'test', 5)
    add(roles[1], 'release', 11)
    for (const role of roles.slice(2, -1)) add(role, '', 2)

    const { branches, width, height } = toolkitLayout(roles, toolkitsFor(tools), narrow)
    assert.deepEqual(
      branches.map(({ role }) => role),
      roles
    )
    assert.equal(branches[1].kits.length, 3)
    assert.ok(branches[1].kits.every((kit) => kit.header + kit.rail > 0))
    assert.equal(branches[2].kits[0].header + branches[2].kits[0].rail, 0)
    assert.equal(branches[0].kits[0].columns, narrow ? 2 : 4)
    assert.equal(branches.at(-1)!.kits.length, 0)
    const canvas: Rect[] = []
    const seen: string[] = []
    for (const branch of branches) {
      const [x, y] = branch.point
      // Include both the role avatar and its label.
      place(canvas, { x: x - 53, y: y - 42, w: 106, h: 108 }, width, height)
      for (const kit of branch.kits) {
        const [cx, cy] = kit.point
        const { width: w, height: h, header } = kit
        place(canvas, { x: cx - w / 2, y: cy - h / 2, w, h }, width, height)
        const buttons: Rect[] = []
        kit.tools.forEach((tool, index) => {
          seen.push(tool.id)
          const [left, top] = toolPoint(kit, index)
          place(
            buttons,
            { x: left + w / 2 - kit.rail, y: top + h / 2 - header, w: cell.width, h: cell.height },
            w - kit.rail,
            h - header
          )
        })
      }
    }
    assert.deepEqual(seen.sort(), tools.map((tool) => tool.id).sort())
  })
}
