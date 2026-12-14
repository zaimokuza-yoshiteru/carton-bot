import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Connector } from '../src/core/catalog'
import { cell, toolkitLayout, toolkitsFor, toolPoint, type Point } from '../src/core/toolkits'
import { dimensions, kitView, restorePositions, zoomAround } from '../src/network/geometry'
import { roleOrder, stackedStations, toolkitStations } from '../src/network/layout'

function tool(id: string, kitId: string): Connector {
  return { id, role: 'inbox', kitId, name: id, group: [kitId], description: '', capabilities: [] }
}

test('切换堆叠和展开时保留所有工具，反馈岗位独立展示', () => {
  const directory = toolkitsFor([
    tool('alpha', 'first'),
    tool('beta', 'second'),
    { ...tool('alpha@feedback', 'first'), toolId: 'alpha', role: 'feedback' }
  ])
  const order = roleOrder(directory, true)
  assert.deepEqual(order, ['inbox', 'feedback'])
  const grouped = stackedStations(order, 5, false, new Map([['beta', []]]), 'beta', directory)
  const stacks = grouped.filter((station) => station.stack)
  assert.deepEqual(
    stacks.map(({ stack }) => stack?.count),
    [2, 1]
  )
  assert.equal(stacks[0].stack?.front.id, 'beta')
  const plan = toolkitLayout(order, directory, false)
  const expanded = toolkitStations(plan, new Map())
  assert.deepEqual(
    expanded.flatMap(({ kit }) => kit?.tools.map((entry) => entry.id) ?? []),
    ['alpha', 'beta', 'alpha@feedback']
  )
  assert.equal(new Set(expanded.map(({ id }) => id)).size, expanded.length)
})

test('画布仅恢复有效坐标，各视图沿用原布局键', () => {
  const expected = { '1080:5:role:inbox': [150.25, 100] }
  assert.deepEqual(restorePositions(null), {})
  assert.deepEqual(restorePositions({ ...expected, a: [1], b: [2, '3'], c: [NaN, 1], d: null }), expected)
  assert.equal(dimensions(false, false, 5).prefix, '1080:5:')
  assert.equal(dimensions(true, false, 5).prefix, '500:5:')
  assert.equal(dimensions(true, true, 5).prefix, '560:0:')
})

test('已平移的画布缩放时光标下的节点保持原位', () => {
  const center: Point = [500, 300]
  const anchor: Point = [400, 350]
  const view = { zoom: 2, pan: [20, -10] as Point }
  const next = zoomAround(view, 4, center, anchor)
  assert.deepEqual(next.pan, [140, -70])
  assert.deepEqual(zoomAround(next, 2, center, anchor), view)
})

test('窄窗搜索大工具包的末项时居中匹配工具，计入拖动后的偏移', () => {
  const tools = Array.from({ length: 64 }, (_, index) => tool('item' + index, 'first'))
  const plan = toolkitLayout(['inbox'], toolkitsFor(tools), true)
  const kit = plan.branches[0].kits[0]
  const bounds = dimensions(true, false, 5, plan)
  const moved: Point = [kit.point[0] + 4, kit.point[1] + 7]
  const view = kitView(bounds, kit, moved, 3, 'item63')
  const [x, y] = toolPoint(kit, 63)
  assert.equal(view.zoom, 3)
  assert.equal((moved[0] + x + cell.width / 2 - plan.width / 2) * view.zoom + view.pan[0], 0)
  assert.equal((moved[1] + y + cell.height / 2 - plan.height / 2) * view.zoom + view.pan[1], 0)
})
