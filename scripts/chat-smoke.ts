import { strict as assert } from 'node:assert'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright-core'
import { z } from 'zod'
import { defineFlow, defineTool } from '../executor'
import { root } from '../local/server'
import { startWorkspace, type WorkspaceOptions } from '../workspace/start'

async function serve(options: WorkspaceOptions = {}) {
  const home = mkdtempSync(join(tmpdir(), 'carton-chat-'))
  const config = join(home, 'registry.json')
  writeFileSync(config, JSON.stringify({ v: 1, sources: [], tools: [] }))
  return startWorkspace({ home, config, port: 0, template: false, model: null, ...options })
}

// Render the README from the model-enabled welcome state, using only built-in tools.
async function checkWelcome(browser: Browser) {
  const service = await serve({
    model: async () => assert.fail('Opening the home page must not call a model')
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 776 }, deviceScaleFactor: 2 })
  try {
    await page.goto(service.launchUrl)
    await page.getByText('模型对话', { exact: true }).waitFor({ timeout: 8000 })
    assert.equal(new URL(page.url()).hash, '')
    const logo = page.locator('header .brand-mark')
    await logo.evaluate((img: HTMLImageElement) => img.decode())
    const artwork = readFileSync(join(root, 'src/avatars/assistant.png'), 'base64')
    assert.ok(
      (await logo.getAttribute('src')) === 'data:image/png;base64,' + artwork,
      'Unexpected brand image'
    )
    assert.equal(await page.locator('.chat-welcome > svg .grok-eyes rect').count(), 2)
    assert.equal(await page.locator('.chat-welcome p').innerText(), '告诉我你的目标，执行过程可以随时追踪。')
    assert.equal(await page.locator('.starters button').count(), 3)
    const input = page.getByLabel('输入消息')
    await input.focus()
    assert.equal(await input.getAttribute('placeholder'), '输入你的目标，或选择可用能力…')
    if (process.env.CARTON_CAPTURE_CHAT) {
      await page.evaluate(() => document.fonts.ready.then(() => true))
      await page.screenshot({
        path: join(root, 'docs/chat-home.png'),
        animations: 'disabled',
        caret: 'hide'
      })
    }
  } finally {
    await page.close()
    await service.close()
  }
}

