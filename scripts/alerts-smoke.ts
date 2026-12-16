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
  // Hover must not turn an enabled switch back into a neutral one in dark mode.
  const notifications = center.getByRole('switch', { name: '任务提醒' })
  const switchColor = () =>
    notifications.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished))
      return getComputedStyle(el).backgroundColor
    })
  const enabled = await switchColor()
  await notifications.hover()
  assert.equal(await switchColor(), enabled)
  await notifications.click()
  await center.getByRole('switch', { name: '任务提醒', checked: false }).waitFor()
  await center.getByRole('switch', { name: '任务提醒' }).click()
  await center.getByRole('switch', { name: '任务提醒', checked: true }).waitFor()
  for (const name of ['靠边吸附', '靠边自动收起', '每日摘要']) {
    const initial = name === '靠边自动收起'
    await center.getByRole('switch', { name, checked: initial }).click()
    await center.getByRole('switch', { name, checked: !initial }).waitFor()
    if (name === '每日摘要') {
      const time = center.getByLabel('每日提醒时间')
      await time.fill('23:59')
      await page.waitForFunction(async () => (await window.cartonDesktop!.snapshot()).daily?.time === '23:59')
    }
    await center.getByRole('switch', { name, checked: !initial }).click()
    await center.getByRole('switch', { name, checked: initial }).waitFor()
  }
  await center.locator('.alert-preview').click()
  await center.locator('.alert-report').waitFor()
  assert.equal(await bannerCount(), supported ? 1 : 0)
  await capture(page, 'desktop-alerts')
  await center.locator('.alert-report').click()
  await page.locator('.daily-details').waitFor()
  await button('工作台').click()
  await button('桌面提醒').click()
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
  await pet.locator('.pet-menu').getByRole('button', { name: '返回工作台', exact: true }).waitFor()
  await capture(pet, 'desktop-recent')
  await pet.locator('.pet-summary').click()
  const costs = pet.locator('.pet-bubble[data-template=summary] .pet-cost')
  await costs.waitFor()
  assert.match(await costs.innerText(), /1,280 tokens · 0.25 ACU/)
  await capture(pet, 'desktop-summary')
  await pet.locator('.pet-dismiss').click()
  await pet.locator('.pet-face').click()
  await pet.locator('.pet-snooze').click()
  await pet.getByRole('button', { name: '恢复提醒' }).waitFor()
  await reporter.notify(trace, 'info', 'CONFIRM_REQUIRED')
  assert.equal(await pet.evaluate(async () => (await window.cartonDesktop!.snapshot()).bubble), undefined)
  assert.equal(await pet.evaluate(async () => (await window.cartonDesktop!.snapshot()).pending.length), 0)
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
  await button('AI 对话').click()
  await page.locator('.settings-open').click()
  await page.getByRole('switch', { name: '操作审批', checked: false }).click()
  await page.getByRole('switch', { name: '操作审批', checked: true }).waitFor()
  await page.keyboard.press('Escape')
  const input = page.getByLabel('输入消息')
  await input.fill('/mark {"item":"web"}')
  await input.press('Enter')
  await page.locator('.approval').waitFor()
  await page.locator('.alert-badge').waitFor()
  await button('工作台').click()
  if (process.platform === 'darwin') {
    // Keep the native subscription. Capture this pet's callback so the test can
    // simulate a Space transition without switching the user's real desktop.
    await desktop.evaluate(({ systemPreferences }) => {
      const subscribe = systemPreferences.subscribeWorkspaceNotification
      systemPreferences.subscribeWorkspaceNotification = function (name, callback) {
        if (name === 'NSWorkspaceActiveSpaceDidChangeNotification') {
          Reflect.set(globalThis, 'switchPetSpace', callback)
          systemPreferences.subscribeWorkspaceNotification = subscribe
        }
        return subscribe.call(this, name, callback)
      }
    })
  }
  const companion = desktop.waitForEvent('window', { timeout: 12000 })
  await page.locator('.pet-open').click()
  const reviewer = await companion
  reviewer.setDefaultTimeout(9000)
  await reviewer.locator('.pet-pending').waitFor()
  if (process.platform === 'darwin') {
    await reviewer.waitForFunction(async () => (await window.cartonDesktop!.snapshot()).pet)
    const shift = await desktop.evaluate(({ BrowserWindow, screen }) => {
      const pet = BrowserWindow.getAllWindows().find((win) => win.isAlwaysOnTop())!
      const start = pet.getBounds()
      const display = screen.getDisplayMatching(start)
      const nearest = screen.getDisplayNearestPoint
      const cursor = screen.getCursorScreenPoint
      // Inset the target within the real screen, keeping the test window visible.
      const workArea = { ...display.workArea, width: display.workArea.width - 100 }
      const destination = { ...display, id: display.id + 1, workArea }
      let changed = false
      try {
        screen.getCursorScreenPoint = () => {
          changed = true
          return { x: workArea.x, y: workArea.y }
        }
        screen.getDisplayNearestPoint = () => (changed ? destination : display)
        Reflect.get(globalThis, 'switchPetSpace')()
        return pet.getBounds().x - start.x
      } finally {
        screen.getCursorScreenPoint = cursor
        screen.getDisplayNearestPoint = nearest
        Reflect.deleteProperty(globalThis, 'switchPetSpace')
      }
    })
    assert.equal(shift, -100, 'Pet must follow the Space change to a narrower screen')
  }
  const session = await page.evaluate(() => sessionStorage.getItem('carton.session'))
  assert.ok(session)
  const snapshot = await reviewer.evaluate(async () => JSON.stringify(await window.cartonDesktop!.snapshot()))
  assert.ok(!snapshot.includes(session))
  assert.doesNotMatch(snapshot, /仅修改|项目 · web/)
  if (await reviewer.locator('.pet-decision').isVisible()) {
    await capture(reviewer, 'desktop-review')
    await reviewer.getByRole('button', { name: '稍后处理' }).click()
    await reviewer.locator('.pet-pending').waitFor()
  }
  await reviewer.locator('.pet-face').click()
  await reviewer.locator('.pet-history [data-template=approval]').click()
  await page.locator('.approval').waitFor()
  await button('拒绝').click()
  await page
    .locator('.reply')
    .getByText(/已拒绝/)
    .waitFor()
  await page.locator('.alert-badge').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(async () => (await window.cartonDesktop!.snapshot()).pending.length), 0)
  console.log('Summary preview, trusted approval navigation and rejection passed')
}
