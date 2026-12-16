import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { z } from 'zod'
import { defineTool } from '../executor'
import { AutomationStore } from '../workspace/automation-store'
import { startWorkspace } from '../workspace/start'

async function smoke() {
  const home = mkdtempSync(join(tmpdir(), 'carton-activity-'))
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  let calls = 0
  let writes = 0
  writeFileSync(join(home, 'workspace.json'), JSON.stringify({ v: 1, approvalRequired: true }))
  const action = defineTool({
    name: 'sample_write',
    title: 'Test review',
    description: 'In memory only',
    level: 'write',
    input: z.strictObject({}),
    carton: { tool: 'sample_action', role: 'engineering', label: 'Test action', action: 'mark', stage: 4 },
    confirm: () => ['Test target'],
    handler() {
      writes++
      return 'OK'
    }
  })
  const legacy = new AutomationStore(join(home, 'automation.sqlite'))
  legacy.save('workspace_check', 'old', {
    schedule: { kind: 'interval', minutes: 1 },
    nextAt: Date.now() + 60_000
  })
  legacy.close()
  const service = await startWorkspace({
    home,
    port: 0,
    template: true,
    plugin: {
      levels: ['read', 'write'],
      tools: [action],
      automations: [
        {
          id: 'test_review',
          // A team label must never give a real operation the one-click example path.
          demo: true,
          type: 'tool',
          name: action.name,
          title: { en: 'Test review', zh: '审批演练' },
          description: { zh: '只修改测试计数。', en: 'Only updates a test counter.' }
        },
        {
          id: 'sample_timer',
          type: 'flow',
          name: 'workspace_check',
          defaultSchedule: { kind: 'interval', minutes: 15 },
          title: { en: 'Timed check', zh: '定时检查' },
          description: { zh: '只读巡检。', en: 'Read-only check.' }
        },
        {
          id: 'sample_event',
          type: 'flow',
          name: 'workspace_check',
          eventOnly: true,
          event: { source: 'sample', code: 'CHECK_READY' },
          collection: {
            groups: Array.from({ length: 64 }, (_, index) => ({
              id: 'room_' + index,
              title: { zh: '讨论群 ' + index, en: 'Room ' + index }
            }))
          },
          defaultSchedule: { kind: 'event' },
          title: { en: 'Event check', zh: '事件检查' },
          description: { zh: '只读巡检。', en: 'Read-only check.' }
        }
      ]
    },
    model: async ({ catalog, history }) => {
      calls++
      assert.deepEqual(catalog, [])
      assert.deepEqual(history, [])
      return { type: 'answer', text: '模拟流水线已结束。' }
    }
  })
  const page = await browser.newPage({ viewport: { width: 1320, height: 820 } })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(12000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const screenshot = async (name: string) => {
    if (!process.env.CARTON_CAPTURE_ACTIVITY) return
    await page.mouse.move(2, 2)
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a instanceof CSSTransition)
          .map((a) => a.finished)
      )
    })
    await page.screenshot({ path: join('build', name + '.png'), animations: 'disabled' })
  }
  async function fit(width: number) {
    await page.setViewportSize({ width, height: 820 })
    const overflow = await page.evaluate(() =>
      ['header', '.activity-page', '.activity-wrap'].filter((s) => {
        const el = document.querySelector(s)!
        return el.scrollWidth > el.clientWidth + 1
      })
    )
    assert.deepEqual(overflow, [], 'Layout overflow at ' + width + ': ' + overflow.join(', '))
  }
  try {
    await page.goto(service.launchUrl)
    await page.locator('nav button.active').filter({ hasText: '工作台' }).waitFor()
    await button('AI 对话').click()
    await page.getByLabel('输入消息').fill('未提交的草稿')
    await button('自动化').click()
    await page.locator('.rule-warning').waitFor()
    await button('设置触发方式').click()
    assert.equal(await page.locator('dialog select').inputValue(), 'manual')
    await button('保存').click()
    await page.locator('.rule-warning').waitFor({ state: 'hidden' })
    const schedule = page.locator('.rule-schedule')
    const trigger = page.locator('dialog select')
    await page.locator('.rule-list button').filter({ hasText: '定时检查' }).press('Enter')
    await schedule.getByText('跟随代码', { exact: true }).waitFor()
    await schedule.getByText('每 15 分钟', { exact: true }).waitFor()
    await schedule.getByText(/下次运行/).waitFor()
    await screenshot('automation-default')
    await button('停用自动触发').press('Enter')
    await schedule.getByText('个人设置', { exact: true }).waitFor()
    await schedule.getByText('仅手动', { exact: true }).waitFor()
    assert(await button('设置触发方式').evaluate((el) => el === document.activeElement))
    await page.keyboard.press('Enter')
    assert.equal(await trigger.inputValue(), 'manual')
    await trigger.selectOption('default')
    // A lost response must leave the draft intact and require a read before another write.
    const api = '**/api/assistant/automation'
    let failures = 0
    await page.route(api, (route) => {
      if (route.request().postDataJSON().type !== 'resetSchedule') return route.continue()
      failures++
      return route.fulfill({ status: 503, json: { code: 'AUTOMATION_UNAVAILABLE' } })
    })
    await button('保存').click()
    const formAlert = page.locator('dialog [role=alert]')
    await formAlert.waitFor()
    assert.equal(await trigger.inputValue(), 'default')
    assert(await button('保存').isDisabled())
    await page.unroute(api)
    await page.locator('dialog').getByRole('button', { name: '重新加载' }).click()
    await formAlert.waitFor({ state: 'hidden' })
    assert.equal(failures, 1)
    await button('保存').click()
    await schedule.getByText('跟随代码', { exact: true }).waitFor()
    await button('设置触发方式').click()
    assert.equal(await trigger.inputValue(), 'default')
    assert(await button('保存').isDisabled())
    await page.keyboard.press('Escape')
    const release = page.locator('.rule-list button').filter({ hasText: '工单发布演练' })
    await release.press('Enter')
    await button('设置触发方式').click()
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'hidden' })
    await button('设置触发方式').click()
    await page.locator('dialog select').selectOption('interval')
    await page.locator('dialog input').fill('0')
    await button('保存').click()
    assert(await page.locator('dialog input:invalid').isVisible())
    await page.locator('dialog select').selectOption('event')
    await button('保存').click()
    await page.locator('.rule-schedule').filter({ hasText: 'RELEASE_READY' }).waitFor()
    await button('运行示例').click()
    await page.locator('.run-wait').waitFor({ timeout: 18000 })
    await page.getByText('等待中', { exact: true }).waitFor()
    await screenshot('automation-wait')
    await page.locator('.activity-run').filter({ hasText: '已发送' }).waitFor({ timeout: 25000 })
    assert.equal(calls, 0)
    await screenshot('automation-page')
    await button('诊断日志').click()
    assert.match(await page.getByLabel('筛选日志').inputValue(), /^[a-f0-9-]{36}$/)
    await page.keyboard.press('Escape')
    await button('设置').click()
    await button('用量').click()
    await page.locator('.daily-number').filter({ hasText: '1,280' }).waitFor()
    await page.getByText('12.5', { exact: true }).first().waitFor()
    await screenshot('usage-page')
    await button('按来源').click()
    await page.locator('.daily-item').filter({ hasText: 'executor' }).waitFor()
    await button('前一天').click()
    await page.locator('.activity-empty').waitFor()
    await button('今天').click()
    await page.locator('.daily-number').waitFor()
    await button('切换到英文').click()
    await button('Dark mode').click()
    for (const width of [1360, 1101, 1000, 972, 800, 741, 740, 390, 320]) await fit(width)
    await screenshot('usage-narrow')
    await button('Automation').click()
    await page.getByRole('combobox', { name: 'Choose a flow' }).selectOption('sample_event')
    await schedule.getByText('sample · CHECK_READY').waitFor()
    await fit(320)
    await button('Disable trigger').click()
    await schedule.getByText('Disabled', { exact: true }).waitFor()
    await fit(320)
    await screenshot('automation-paused')
    await button('Edit trigger').click()
    assert.deepEqual(
      await trigger.locator('option').evaluateAll((opts) => opts.map((o) => o.getAttribute('value'))),
      ['default', 'manual', 'event']
    )
    await trigger.selectOption('default')
    await page.locator('dialog code').filter({ hasText: 'CHECK_READY' }).waitFor()
    await button('Save').click()
    await schedule.getByText('Follow code', { exact: true }).waitFor()
    await button('Manage collection rules').click()
    const search = page.getByLabel('Search flows, sources or groups')
    await search.fill('room_63')
    assert.equal(await page.locator('.collection-card').count(), 1)
    await button('Edit groups').click()
    const findGroup = page.getByLabel('Search group names or aliases')
    await findGroup.fill('room_63')
    assert.equal(await page.getByRole('checkbox').count(), 1)
    await page.getByRole('checkbox').check()
    await findGroup.clear()
    assert.equal(await page.getByRole('checkbox').count(), 64)
    await fit(320)
    await button('Save').click()
    await page.locator('.collection-scope li[data-allowed=true]').filter({ hasText: 'Room 63' }).waitFor()
    await search.clear()
    assert.equal(await page.locator('.collection-card').count(), 2)
    await page
      .locator('.collection-card')
      .filter({ hasText: 'Event check' })
      .getByRole('button', { name: 'View flow' })
      .click()
    await schedule.getByText('sample · CHECK_READY').waitFor()
    await page.getByRole('combobox', { name: 'Choose a flow' }).selectOption('demo_release')
    for (const width of [320, 390, 740, 1000, 1320]) await fit(width)
    await screenshot('automation-dark')
    await button('Ask AI').click()
    assert.equal(calls, 0)
    await button('Send to AI Chat').click()
    await page.getByText('模拟流水线已结束。', { exact: true }).waitFor()
    assert.equal(calls, 1)
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '未提交的草稿')
    await button('Automation').click()
    await page.locator('.rule-list button').filter({ hasText: 'Sample diagnostic' }).click()
    await button('Try demo').click()
    await page.locator('.activity-run').waitFor()
    await button('Diagnostics').click()
    await page.getByText('DEMO_SLOW_LOOKUP', { exact: true }).first().waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.rule-list button').filter({ hasText: 'Test review' }).click()
    await button('Run now').click()
    await page.locator('dialog').getByRole('button', { name: 'Run now' }).click()
    await page.getByText('Test target', { exact: true }).waitFor()
    assert.equal(writes, 0)
    await button('Reject').click()
    await page.locator('.run-review').waitFor({ state: 'hidden' })
    await page.locator('.activity-run .badge.rejected').waitFor()
    assert.equal(writes, 0)
    await button('Run now').click()
    await page.locator('dialog').getByRole('button', { name: 'Run now' }).click()
    await button('Approve').click()
    await page.locator('.activity-run .badge.completed').waitFor()
    assert.equal(writes, 1)
    assert.deepEqual(errors, [])
    console.log(
      'Activity UI passed · rehearsal, trigger, usage, log, language, keyboard, dark theme, narrow window, read-only AI'
    )
  } finally {
    await browser.close()
    await service.close()
    rmSync(home, { recursive: true, force: true })
  }
}
void smoke()
