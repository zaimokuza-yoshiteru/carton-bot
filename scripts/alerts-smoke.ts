import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright-core'
import { createReporter } from '../integrations/client'
import { root } from './release'

async function until(check: () => Promise<boolean>, what: string) {
  const deadline = Date.now() + 8000
  while (!(await check())) {
    if (Date.now() >= deadline) assert.fail(what)
    await delay(40)
  }
}

async function capture(page: Page, name: string) {
  if (!process.env.CARTON_CAPTURE_ALERTS) return
  await page.waitForTimeout(280)
  await page.screenshot({
    path: join(root, 'build', name + '.png'),
    animations: 'disabled',
    omitBackground: true
  })
}

export async function checkAlerts(desktop: ElectronApplication, page: Page, home: string) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const reporter = createReporter('sample', {
    home: join(home, '.carton-bot'),
    port: new URL(page.url()).port
  })
  const center = page.locator('.alert-center')
  const bannerCount = () => desktop.evaluate(() => Number(Reflect.get(globalThis, 'sentAlerts')))
  await button('桌面提醒').click()
  await center.waitFor()
  if (process.env.CARTON_NATIVE_TEST === '1') {
    // Opt-in only. CI never sends notifications to the OS.
    await center.locator('[data-test-level=info]').click()
    await center.locator('.alert-rows button').waitFor()
    await page.waitForTimeout(1500)
    console.log(
      'Native notification API:',
      await page.evaluate(async () => (await window.cartonDesktop!.snapshot()).delivery)
    )
  }
  await desktop.evaluate(({ Notification }) => {
    Reflect.set(globalThis, 'sentAlerts', 0)
    Notification.prototype.show = function () {
      Reflect.set(globalThis, 'sentAlerts', 1 + Number(Reflect.get(globalThis, 'sentAlerts')))
      Reflect.set(globalThis, 'latestAlert', this)
    }
  })
  await center.locator('[data-test-level=success]').click()
  await center.locator('.alert-rows button[data-kind=success]').waitFor()
  const supported = await page.evaluate(async () => (await window.cartonDesktop!.snapshot()).supported)
  assert.equal(await bannerCount(), supported ? 1 : 0)
  if (supported) {
    await desktop.evaluate(() =>
      Reflect.get(globalThis, 'latestAlert').emit('failed', {}, 'UNErrorDomain error 1.')
    )
    await center.locator('[role=status][data-error=true]').waitFor()
    const delivery = await page.evaluate(async () => (await window.cartonDesktop!.snapshot()).delivery)
    assert.equal(delivery, process.platform === 'darwin' ? 'notAllowed' : 'failed')
  }
  await center.getByRole('switch', { name: '任务提醒' }).click()
  await center.getByRole('switch', { name: '任务提醒', checked: false }).waitFor()
  await center.getByRole('switch', { name: '任务提醒' }).click()
  await center.getByRole('switch', { name: '任务提醒', checked: true }).waitFor()
  await capture(page, 'desktop-alerts')
  const next = desktop.waitForEvent('window', { timeout: 12000 })
  await center.locator('.alert-launch').click()
  const pet = await next
  pet.setDefaultTimeout(9000)
  await pet.locator('.pet-face').waitFor()
  assert.equal(
    await pet.evaluate(
      () => sessionStorage.getItem('carton.access') || 'carton' in window || 'require' in window
    ),
    false
  )
  assert.equal(
    await desktop.evaluate(({ BrowserWindow }) => {
      const all = BrowserWindow.getAllWindows()
      return (
        all.length === 2 &&
        all.filter((win) => win.isVisible() && win.isAlwaysOnTop() && !win.isResizable()).length === 1
      )
    }),
    true
  )
  const trace = 'sample_trace'
  const { taskId } = await reporter.step(trace, 1, 'sample.check', 'running', 'CHECK_STARTED')
  await pet.locator('.pet-bubble[data-level=info]').waitFor()
  assert.match(await pet.locator('.pet-bubble').innerText(), /任务已触发/)
  await reporter.usage(trace, { inputTokens: 1024, outputTokens: 256, acu: 0.25 })
  await reporter.report({
    kind: 'step',
    traceId: trace,
    seq: 2,
    op: 'sample.check',
    status: 'completed',
    code: 'CHECK_DONE',
    count: 3
  })
  const success = pet.locator('.pet-bubble[data-level=success]')
  await success.waitFor()
  assert.match(await success.innerText(), /3 项/)
  assert.match(await success.innerText(), /1,280 tokens · 0.25 ACU/)
  await capture(pet, 'desktop-companion')
  await pet.locator('.pet-face').click()
  await pet.locator('.pet-menu').waitFor()
  await capture(pet, 'desktop-recent')
  await pet.locator('.pet-snooze').click()
  await pet.getByRole('button', { name: '恢复提醒' }).waitFor()
  await reporter.notify(trace, 'info', 'EXAMPLE_NOTICE')
  assert.equal(await pet.evaluate(async () => (await window.cartonDesktop!.snapshot()).bubble), undefined)
  await pet.locator('.pet-snooze').click()
  await pet.getByRole('button', { name: '暂停 15 分钟' }).waitFor()
  await pet.locator('[data-test-level=failure]').click()
  await pet.locator('.pet-bubble[data-level=failure]').waitFor()
  await pet.locator('.pet-dismiss').click()
  await pet.locator('.pet-bubble').waitFor({ state: 'hidden' })
  await reporter.notify(trace, 'success', 'FILES_READY', { count: 3 })
  await pet.getByText(/文件就绪/).waitFor()
  assert.equal(await bannerCount(), supported ? 1 : 0)
  await pet.locator('.pet-message').click()
  await page.locator('.tasklist [aria-pressed=true][data-task="' + taskId + '"]').waitFor()
  await page.locator('.task-usage').getByText('已上报用量').waitFor()
  assert.match(
    await page.locator('.task-usage').innerText(),
    /1,280 tokens · 输入 1,024 · 输出 256 · 0.25 ACU/
  )
  await capture(page, 'desktop-usage')
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
  if (supported) {
    await reporter.notify(trace, 'failure', 'CHECK_FAILED')
    await page.getByRole('button', { name: '取消选择', exact: true }).click()
    await until(
      async () => (await bannerCount()) >= 2,
      'Expected task failure to reach the system notification channel'
    )
    assert.equal(await page.evaluate(async () => (await window.cartonDesktop!.snapshot()).delivery), 'sent')
    assert.match(await desktop.evaluate(() => Reflect.get(globalThis, 'latestAlert').body), /CHECK_FAILED/)
    assert.equal(await bannerCount(), 2)
    await desktop.evaluate(() => Reflect.get(globalThis, 'latestAlert').emit('click'))
    await page.locator('.tasklist [aria-pressed=true]').waitFor()
  }
  console.log('Pet window, notification routing, mute, task usage, history and return passed')
}
