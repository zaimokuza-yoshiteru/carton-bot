import assert from 'node:assert/strict'
import type { Locator, Page } from 'playwright-core'

function appearance(target: Locator) {
  return target.evaluate((el) => {
    const style = getComputedStyle(el)
    return { fill: style.backgroundColor, color: style.color, tint: style.backgroundImage }
  })
}

// Selection, hover and press must stay independently visible on the same button.
async function checkSelection(page: Page, selector: string) {
  const selected = page.locator(selector).first()
  await page.mouse.move(0, 0)
  const idle = await appearance(selected)
  await selected.hover()
  const hover = await appearance(selected)
  assert.deepEqual({ ...hover, tint: idle.tint }, idle, selector)
  assert.notEqual(hover.tint, idle.tint, selector)
  await page.mouse.down()
  try {
    const pressed = await appearance(selected)
    assert.notEqual(pressed.tint, hover.tint, selector)
    assert.equal(pressed.fill, idle.fill, selector)
  } finally {
    await page.mouse.move(0, 0)
    await page.mouse.up()
  }
}

// Navigation buttons fill the bar, but their keyboard marker must not touch the active underline.
export async function checkMenuFocus(page: Page) {
  const history = page.locator('#nav-history')
  await page.locator('#nav-automation').click()
  await page.keyboard.press('Tab')
  await page.locator('#nav-history:focus-visible').waitFor()
  const marker = await history.evaluate((el) => {
    const ring = getComputedStyle(el, '::before')
    return {
      outer: getComputedStyle(el).outlineStyle,
      line: ring.outlineStyle,
      gap: (el.clientHeight - Number.parseFloat(ring.height)) / 2
    }
  })
  assert.equal(marker.outer, 'none')
  assert.equal(marker.line, 'solid')
  assert.ok(marker.gap > 3)
  await page.keyboard.press('Space')
  await page.locator('#page-start:focus').waitFor()
  assert.equal(await history.evaluate((el) => getComputedStyle(el, '::before').outlineStyle), 'none')
  await page.locator('.settings-open').press('Enter')
  await page.locator('#nav-preferences:focus-visible').waitFor()
  await page.keyboard.press('Tab')
  await page.locator('#nav-collection:focus-visible').waitFor()
  await page.keyboard.press('Tab')
  await page.locator('#nav-tools:focus-visible').waitFor()
  await page.keyboard.press('Space')
  await page.locator('.matrix h1:focus').waitFor()
  await page.keyboard.press('Tab')
  await page.locator('.matrix .configure:focus-visible').waitFor()
}

// Use the isolated demo already opened by records-smoke. Leave it on the light workspace.
export async function checkInteractionStates(page: Page) {
  const settings = page.locator('.settings-open')
  const theme = page.locator('.theme-toggle')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const focusColor = async () => {
    await theme.focus()
    await page.keyboard.press('Tab')
    await page.locator('.settings-open:focus-visible').waitFor()
    return settings.evaluate((el) => {
      const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(el)
      return { outlineStyle, outlineWidth, outlineColor }
    })
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const paper = await focusColor()
  assert.equal(paper.outlineWidth, '2px')
  assert.equal(paper.outlineStyle, 'solid')
  await checkSelection(page, '.mapbar .switch button[aria-pressed=true]')
  await settings.click()
  await button('工具管理').click()
  assert.equal(await page.locator('nav button:focus-visible').count(), 0)
  await checkMenuFocus(page)
  await button('工作台').click()
  await theme.click()
  const dark = await focusColor()
  assert.notEqual(dark.outlineColor, paper.outlineColor)
  await checkSelection(page, '.mapbar .switch button[aria-pressed=true]')
  await settings.click()
  await button('工具管理').press('Enter')
  await checkSelection(page, '.matrix-filters [aria-pressed=true]')
  await page.locator('.matrix .cell').first().click()
  await checkSelection(page, '.crew-tabs button[aria-pressed=true]')
  await checkSelection(page, '.tree button[aria-pressed=true]')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await settings.press('Enter')
  await checkSelection(page, '.diagnostic-views button[aria-pressed=true]')
  await page.locator('.clear-log').press('Enter')
  await page.locator('.clear-prompt button:first-of-type:focus').waitFor()
  const refresh = page.locator('.refresh-log')
  assert.ok(await refresh.isDisabled())
  const idle = await appearance(refresh)
  await refresh.hover()
  assert.deepEqual(await appearance(refresh), idle)
  await page.keyboard.press('Escape')
  await page.locator('.clear-log:focus-visible').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.settings-open:focus-visible').waitFor()
  await page.emulateMedia({ forcedColors: 'active' })
  const forced = await focusColor()
  assert.equal(forced.outlineStyle, 'solid')
  assert.notEqual(forced.outlineColor, dark.outlineColor)
  await checkMenuFocus(page)
  await page.emulateMedia({ forcedColors: 'none' })
  await theme.click()
  assert.equal(await theme.evaluate((el) => getComputedStyle(el).outlineStyle), 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('Button hover, press, disabled, focus return and high contrast checks passed')
}
