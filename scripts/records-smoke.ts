import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { checkInteractionStates, checkMenuFocus } from './interaction-smoke'
import { startDemo, startWorkspace } from '../workspace/start'

async function smoke() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const home = mkdtempSync(join(tmpdir(), 'carton-records-'))
  const secret = 'A synthetic result available only to the owner.'
  const code = 'SAMPLE_TIMEOUT'
  const traceId = randomUUID()
  let requests = 0
  const launch = () =>
    startWorkspace({
      home,
      port: 0,
      config: null,
      template: false,
      model: null,
      plugin: {
        registry: {
          v: 1,
          sources: [{ id: 'sample', name: 'Sample' }],
          tools: [{ id: 'sample', name: 'Sample', role: 'engineering', actions: [['check', 'Check', 4]] }]
        },
        errors: {
          [code]: {
            title: { zh: '等待超时', en: 'Timed out' },
            suggestion: { zh: '检查查询条件。', en: 'Check the query.' }
          }
        },
        diagnostics: {
          async getDetail({ code: result }) {
            requests++
            if (result === code) return { summary: secret }
          }
        }
      }
    })
  let service
  try {
    const page = await browser.newPage({ viewport: { width: 1340, height: 870 } })
    page.setDefaultTimeout(6000)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const sheet = page.locator('.diagnosis-sheet')
    const show = async (name: string) => {
      const overflow = await page
        .locator(
          '.settings-bar,.settings-links,.activity-page,.activity-wrap,.matrix-toolbar,.history-panel,.archive-entry,.diagnosis-sheet,.sheet-content,.daily-item,.diagnostic-body'
        )
        .evaluateAll((els) =>
          els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className)
        )
      assert.deepEqual(overflow, [], name)
      if (process.env.CARTON_CAPTURE_RECORDS)
        await page.screenshot({ path: 'build/records-' + name + '.png', animations: 'disabled' })
    }
    service = await startDemo()
    await page.goto(service.launchUrl)
    await checkInteractionStates(page)
    const nav = page.locator('header nav')
    const visit = async (name: string) => {
      await nav.getByRole('button', { name, exact: true }).press('Enter')
      assert.equal(await nav.locator('[aria-current=page]').innerText(), name)
      assert.equal(await page.locator('dialog[open]').count(), 0)
      await page.locator('#page-start:focus').waitFor()
      await page.waitForFunction((current) => document.title === 'Carton Bot · ' + current, name)
    }
    assert.equal(await nav.getByRole('button').count(), 4)
    for (const name of ['AI 对话', '自动化', '工作台']) await visit(name)
    await button('设置').press('Enter')
    for (const name of ['用量', '工具管理']) {
      await button(name).press('Enter')
      assert.equal(await page.locator('.settings-links [aria-current=page]').innerText(), name)
      await page.locator('#page-start:focus').waitFor()
    }
    await show('tools')
    await page.getByLabel('搜索工具矩阵').fill('demo')
    const tool = page.locator('.matrix .cell').first()
    await tool.press('Enter')
    await page.locator('dialog .desk').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.matrix .cell:focus-visible').waitFor()
    assert.equal(await page.getByLabel('搜索工具矩阵').inputValue(), 'demo')
    await visit('任务历史')
    const imported = page.locator('.archive-entry').filter({ hasText: '已导入' })
    await imported.waitFor()
    await show('demo')
    await page.keyboard.press('Escape')
    assert.equal(await nav.locator('[aria-current=page]').innerText(), '任务历史')
    await imported.locator('.archive-inspect').press('Enter')
    await sheet.getByText(/历史演练中/).waitFor()
    const heading = sheet.locator('h3')
    const outline = () => heading.evaluate((el) => getComputedStyle(el).outlineStyle)
    assert.equal(await outline(), 'none')
    await show('details')
    await page.keyboard.press('Tab')
    await sheet.locator('.sheet-heading button:focus-visible').waitFor()
    await sheet.locator('.sheet-events button').first().click()
    await sheet.getByText(/没有补充说明/).waitFor()
    assert.equal(await outline(), 'none')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.history-panel').count(), 1)
    await imported.locator('.archive-inspect:focus-visible').waitFor()
    await imported.locator('.archive-play').press('Enter')
    await page.locator('.playback').waitFor()
    await page.locator('.trace-id').click()
    await button('查看归档步骤').click()
    await sheet.getByText(/历史演练中/).waitFor()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await button('退出回放').click()
    assert.equal(service.monitor.tasks.size, 0)
    assert.equal(service.monitor.daily().failed, 0)
    await service.close()
    service = await launch()
    const step = { v: 1, source: 'sample', kind: 'step', op: 'sample.check', traceId }
    for (let i = 0; i < 20; i++) {
      service.monitor.accept({
        ...step,
        traceId: randomUUID(),
        eventId: randomUUID(),
        seq: 1,
        status: 'completed',
        code: 'DONE'
      })
    }
    service.monitor.accept({
      ...step,
      eventId: randomUUID(),
      seq: 1,
      status: 'running',
      code: 'LOOKUP_STARTED'
    })
    service.monitor.accept({
      ...step,
      eventId: randomUUID(),
      seq: 2,
      status: 'failed',
      code,
      durationMs: 234,
      usage: { inputTokens: 5, outputTokens: 7 }
    })
    await service.close()
    service = await launch()
    assert.equal(service.monitor.tasks.size, 0)
    await page.goto(service.url)
    await page.locator('.settings-open').click()
    await page.locator('.inspect-row').filter({ hasText: code }).click()
    await sheet.getByText(/本次授权入口/).waitFor()
    assert.equal(requests, 0)
    await page.goto('about:blank')
    await page.goto(service.launchUrl)
    await button('切换到英文').click()
    await button('Dark mode').click()
    await button('History').press('Enter')
    await page.locator('.archive-play').filter({ hasText: 'Timed out' }).waitFor()
    await show('history')
    await button('Next page').click()
    await page.locator('.archive-pager').filter({ hasText: 'Page 2 of 2' }).waitFor()
    assert.equal(await page.locator('.archive-entry').count(), 1)
    await page.locator('.archive-search input[type=search]').fill(code)
    const item = page.locator('.archive-entry').filter({ hasText: 'Timed out' })
    await item.waitFor()
    assert.equal(requests, 0)
    await page.setViewportSize({ width: 320, height: 615 })
    await show('narrow')
    await checkMenuFocus(page)
    await show('tools-narrow')
    await visit('History')
    assert.equal(await page.locator('.archive-search input[type=search]').inputValue(), code)
    await item.locator('.archive-inspect').press('Enter')
    await sheet.getByText(secret).waitFor()
    assert.equal(requests, 1)
    await show('narrow-details')
    await button('View logs').click()
    await page.locator('.log-table').getByText(code, { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Filter logs').inputValue(), traceId)
    await page.locator('.inspect-row').filter({ hasText: code }).press('Enter')
    await sheet.getByText(secret).waitFor()
    await button('Daily usage').click()
    await button('View finished tasks').click()
    await item.waitFor()
    await show('scoped')
    await item.locator('.archive-inspect').click()
    await button('View trace').click()
    await page.locator('.playback').waitFor()
    assert.equal(service.monitor.daily().failed, 1)
    assert.equal(service.monitor.daily().usage.totalTokens, 12)
    assert.deepEqual(errors, [])
    console.log(
      'Archive replay, authorized detail, filtered logs, usage and history after restart, keyboard and narrow dark view passed'
    )
  } finally {
    await browser.close()
    await service?.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  }
}
void smoke()
