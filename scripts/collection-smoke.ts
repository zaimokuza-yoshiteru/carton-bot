import assert from 'node:assert/strict'
import { dirname } from 'node:path'
import { chromium } from 'playwright-core'
import { createTrigger } from '../integrations/trigger'
import { startDemo } from '../workspace/start'

// Exercise the UI and a real collector client against one disposable profile.
async function smoke() {
  const app = await startDemo()
  try {
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
      page.setDefaultTimeout(7500)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const trigger = createTrigger('demo_teams', {
        home: dirname(app.monitor.journal.directory),
        port: new URL(app.url).port
      })
      const code = 'MESSAGE_SEEN'
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const ops = page.getByRole('checkbox', { name: /运维群/ })
      const dialog = page.getByRole('dialog')
      async function check(name: string) {
        const overflow = await page
          .locator(
            'header, .settings-bar, .settings-links, .activity-page, .activity-wrap, .collection-card, .modal, .collection-options'
          )
          .evaluateAll((els) =>
            els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className)
          )
        assert.deepEqual(overflow, [], name)
        if (process.env.CARTON_CAPTURE_RECORDS) {
          await page.mouse.move(2, 2)
          await page.screenshot({ path: 'build/collection-' + name + '.png', animations: 'disabled' })
        }
      }
      await page.goto(app.launchUrl)
      await button('设置').press('Enter')
      await button('采集规则').press('Enter')
      await page.getByText('未选择群组', { exact: true }).waitFor()
      assert.deepEqual(await trigger.groups(code), [])
      await button('编辑群组').press('Enter')
      assert.ok(await button('保存').isDisabled())
      await ops.press('Space')
      assert.deepEqual(
        await ops.evaluate((el) => [
          getComputedStyle(el).outlineStyle,
          getComputedStyle(el.parentElement!).outlineStyle
        ]),
        ['solid', 'none']
      )
      await check('editor')
      await page.keyboard.press('Escape')
      await page.locator('.collection-card .primary:focus-visible').waitFor()
      assert.deepEqual(await trigger.groups(code), [])
      await button('编辑群组').click()
      await ops.check()
      await button('保存').click()
      await dialog.waitFor({ state: 'hidden' })
      await page.getByText('规则已生效').waitFor()
      await check('saved')
      assert.deepEqual(await trigger.groups(code), ['ops'])
      await assert.rejects(trigger.send(code, 'ignored', 'design'), /GROUP_NOT_ALLOWED/)
      assert.equal(app.monitor.tasks.size, 0)
      const receipt = await trigger.send(code, 'allowed', 'ops')
      await button('查看流程').click()
      await page.locator('.rule-content h2').filter({ hasText: 'Teams 恢复确认' }).waitFor()
      await page.locator('.activity-run .badge.completed').waitFor()
      assert.ok(app.monitor.tasks.has(receipt.traceId))
      await button('管理采集规则').click()
      await button('编辑群组').click()
      assert.equal(await ops.isChecked(), true)
      await button('全选').click()
      // Another client updated the rule after this dialog was opened.
      await page.route('**/api/assistant/automation', async (route) => {
        if (route.request().postDataJSON().type === 'setGroups') {
          await route.fulfill({ status: 409, json: { code: 'GROUPS_CHANGED' } })
        } else await route.continue()
      })
      await button('保存').click()
      await dialog.getByRole('alert').filter({ hasText: '重新读取' }).waitFor()
      assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 2)
      assert.deepEqual(await trigger.groups(code), ['ops'])
      await page.unroute('**/api/assistant/automation')
      await button('重新读取').click()
      await dialog.waitFor({ state: 'hidden' })
      await button('查看流程').click()
      await button('停用自动触发').click()
      await page.getByText('事件触发已关闭').waitFor()
      await button('管理采集规则').click()
      await page.getByText('事件触发已关闭').waitFor()
      assert.deepEqual(await trigger.groups(code), [])
      await button('切换到英文').click()
      await button('Dark mode').click()
      await page.setViewportSize({ width: 320, height: 568 })
      await check('paused')
      await button('Edit groups').click()
      await check('narrow')
      await button('Clear').click()
      await button('Save').click()
      await dialog.waitFor({ state: 'hidden' })
      await page.getByText('Allowed groups · 0 of 2').waitFor()
      await page.getByText('Event trigger off').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('#nav-automation[aria-current=page]').waitFor()
      assert.deepEqual(errors, [])
      console.log('Collection rules, filtered delivery, conflict, pause and bilingual settings passed')
    } finally {
      await browser.close()
    }
  } finally {
    await app.close()
  }
}
void smoke()
