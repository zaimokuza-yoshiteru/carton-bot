import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from 'playwright-core'
import { createReporter } from '../integrations/client'
import { start } from '../local/server'

export async function checkToolkits(browser: Browser) {
  const home = mkdtempSync(join(tmpdir(), 'carton-toolkit-'))
  const config = join(home, 'registry.json')
  const tools = ['chat', 'mail', 'alerts', 'digest'].map((id, index) => ({
    id,
    name: id,
    role: 'inbox',
    group: index < 2 ? '会话' : '订阅',
    display: { en: { group: index < 2 ? 'Chats' : 'Feeds' } },
    actions:
      id === 'chat'
        ? [
            ['read', '读取', 0],
            ['reply', '回复', 6, { role: 'feedback' }]
          ]
        : [['read', '读取', 0]]
  }))
  writeFileSync(config, JSON.stringify({ v: 1, sources: [{ id: 'sample', name: 'Sample' }], tools }))
  const service = await start({ home, config, template: false, port: 0 })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const stack = page.locator('.kit-stack[data-role="inbox"] .station-target')
  const popup = page.locator('.kit-pop')
  const kits = page.locator('.drawing .kit-node[data-role="inbox"]')
  const reply = page.locator('.drawing .kit-node[data-role="feedback"] [data-tool="chat@feedback"]')
  try {
    const reporter = createReporter('sample', { home, port: new URL(service.url).port })
    await reporter.step('sample_reply', 1, 'chat.reply', 'running', 'REPLY_STARTED')
    await page.goto(service.url)
    assert.equal(await button('堆叠').getAttribute('aria-pressed'), 'true')
    await stack.press('Enter')
    assert.match(await popup.innerText(), /会话/)
    assert.match(await popup.innerText(), /订阅/)
    await page.keyboard.press('Escape')
    assert.ok(await stack.evaluate((element) => document.activeElement === element))
    await stack.press('Space')
    await popup.locator('[data-tool="digest"]').click()
    await page.locator('.spec').getByText('digest.read', { exact: true }).waitFor()
    const folder = page.locator('.tree summary').first()
    await folder.press('Space')
    assert.equal(await folder.evaluate((el) => getComputedStyle(el).outlineStyle), 'solid')
    await page.keyboard.press('Escape')

    await page.locator('.tasklist button').click()
    await button('全展开').click()
    await reply.waitFor()
    assert.equal(await kits.count(), 2)
    const members = await kits.evaluateAll((nodes) =>
      nodes
        .map((node) =>
          Array.from(node.querySelectorAll('[data-tool]'), (el) => el.getAttribute('data-tool')).sort()
        )
        .sort()
    )
    assert.deepEqual(members, [
      ['alerts', 'digest'],
      ['chat', 'mail']
    ])
    assert.equal(await page.locator('.tasklist button[aria-pressed=true]').count(), 1)
    await reply.locator('.station-target').click()
    await page.locator('.spec').getByText('chat.reply', { exact: true }).waitFor()
    assert.deepEqual(await page.locator('.spec .capability p').allTextContents(), ['chat.reply'])
    await page.keyboard.press('Escape')
    await button('搜索工具包或工具').click()
    assert.match(await popup.locator('.kit-pop-title').innerText(), /4 个工具/)
    await popup.locator('input').fill('digest')
    await popup.locator('[data-tool=digest]').click()
    assert.equal(await page.locator('.drawing [data-tool=digest] .station-target:focus').count(), 1)
    await button('居中画布').click()
    await button('定位任务').click()
    assert.equal(await reply.locator('.station-target:focus').count(), 1)
    await button('放大画布').click()
    await page.locator('.network.enlarged').waitFor()
    await button('搜索工具包或工具').click()
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.network.enlarged').count(), 1)
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
    await page.keyboard.press('Escape')
    await page.locator('.network.enlarged').waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.tasklist button[aria-pressed=true]').count(), 1)

    const box = kits.first().locator('.kit-bg')
    const before = (await box.boundingBox())!
    await page.mouse.move(before.x + 14, before.y + 10)
    await page.mouse.down()
    await page.mouse.move(before.x + 32, before.y + 23, { steps: 5 })
    await page.mouse.up()
    const moved = (await box.boundingBox())!
    assert.ok(moved.x > before.x + 10)
    await button('堆叠').click()
    await button('全展开').click()
    assert.ok(Math.abs((await box.boundingBox())!.x - moved.x) < 1)
    const transform = () => kits.first().evaluate((el) => el.parentElement!.getAttribute('transform'))
    const dragged = await transform()
    await button('深色模式').click()
    await button('切换到英文').click()
    await button('Expand all').waitFor()
    await page.reload()
    assert.equal(await button('Expand all').getAttribute('aria-pressed'), 'true')
    const titles = (await kits.locator('.kit-title').allTextContents()).join(' ')
    assert.match(titles, /Chats/)
    assert.match(titles, /Feeds/)
    assert.equal(await transform(), dragged)
    await button('Reset node positions').click()
    assert.notEqual(await transform(), dragged)
    await button('Search toolkits and tools').click()
    await popup.locator('input').fill('Feeds')
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('.drawing [data-tool=alerts] .station-target:focus').count(), 1)

    await page.setViewportSize({ width: 360, height: 760 })
    await button('Stack').click()
    await stack.click()
    await popup.locator('[data-tool="alerts"]').waitFor()
    assert.ok(
      await popup.evaluate((el) => {
        const { left, right } = el.getBoundingClientRect()
        return left >= 0 && right <= window.innerWidth
      })
    )
    await page.keyboard.press('Escape')
    await popup.waitFor({ state: 'hidden' })
    await button('Expand all').click()
    await reply.waitFor()
    assert.equal(await kits.count(), 2)
    const avatar = button('Switch avatar')
    await avatar.press('Enter')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Escape')
    assert.ok(await avatar.evaluate((element) => document.activeElement === element))

    // Even on a zoomed, narrow canvas, Tab should reveal the next station.
    for (let i = 0; i < 6; i++) await button('Zoom in').click()
    await avatar.focus()
    await page.keyboard.press('Tab')
    const firstStation = page.locator('.drawing .station-target:focus')
    await firstStation.waitFor()
    const ring = firstStation.locator('.kit-chip, .worker-tag rect, .tool-label').first()
    await ring.waitFor()
    assert.deepEqual(
      await ring.evaluate((el) => {
        const style = getComputedStyle(el)
        return [style.strokeWidth, style.vectorEffect]
      }),
      ['2.5px', 'non-scaling-stroke']
    )
    assert.ok(
      await firstStation.evaluate((el) => {
        const frame = el.closest('.drawing')!.getBoundingClientRect()
        const { x, y, width, height } = el.getBoundingClientRect()
        return (
          x + width / 2 >= frame.left &&
          x + width / 2 <= frame.right &&
          y + height / 2 >= frame.top &&
          y + height / 2 <= frame.bottom
        )
      })
    )
    await button('Center canvas').click()

    // Opening a multi-task badge must put focus in its list, not behind it.
    await reporter.step('another_reply', 1, 'chat.reply', 'running', 'REPLY_STARTED')
    const badge = reply.locator('.job-tag[aria-expanded]')
    await badge.press('Enter')
    const choices = page.locator('.group-pop > button')
    await choices.first().waitFor()
    assert.equal(await choices.count(), 2)
    assert.ok(await choices.first().evaluate((el) => document.activeElement === el))
    await page.keyboard.press('Space')
    assert.equal(await choices.first().getAttribute('aria-pressed'), 'true')
    await page.keyboard.press('Escape')
    assert.ok(await badge.evaluate((el) => document.activeElement === el))
    assert.equal(await page.locator('.tasklist button[aria-pressed=true]').count(), 1)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
    await service.close()
    rmSync(home, { recursive: true, force: true })
  }
}
