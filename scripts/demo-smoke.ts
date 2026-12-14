import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { startDemo } from '../workspace/start'
import { createTrigger } from '../integrations/trigger'
import { dirname } from 'node:path'

async function smoke() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const app = await startDemo()
    try {
      const page = await browser.newPage({ viewport: { width: 1360, height: 858 } })
      page.setDefaultTimeout(15_000)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const choose = (name: string) =>
        page.locator('.rule-list button').filter({ hasText: name }).press('Enter')
      async function capture(name: string) {
        if (!process.env.CARTON_CAPTURE_DEMO) return
        await page.mouse.move(2, 2)
        await page.evaluate(async () => {
          await document.fonts.ready
        })
        await page.screenshot({ path: 'build/demo-' + name + '.png', animations: 'disabled' })
      }
      async function fit(width: number) {
        await page.setViewportSize({ width, height: 820 })
        const overflow = await page
          .locator('header,.activity-wrap,.flow-guide,.rule-list,.activity-card,.demo-banner')
          .evaluateAll((items) =>
            items.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className)
          )
        assert.deepEqual(overflow, [], 'Overflow at ' + width + ' in ' + overflow.join(', '))
      }
      await page.goto(app.launchUrl)
      await page.locator('nav button.active').filter({ hasText: '工作台' }).waitFor()
      await page.locator('.demo-banner button').waitFor()
      await capture('start')
      await button('体验示例流程').press('Enter')
      await page.locator('.flow-guide').filter({ hasText: 'DEMO-17' }).waitFor()
      assert.equal(await page.locator('.rule-list em').count(), 4)
      await button('运行示例').press('Enter')
      await page.locator('.activity-run .badge.completed').waitFor()
      assert.equal(await page.locator('.run-path li').count(), 5)
      assert.match(await page.locator('.activity-run').innerText(), /模拟回执.*已发送/)
      await capture('recovery')
      await button('查看轨迹').click()
      await page.locator('.track.chosen.completed').waitFor()
      await page.locator('.tasklist .chosen').filter({ hasText: 'Teams 恢复确认' }).waitFor()
      await capture('trace')
      await page.keyboard.press('Escape')
      await page.locator('.track.chosen').waitFor({ state: 'hidden' })
      await button('自动化').click()
      await choose('Outlook')
      await button('运行示例').click()
      await page.locator('.activity-run .badge.blocked').waitFor()
      assert.match(await page.locator('.activity-run').innerText(), /VERIFY_FAILED/)
      await capture('blocked')
      await button('诊断日志').press('Enter')
      assert.match(await page.getByLabel('筛选日志').inputValue(), /^[a-f0-9-]{36}$/)
      await page.locator('.log-table').getByText('DEMO_ROLLOUT_STALLED', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await button('切换到英文').click()
      await button('Dark mode').click()
      for (const width of [1360, 1000, 740, 390, 320]) await fit(width)
      await fit(390)
      await capture('narrow')
      await fit(1360)
      await capture('dark')
      await choose('Release rehearsal')
      await button('Edit trigger').click()
      await page.locator('dialog select').selectOption('event')
      await button('Save').click()
      await page.locator('.rule-schedule').filter({ hasText: 'RELEASE_READY' }).waitFor()
      const trigger = createTrigger('demo_tracker', {
        port: new URL(app.url).port,
        home: dirname(app.monitor.journal.directory)
      })
      const first = await trigger.send('RELEASE_READY', 'demo-42')
      const retry = await trigger.send('RELEASE_READY', 'demo-42')
      assert.equal(first.duplicate, false)
      assert.equal(retry.duplicate, true)
      assert.equal(first.traceId, retry.traceId)
      await page.locator('.activity-run .badge.completed').waitFor({ timeout: 25_000 })
      assert.equal(await page.locator('.activity-run').count(), 1)
      assert.match(await page.locator('.activity-run').innerText(), /0.25 ACU/)
      await button('Switch to Chinese').click()
      await button('浅色模式').click()
      await capture('release')
      assert.deepEqual(errors, [])
      console.log(
        'Independent demo · successful thread, blocked email, trace, logs, trigger replay, keyboard, narrow & dark'
      )
    } finally {
      await app.close()
    }
  } finally {
    await browser.close()
  }
}
void smoke()
