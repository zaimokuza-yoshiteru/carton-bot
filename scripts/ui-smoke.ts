import { chromium, type Browser } from 'playwright-core'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { root, start } from '../local/server'
import { checkClips } from './clip-smoke'
import { checkToolkits } from './network-smoke'
import { createReporter } from '../integrations/client'

async function checkRoleViews(browser: Browser) {
  const home = mkdtempSync(join(tmpdir(), 'carton-role-views-'))
  const config = join(home, 'registry.json')
  const registry = {
    v: 1,
    sources: [{ id: 'sample', name: 'Sample' }],
    tools: [
      {
        id: 'teams',
        name: 'Teams',
        role: 'inbox',
        actions: [
          ['receive', '收取消息', 0, { display: { en: 'Receive message' } }],
          ['reply', '回复消息', 6, { role: 'feedback', display: { en: 'Reply to message' } }]
        ]
      }
    ]
  }
  writeFileSync(config, JSON.stringify(registry))
  const service = await start({ home, config, template: false, port: 0 })
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  try {
    const reporter = createReporter('sample', { home, port: new URL(service.url).port })
    const trace = 'sample_message'
    await reporter.step(trace, 1, 'teams.receive', 'running', 'MESSAGE_RECEIVED')
    await reporter.step(trace, 2, 'teams.reply', 'completed', 'REPLY_SENT')
    await page.goto(service.url)
    await page.locator('.tasklist button').click()
    const actions = ['teams.receive', 'teams.reply']
    for (const view of [
      { tools: '工具管理', roles: ['消息收发', '反馈归档'], titles: ['收取消息', '回复消息'] },
      { tools: 'Tools', roles: ['Messaging', 'Feedback'], titles: ['Receive message', 'Reply to message'] }
    ]) {
      if (view.tools === 'Tools') await button('切换到英文').click()
      const timeline = page.locator('.timeline .trace-body')
      await timeline.getByText(view.titles[1], { exact: true }).waitFor()
      assert.deepEqual(await timeline.locator('strong').allTextContents(), view.titles)
      assert.deepEqual(
        (await timeline.locator('small').allTextContents()).map((s) => s.replace(/\s+/g, ' ')),
        view.roles.map((role) => role + ' / Teams')
      )
      assert.match(await page.locator('.trace-id').innerText(), /sample_message/)
      for (const [index, role] of view.roles.entries()) {
        if (index === 0) await page.locator('.settings-open').click()
        await button(view.tools).click()
        const matrix = page.locator('.matrix')
        const row = matrix.getByRole('group', { name: role, exact: true })
        await row.locator('.cell').getByText('Teams', { exact: true }).click()
        const detail = page.locator('.spec')
        await detail.getByText(actions[index], { exact: true }).waitFor()
        assert.deepEqual(await detail.locator('.capability p').allTextContents(), [actions[index]])
        assert.deepEqual(await detail.locator('.capability strong').allTextContents(), [view.titles[index]])
        const recent = await detail.locator('.recent').allTextContents()
        assert.equal(recent.length, 1)
        assert.ok(recent[0].includes(view.titles[index]))
        await page.keyboard.press('Escape')
        await page.locator('.matrix .cell:focus-visible').waitFor()
      }
      await page.locator('header nav button').first().click()
    }
    assert.deepEqual(
      service.monitor.tasks.get(trace)?.events.map((event) => event.op),
      actions
    )
    await page.reload()
    await button('Switch to Chinese').waitFor()
    await page.locator('.settings-open').click()
    await button('Tools').click()
    await page.locator('.matrix .configure').click()
    const feedback = page.locator('.group-list button').filter({ hasText: 'Feedback' })
    assert.equal(await feedback.locator('small').innerText(), '1')
    await feedback.click()
    const shared = page.locator('.linked-tool')
    assert.match(await shared.innerText(), /Reply to message/)
    await shared.click()
    assert.match(await page.locator('.group-list [aria-pressed=true]').innerText(), /Messaging/)
    // A hand-edited name may be identical to the default in another language.
    await page.getByLabel('Group name', { exact: true }).fill('消息收发')
    await button('Save changes').click()
    await page.locator('.studio').waitFor({ state: 'hidden' })
    await page.reload()
    await page.locator('.settings-open').click()
    await button('Tools').click()
    await page.locator('.matrix').getByRole('group', { name: '消息收发', exact: true }).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
    await service.close()
    rmSync(home, { recursive: true, force: true })
  }
}