async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  await checkWelcome(browser)
  const desktop = { width: 1440, height: 900 }
  const page = await browser.newPage({ viewport: desktop })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(6000)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const capture = async (name: string) => {
    if (process.env.CARTON_CAPTURE_CHAT) await page.screenshot({ path: join(root, name + '.png') })
  }
  const input = page.getByLabel('输入消息')
  const workspace = await serve()
  try {
    await page.goto(workspace.launchUrl)
    await page.locator('.starters button').first().waitFor()
    assert.equal(new URL(page.url()).hash, '')
    assert.equal(await page.locator('.chat-catalog button').count(), 3)
    await page.locator('header .brand-mark').waitFor()
    assert.ok(await page.locator('.brand-mark').evaluate((el) => (el as HTMLImageElement).naturalWidth > 0))
    assert.equal(await page.locator('.chat-welcome .grok-eyes').count(), 1)
    assert.equal(await page.getByRole('button', { name: '深色模式' }).count(), 1)
    await click('运行工作台巡检')
    await page
      .locator('.reply')
      .getByText(/还没有外部来源/)
      .waitFor()
    await page.locator('.locate').waitFor()
    assert.ok((await page.locator('.chat-steps>div').count()) >= 4)
    await capture('build/chat-response')
    await click('查看日志')
    await page.locator('.log-table').getByText('CHAT_ASK').waitFor()
    assert.equal(await page.getByLabel('筛选日志').inputValue(), [...workspace.monitor.tasks.keys()][0])
    await click('关闭')
    await page.locator('.locate').click()
    await page.locator('.detail .trace-id').waitFor()
    await click('工具管理')
    const directory = await page.locator('dialog').innerText()
    assert.doesNotMatch(directory, /预留工具|Teams|Outlook|Kibana/)
    await click('关闭')
    await click('AI 对话')
    await click('新对话')
    await click('确认清除')
    await page.locator('.chat-welcome').waitFor()
    await click('深色模式')
    await click('工作台')
    await page.locator('.ink .network').waitFor()
    assert.equal(await page.locator('header .theme-toggle').count(), 1)
    await click('AI 对话')
    await page.reload()
    await page.locator('.ink .chat-welcome').waitFor()
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 780 })
      await capture('build/chat-mobile-' + width)
      assert.equal(await page.locator('body').evaluate((el) => el.scrollWidth <= window.innerWidth), true)
      assert.equal(await input.isVisible(), true)
    }
    await click('可用能力')
    await page.locator('.cap-menu button').filter({ hasText: '查看最近失败' }).click()
    assert.equal(await input.inputValue(), '/recent_failures')
    await input.press('Enter')
    await page.locator('.turn-meta').waitFor()
    await click('查看日志')
    await page.locator('.log-table').getByText('CHAT_ASK').waitFor()
    await click('关闭')
    await page.setViewportSize(desktop)
    await page.reload()
    await page.locator('.turn-meta').waitFor()
    assert.equal(workspace.monitor.tasks.size, 2)
  } finally {
    await workspace.close()
  }
  let count = 0
  const write = defineTool({
    name: 'mark',
    title: '标记项目',
    description: '演练确认步骤。',
    level: 'write',
    input: z.strictObject({ item: z.enum(['api', 'web']).describe('项目') }),
    carton: { tool: 'test_project', role: 'engineering', label: '项目标记', action: 'mark', stage: 4 },
    confirm: ({ item }) => ['仅修改本次测试的内存计数。', '项目 · ' + item],
    handler() {
      count++
      return '已标记'
    }
  })
  const controlled = await serve({
    model: undefined,
    plugin: {
      tools: [write],
      levels: ['read', 'write'],
      model: async () => ({ type: 'tool', name: 'mark', args: { item: 'api' } })
    }
  })
  try {
    await page.goto(controlled.launchUrl)
    await page.locator('.chat-catalog button').filter({ hasText: '标记项目' }).click()
    await page.locator('.tool-fields select').selectOption('web')
    await click('填入对话')
    assert.equal(await input.inputValue(), '/mark {"item":"web"}')
    await input.press('Enter')
    await page.locator('.approval').waitFor()
    await page.getByText('项目 · web').waitFor()
    assert.equal(count, 0)
    assert.ok(await input.isDisabled())
    await page.reload()
    await page.locator('.approval').waitFor()
    await capture('build/chat-approve')
    await click('批准')
    await page.getByText('已标记', { exact: true }).waitFor()
    assert.equal(count, 1)
    await input.fill('标记项目')
    await input.press('Enter')
    await click('拒绝')
    await page
      .locator('.reply')
      .getByText(/已拒绝/)
      .waitFor()
    assert.equal(count, 1)
    assert.deepEqual(errors, [])
  } finally {
    await controlled.close()
  }
  let ready = false
  let checks = 0
  const poll = defineTool({
    name: 'check_ready',
    title: '检查准备进度',
    description: '读取模拟状态',
    input: z.strictObject({}),
    level: 'read',
    carton: { tool: 'progress', label: '测试进度', role: 'quality', action: 'check', stage: 1 },
    handler: () => {
      checks++
      return ready ? '准备完毕' : '等待中'
    }
  })
  const flow = defineFlow({
    name: 'wait_for_ready',
    title: '等待就绪',
    description: '等待模拟状态变化',
    input: z.strictObject({}),
    steps: [
      {
        id: 'poll',
        tool: poll.name,
        args: () => ({}),
        wait: { everyMs: 50, timeoutMs: 30000, until: (result) => result === '准备完毕' }
      }
    ]
  })
  const waiting = await serve({ plugin: { tools: [poll], flows: [flow] } })
  try {
    await page.goto(waiting.launchUrl)
    await input.fill('/wait_for_ready')
    await input.press('Enter')
    const progress = page.locator('.chat-steps').getByText(/已检查 [0-9]+ 次/)
    await progress.waitFor()
    assert.equal(await progress.count(), 1)
    ready = true
    await page.locator('.reply').getByText('准备完毕', { exact: true }).waitFor()
    await page
      .locator('.chat-steps')
      .getByText('已检查 ' + checks + ' 次 ·')
      .waitFor()
    await page.locator('.locate').click()
    await page
      .locator('.detail .trace-steps')
      .getByText('已检查 ' + checks + ' 次 ·')
      .waitFor()
    assert.equal(await page.locator('.detail .trace').count(), 5)
    assert.deepEqual(errors, [])
  } finally {
    await waiting.close()
  }
  console.log('对话、日志关联、工具目录、移动布局、插件模型、人工确认与轮询进度通过')
  await browser.close()
}
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
