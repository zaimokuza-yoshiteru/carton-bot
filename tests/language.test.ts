import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildWorkspace,
  connectors,
  defaultGroups,
  installWorkspace,
  registerObservers,
  toolCount,
  toolsFor,
  translateGroups
} from '../src/core/catalog'
import { displayTask } from '../src/core/presentation'
import { initialState } from '../src/core/runtime'
import { pathFor, owner } from '../src/core/traffic'
import { setLocale } from '../src/i18n'
import appzh from '../src/locales/zh/app'
import appen from '../src/locales/en/app'
import chatzh from '../src/locales/zh/chat'
import chaten from '../src/locales/en/chat'
import corezh from '../src/locales/zh/core'
import coreen from '../src/locales/en/core'
import diagnosticszh from '../src/locales/zh/diagnostics'
import diagnosticsen from '../src/locales/en/diagnostics'
import exampleszh from '../src/locales/zh/examples'
import examplesen from '../src/locales/en/examples'
import networkzh from '../src/locales/zh/network'
import networken from '../src/locales/en/network'
import petzh from '../src/locales/zh/pet'
import peten from '../src/locales/en/pet'
import servicezh from '../src/locales/zh/service'
import serviceen from '../src/locales/en/service'

test('两种语言的文案键与插值参数一致', () => {
  const pairs: [Record<string, string>, Record<string, string>][] = [
    [appzh, appen],
    [chatzh, chaten],
    [corezh, coreen],
    [diagnosticszh, diagnosticsen],
    [exampleszh, examplesen],
    [networkzh, networken],
    [petzh, peten],
    [servicezh, serviceen]
  ]
  const slots = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort()
  for (const [zh, en] of pairs) {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
    for (const key of Object.keys(zh)) {
      assert(en[key].trim(), key)
      assert.doesNotMatch(en[key], /\p{Script=Han}/u, key)
      assert.deepEqual(slots(en[key]), slots(zh[key]), key)
    }
  }
})

test('同一工具按操作定位，切换语言保留事件、分组和自定义名称', (t) => {
  t.after(() => setLocale('zh'))
  const seed = initialState(0).tasks[0]
  const steps = [
    { op: 'messenger.receive', title: '收取', stage: 0, summary: 'RECEIVED' },
    { op: 'messenger.reply', title: '反馈', stage: 6, summary: 'SENT' }
  ]
  const task = {
    ...seed,
    scenario: 'external' as const,
    steps,
    events: steps.map(({ op, title, summary }, index) => ({
      ...seed.events[index],
      nodeId: 'messenger',
      index,
      op,
      title,
      summary
    }))
  }
  registerObservers([
    {
      id: 'messenger',
      name: '消息工具',
      role: 'inbox',
      group: '通信',
      display: { en: { name: 'Messenger', group: 'Chat', description: 'Send and receive messages' } },
      actions: [
        ['receive', '收取', 0, { display: { en: 'Receive' } }],
        ['reply', '反馈', 6, { role: 'feedback', display: { en: 'Reply' } }]
      ]
    }
  ])
  const legacy = defaultGroups().filter((group) => group.id !== 'feedback')
  const original = buildWorkspace(legacy)
  installWorkspace(original)
  assert.equal(toolCount(connectors), 1)
  assert.equal(owner(task), 'feedback')
  const route = pathFor(task, false)
  assert.deepEqual(route, [toolsFor('inbox')[0].id, toolsFor('feedback')[0].id])
  assert.equal(new Set(route).size, 2)
  assert.deepEqual(pathFor(task, true), ['stage0', 'stage6'])
  assert.equal(toolsFor('feedback')[0].toolId, 'messenger')
  setLocale('en')
  const english = translateGroups(original.groups, 'zh', 'en')
  const translated = buildWorkspace(english)
  installWorkspace(translated)
  assert.equal(translated.entries.length, 1)
  assert.deepEqual(translated.entries[0].group, ['Chat'])
  assert.equal(translated.entries[0].description, 'Send and receive messages')
  assert.deepEqual(pathFor(task, false), route)
  const display = displayTask(task)
  assert.equal(display.name, 'Messenger · Receive')
  assert.deepEqual(
    display.events.map((event) => event.title),
    ['Receive', 'Reply']
  )
  assert.deepEqual(
    display.events.map((event) => event.op),
    ['messenger.receive', 'messenger.reply']
  )
  assert.deepEqual(
    task.events.map((event) => event.title),
    ['收取', '反馈']
  )
  assert.deepEqual(translateGroups(english, 'en', 'zh'), original.groups)
  const group = english.find((group) => group.id === 'inbox')!
  group.title = '我的岗位'
  group.kits[0].name = 'My kit'
  group.kits[0].tools[0].name = 'My bot'
  const custom = translateGroups([group], 'en', 'zh')[0]
  assert.equal(custom.title, '我的岗位')
  assert.equal(custom.kits[0].name, 'My kit')
  assert.equal(custom.kits[0].tools[0].name, 'My bot')
})

test('译名冲突不合并工具包，缺少操作译名时保留原文', (t) => {
  t.after(() => setLocale('zh'))
  setLocale('en')
  registerObservers(
    ['alpha', 'beta'].map((id, index) => ({
      id,
      name: id,
      group: '组' + index,
      role: 'inbox',
      display: { en: { group: index ? 'General' : 'general' } },
      actions: [['read', '读取', 0]]
    }))
  )
  const { entries } = buildWorkspace(defaultGroups())
  assert.deepEqual(
    entries.map((item) => item.group),
    [['组0'], ['组1']]
  )
  assert.equal(entries[0].capabilities[0].name, '读取')
})