async function main() {
  const home = mkdtempSync(join(tmpdir(), 'carton-ui-'))
  const registry = {
    v: 1,
    sources: [],
    tools: [JSON.parse(readFileSync(join(root, 'integrations/tool.example.json'), 'utf8'))]
  }
  const config = join(home, 'registry.json')
  writeFileSync(config, JSON.stringify(registry))
  const service = await start({ home, port: 0, config, template: true })
  const reporter = (id: string) => createReporter(id, { home, port: new URL(service.url).port })
  let browser: Browser | undefined
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    await checkRoleViews(browser)
    await checkToolkits(browser)
    await checkClips(browser, service.url)
    const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } })
    page.setDefaultTimeout(6000)
    const errors: string[] = []
    page.on('pageerror', (error) => {
      console.log(error.message)
      errors.push(error.message)
    })
    page.on('console', (message) => {
      if (message.type() === 'error') console.log(message.text().slice(0, 160))
    })
    const press = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
    const wait = (ms: number) => page.waitForTimeout(ms)
    const shot = async (name: string) => {
      await wait(240)
      if (process.env.CARTON_CAPTURE) await page.screenshot({ path: join(root, 'docs', name + '.png') })
    }
    await page.goto(service.url)
    await page.getByText('等待第一条轨迹', { exact: true }).waitFor()
    const icon = page.locator('link[rel="icon"]')
    assert.match((await icon.getAttribute('href')) ?? '', /^data:image\/png;base64,/)
    assert.equal(await page.locator('.tasklist button').count(), 0)
    assert.equal(await page.getByRole('button', { name: '模拟任务' }).count(), 0)
    await press('设置')
    await press('工具管理')
    await press('项目构建 · 已注册')
    await page.getByText('ci_build.start', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await press('工具管理')
    await press('分组配置')
    await page.getByLabel('分组名称').waitFor()
    const fields = page.locator('.kit-entry').first().locator('input, select')
    await fields.first().waitFor()
    const surfaces = await fields.evaluateAll((els) =>
      els.map((el) => {
        const s = getComputedStyle(el)
        return [s.height, s.borderRadius, s.backgroundColor, s.fontSize].join('/')
      })
    )
    assert.equal(surfaces.length, 3)
    assert.equal(new Set(surfaces).size, 1)
    assert.ok(await page.locator('.group-pane').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.keyboard.press('Escape')
    await page.locator('.matrix .configure:focus-visible').waitFor()
    await press('工作台')
    const teams = reporter('teams_feed')
    const outlook = reporter('outlook_feed')
    const runner = reporter('tool_runner')
    await teams.poll(2, 39)
    await outlook.poll(0, 102)
    const sequence = service.monitor.version
    assert.equal(sequence, 0)
    await teams.step('demo_flow_01', 1, 'teams.teams_get_activity', 'running', 'ACTIVITY_SEEN', 24)
    await runner.step('demo_flow_01', 2, 'kibana.search', 'running', 'SAMPLE_LOOKUP', 1640)
    await runner.log('warn', 'SLOW_QUERY', { traceId: 'demo_flow_01', op: 'kibana.search', durationMs: 1640 })
    await runner.step('demo_flow_02', 1, 'ci_build.start', 'running', 'BUILD_START', 70)
    await runner.step('demo_flow_03', 1, 'bitbucket.confirm', 'waiting', 'REVIEW_NEEDED')
    await outlook.step('demo_flow_04', 1, 'outlook.outlook_search', 'running', 'SEARCH_MAIL', 90)
    await page.locator('.track').nth(3).waitFor()
    const pick = (id: number) => page.locator('.tasklist [data-task="CB-' + id + '"]').click()
    const track = (id: number) => page.locator('.track[data-task="CB-' + id + '"]')
    const picked = page.locator('.tasklist button[aria-pressed=true]')
    assert.equal(await picked.count(), 0)
    await pick(1)
    await track(2).press('Enter')
    assert.equal(await picked.count(), 2)
    assert.equal(await page.locator('.trace-group').count(), 2)
    assert.equal(await page.locator('.track.chosen').count(), 2)
    assert.ok(await page.locator('.track-list').evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
    await page.locator('.trace-expand').first().click()
    assert.equal(await page.locator('.trace-group .trace-steps').count(), 1)
    await page.locator('.trace-expand').first().click()
    if (process.env.CARTON_CAPTURE) await page.screenshot({ path: join(root, 'build/multi.png') })
    await page.getByRole('button', { name: /实时事件/ }).click()
    await press('全部任务')
    assert.equal(await page.locator('.logs button').count(), 3)
    await page.getByRole('button', { name: /任务轨道/ }).click()
    await press('取消选择 CB-2')
    assert.equal(await picked.count(), 1)
    await track(1).click()
    assert.equal(await picked.count(), 0)
    await page.locator('.trace-placeholder').waitFor()
    await pick(1)
    await pick(2)
    await press('任务历史')
    await page.locator('.history button').first().click()
    await page.locator('.playback').waitFor()
    assert.equal(await page.locator('.clear-picks').count(), 0)
    await press('退出回放')
    assert.equal(await picked.count(), 2)
    await press('清空选择')
    await pick(2)
    await pick(2)
    assert.equal(await picked.count(), 0)
    await pick(1)
    await press('全展开')
    await shot('pilot-live')
    await press('堆叠')
    await page.locator('.trace-id').click()
    await page.locator('.log-table').getByText('SLOW_QUERY').waitFor()
    assert.equal(await page.locator('.log-table>div').count(), 3)
    await page.getByLabel('筛选日志').fill('')
    await page.getByLabel('筛选日志').blur()
    await shot('pilot-settings')
    await page.getByLabel('日志级别').selectOption('warn')
    assert.equal(await page.locator('.log-table>div').count(), 1)
    await press('清理日志')
    await press('取消')
    assert(service.monitor.journal.recent.length > 0)
    await press('清理日志')
    await press('确认清空')
    await page.getByText('暂无匹配的日志').waitFor()
    assert.equal(service.monitor.journal.recent.length, 0)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.tasklist button').count(), 4)
    assert.equal(await picked.count(), 1)
    await page.keyboard.press('Escape')
    assert.equal(await picked.count(), 0)
    await pick(3)
    await page.locator('.readonly-note').waitFor()
    assert.equal(await page.locator('.confirmation').count(), 0)
    await runner.step('demo_flow_03', 2, 'bitbucket.verify', 'completed', 'REVIEW_OK')
    await page.locator('.detail .trace.completed').waitFor()
    await press('取消选择')
    await page.locator('.trace-placeholder').waitFor()
    assert.equal(await picked.count(), 0)
    await page.reload()
    await page.locator('.track').nth(2).waitFor()
    const stamp = Date.now()
    for (let index = 1; index <= 76; index++) {
      for (let seq = 1; seq <= 24; seq++) {
        service.monitor.accept(
          {
            v: 1,
            eventId: 'batch_' + index + '_' + seq,
            source: 'tool_runner',
            kind: 'step',
            op: 'kibana.search',
            traceId: 'load_' + index,
            seq,
            status: index < 40 && seq === 24 ? 'completed' : 'running',
            code: 'UI_LOAD'
          },
          stamp
        )
      }
    }
    await page.waitForFunction(() => document.querySelectorAll('.tasklist button').length === 80)
    const groupTag = page.locator('.job-tag[aria-label^="Kibana ·"]')
    await groupTag.click()
    const members = page.locator('.group-pop > button')
    await members.nth(1).waitFor()
    const codes = page.locator('.group-pop code')
    const before = await codes.allTextContents()
    await members.nth(1).click()
    await members.first().click()
    assert.deepEqual(await codes.allTextContents(), before)
    assert.equal(await picked.count(), 2)
    await members.first().press('Escape')
    assert.equal(await picked.count(), 2)
    assert.equal(await members.count(), 0)
    await press('清空选择')
    await page.getByRole('button', { name: /实时事件/ }).click()
    assert.equal(await page.locator('.logs button').count(), 100)
    await press('深色模式')
    const clickTime = Date.now()
    await press('设置')
    await page.locator('.log-table > div').first().waitFor()
    console.log('80 tasks, 100 visible events, settings ready in ' + (Date.now() - clickTime) + 'ms')
    const scroller = page.getByRole('region', { name: '日志记录' })
    assert.equal(await page.locator('.log-table > div').count(), 250)
    const checkScroll = async (container = 'diagnostic-body') => {
      const scrollable = await page
        .locator('.settings-diagnostics')
        .evaluate((dialog) =>
          [dialog, ...dialog.querySelectorAll('*')]
            .filter(
              (el) =>
                el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)
            )
            .map((el) => el.className)
        )
      assert.deepEqual(scrollable, [container])
      assert.ok(
        await page.locator('.settings-diagnostics').evaluate((el) => el.scrollWidth <= el.clientWidth)
      )
    }
    await checkScroll()
    await page.getByLabel('日志级别').click()
    if (process.env.CARTON_CAPTURE) await page.screenshot({ path: join(root, 'build/dropdown.png') })
    await page.keyboard.press('Escape')
    await page.emulateMedia({ forcedColors: 'active' })
    assert.notEqual(
      await page.getByLabel('日志级别').evaluate((el) => getComputedStyle(el).appearance),
      'base-select'
    )
    await page.emulateMedia({ forcedColors: 'none' })
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await page.getByRole('button', { name: '回到最新' }).waitFor()
    await runner.log('warn', 'NEW_WHILE_READING')
    await page.waitForResponse((response) => response.url().endsWith('/api/diagnostics'))
    assert.equal(await page.getByText('NEW_WHILE_READING').count(), 0)
    await press('回到最新')
    await page.getByText('NEW_WHILE_READING').waitFor()
    assert.equal(await scroller.evaluate((el) => el.scrollTop), 0)
    await press('接入状态')
    await page.locator('.source-list').waitFor()
    await press('诊断日志')
    await page.setViewportSize({ width: 360, height: 680 })
    await checkScroll()
    await page.setViewportSize({ width: 320, height: 568 })
    await checkScroll('diagnostic')
    await page.locator('.diagnostic').evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await page.getByRole('button', { name: '回到最新' }).waitFor()
    await press('清理日志')
    await press('取消')
    await press('回到最新')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.keyboard.press('Escape')
    await page.goto(pathToFileURL(join(root, 'dist', 'demo.html')).href)
    await page.locator('.drawing').waitFor()
    assert.match((await icon.getAttribute('href')) ?? '', /^data:image\/png;base64,/)
    await press('切换角色')
    await page.getByText('墨球', { exact: true }).waitFor()
    assert.equal(await page.getByText('箱中墨球', { exact: true }).count(), 0)
    await press('关闭角色选择')
    await press('深色模式')
    const field = page.locator('.paper-field')
    const canvas = await field.boundingBox()
    assert(canvas)
    const box = { x: canvas.width * 0.5, y: canvas.height * 0.145 }
    const density = () =>
      field.evaluate((element, point) => {
        const el = element as HTMLCanvasElement
        const ratio = el.width / el.clientWidth
        const pixels = el
          .getContext('2d')!
          .getImageData((point.x - 34) * ratio, (point.y - 44) * ratio, 68 * ratio, 72 * ratio).data
        let marked = 0,
          bright = 0
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] > 14) marked++
          if (pixels[i] > 180) bright++
        }
        return { density: (4 * marked) / pixels.length, bright }
      }, box)
    const rest = await density()
    assert(
      rest.density > 0.015 && rest.density < 0.25,
      'Resting mesh must have visible lines and a transparent interior'
    )
    await page.mouse.move(canvas.x + box.x, canvas.y + box.y)
    await wait(710)
    const peek = await density()
    assert(peek.bright > 1 && peek.density < 0.32, 'Peeking eyes must appear without a filled shape')
    await shot('pilot-mono')
    if (process.env.CARTON_DETAIL) {
      const capture = async (name: string) =>
        page.screenshot({
          path: join(root, 'build', name + '.png'),
          clip: { x: canvas.x + box.x - 98, y: canvas.y + box.y - 85, width: 196, height: 170 }
        })
      await capture('peek-ink')
      await page.mouse.move(4, 4)
      await wait(400)
      await capture('rest-ink')
      await press('浅色模式')
      await wait(350)
      await capture('rest-light')
      await page.mouse.move(canvas.x + box.x, canvas.y + box.y)
      await wait(650)
      await capture('peek-light')
    }
    await press('设置')
    await page.locator('.log-table').waitFor()
    assert.match((await page.locator('.log-storage').textContent()) ?? '', /浏览器/)
    await page.keyboard.press('Escape')
    await press('退出演示')
    for (const width of [320, 360, 390, 620, 740, 750, 810, 820, 900, 945, 1024, 1140, 1230, 1440]) {
      await page.setViewportSize({ width, height: 820 })
      await wait(100)
      const diff = await page.evaluate(() => document.body.scrollWidth - innerWidth)
      assert(diff <= 0, 'overflow width ' + width + ' by ' + diff)
    }
    await press('切换到英文')
    await press('Simulate')
    const lab = page.getByRole('dialog', { name: 'Simulation lab' })
    await lab.getByText('App deployment', { exact: true }).waitFor()
    assert.doesNotMatch(await lab.innerText(), /\p{Script=Han}/u)
    await page.keyboard.press('Escape')
    for (const width of [320, 390, 540, 740, 750, 960, 1024, 1200]) {
      await page.setViewportSize({ width, height: 820 })
      await page.waitForFunction(() => document.body.scrollWidth <= innerWidth)
      assert.ok(
        await page.locator('header').evaluate((el) => el.scrollWidth <= el.clientWidth),
        'English header overflow at ' + width
      )
    }
    assert.deepEqual(errors, [])
    console.log(
      'Browser pilot, particle mesh, custom tools, trace, read-only, clear, reconnect, static preview and responsive checks passed'
    )
  } finally {
    await browser?.close()
    await service.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
