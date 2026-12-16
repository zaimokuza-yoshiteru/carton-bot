import assert from 'node:assert/strict'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkAlerts } from './alerts-smoke'
import { _electron } from 'playwright-core'
import { desktopFiles, root, runtimeFiles } from './release'

function prepareApp(app: string) {
  const files = [
    ...runtimeFiles(),
    'package.json',
    ...desktopFiles,
    'desktop/icons/carton.ico',
    'src/avatars/assistant.png'
  ]
  // Never run a developer's team module, even when starting the simulator.
  for (const file of files) cpSync(join(root, file), join(app, file))
  mkdirSync(join(app, 'build/team'))
  writeFileSync(
    join(app, 'build/team/index.js'),
    `const {z}=require('zod')
    const {defineTool}=require('../executor')
    exports.team = { levels:['read','write'],
    tools:[defineTool({
      name:'mark', title:'标记项目', description:'演练确认步骤。', level:'write',
      input:z.strictObject({item:z.enum(['api','web']).describe('项目')}),
      carton:{tool:'test_project',role:'engineering',label:'项目标记',action:'mark',stage:4},
      confirm:({item})=>['仅修改本次测试的内存计数。','项目 · '+item],
      handler(){throw Error('NOT_ALLOWED')}
    })],
    registry: {v:1,sources:[{id:'sample',name:'Sample'}],tools:[{id:'sample',name:'项目构建',role:'engineering',actions:[['check','检查版本',4]]}]},
    noticeLabels:{FILES_READY:{zh:'文件就绪',en:'Files ready'}}, model: async ({ question }) => ({ type: 'answer', text: '团队回复 · ' + question }) }`
  )
  // Keep the Electron entry and workspace composition unchanged. Only the copied HTTP host uses port 0.
  appendFileSync(
    join(app, 'build/local/server.js'),
    '\nexports.start = options => start({ ...options, port: 0 })\n'
  )
}

function isolatedEnvironment(home: string) {
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    XDG_CACHE_HOME: home,
    TMPDIR: home,
    TEMP: home,
    TMP: home
  }
  for (const key of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'ComSpec',
    'LANG',
    'DISPLAY',
    'XAUTHORITY',
    'XDG_RUNTIME_DIR',
    'WAYLAND_DISPLAY'
  ]) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  return env
}

async function checkDesktop(app: string, home: string, simulator: boolean) {
  mkdirSync(home)
  const profile = join(home, 'electron')
  const desktop = await _electron.launch({
    cwd: app,
    args: [app, '--user-data-dir=' + profile, ...(simulator ? ['--simulator'] : [])],
    env: isolatedEnvironment(home),
    timeout: 30000
  })
  try {
    const page = await desktop.firstWindow({ timeout: 20000 })
    page.setDefaultTimeout(10000)
    if (!simulator) {
      await page.locator('nav button.active').filter({ hasText: '工作台' }).waitFor()
      const url = new URL(page.url())
      assert.equal(url.hostname, '127.0.0.1')
      assert.ok(!url.hash, 'Workspace must clear the launch fragment')
      assert.equal(await page.evaluate(() => 'carton' in window || 'require' in window), false)
      await checkAlerts(desktop, page, home)
      await page.getByRole('button', { name: '切换到英文' }).click()
      await page.getByRole('button', { name: 'AI Chat', exact: true }).click()
      await page.getByText('Model chat', { exact: true }).waitFor()
      const input = page.getByLabel('Message', { exact: true })
      await input.fill('你好，工作台')
      await input.press('Enter')
      await page.getByText('团队回复 · 你好，工作台', { exact: true }).waitFor()
      assert.ok(existsSync(join(home, '.carton-bot/executor.sqlite')))
      console.log('Desktop workspace, isolated profile and team model reply passed')
      return
    }
    await page.locator('.drawing').waitFor()
    assert.ok(await page.evaluate(() => 'carton' in window), 'Missing simulator preload bridge')
    assert.equal(await page.evaluate(async () => (await window.cartonDesktop!.snapshot()).daily), undefined)
    assert.equal(await page.evaluate(async () => window.cartonDesktop!.preview()), undefined)
    assert.ok(existsSync(join(profile, 'carton.sqlite')))
    const icon = process.platform === 'win32' ? 'desktop/icons/carton.ico' : 'src/avatars/assistant.png'
    const loaded = await desktop.evaluate(
      ({ nativeImage }, path) => !nativeImage.createFromPath(path).isEmpty(),
      join(app, icon)
    )
    assert.ok(loaded, 'Failed to decode ' + icon)
    await page.locator('.theme-toggle').click()
    await page.locator('.app.ink').waitFor()
    await page.locator('.settings-open').click()
    await page.locator('.diagnostic').waitFor()
    console.log('Desktop simulator, preload bridge, icon, dark theme and settings passed')
  } finally {
    await desktop.close()
  }
}

async function checkPetStartup(app: string, home: string) {
  const profile = join(home, 'electron')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'desktop.json'), JSON.stringify({ daily: true, time: '00:00' }))
  const desktop = await _electron.launch({
    cwd: app,
    args: [app, '--user-data-dir=' + profile, '--pet'],
    env: isolatedEnvironment(home),
    timeout: 30000
  })
  try {
    // A fast startup can have both windows ready before the first Playwright callback.
    const first = await desktop.firstWindow({ timeout: 20000 })
    const second =
      desktop.windows().find((page) => page !== first) ??
      (await desktop.waitForEvent('window', { timeout: 20000 }))
    await first.waitForFunction(() => !!window.cartonDesktop, null, { polling: 100, timeout: 10000 })
    const [pet, workspace] = (await first.evaluate(() => window.cartonDesktop!.companion))
      ? [first, second]
      : [second, first]
    pet.setDefaultTimeout(10000)
    workspace.setDefaultTimeout(10000)
    await pet.locator('.pet-face').waitFor()
    await pet.waitForFunction(async () => (await window.cartonDesktop!.snapshot()).pet)
    // A missed time on the same day should produce one local card even at cold start.
    await pet.locator('.pet-bubble[data-template=summary]').waitFor()
    await pet.locator('.pet-dismiss').click()
    assert.ok(
      await desktop.evaluate(({ BrowserWindow }) => {
        const windows = BrowserWindow.getAllWindows()
        const visible = windows.filter((win) => win.isVisible())
        return (
          windows.length === 2 &&
          visible.length === 1 &&
          visible[0].isAlwaysOnTop() &&
          (process.platform !== 'darwin' ||
            (visible[0].isVisibleOnAllWorkspaces() &&
              !windows.find((win) => win !== visible[0])!.isVisibleOnAllWorkspaces()))
        )
      })
    )
    assert.ok(
      await pet.evaluate(
        () =>
          location.hostname === '127.0.0.1' &&
          !location.hash &&
          !location.search &&
          !sessionStorage.getItem('carton.access') &&
          !('carton' in window || 'require' in window || 'ipcRenderer' in window)
      ),
      'Companion must not receive a launch credential or simulator privileges'
    )
    // The isolated host has a fresh origin on every launch. Reload the hidden dashboard
    // with saved preferences to check that appearance reaches an already-running pet.
    await workspace.locator('.drawing').waitFor({ state: 'attached' })
    await workspace.evaluate(() => {
      localStorage.setItem('carton.locale', 'en')
      localStorage.setItem('carton.paper', 'false')
    })
    await workspace.reload()
    await pet.locator('.pet-root[data-dark="true"][lang="en"] .pet-face').waitFor()
    assert.equal(
      await pet.evaluate(
        async () =>
          (await window.cartonDesktop!.snapshot()).history.filter((row) => row.template === 'summary').length
      ),
      1
    )
    const face = pet.locator('.pet-face')
    const area = await desktop.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
    const center = async () => {
      const bounds = await desktop.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((win) => win.isAlwaysOnTop())!
          .getBounds()
      )
      const button = (await face.boundingBox())!
      return {
        x: Math.round(bounds.x + button.x + button.width / 2),
        y: Math.round(bounds.y + button.y + button.height / 2)
      }
    }
    assert.equal(await pet.locator('[data-pet-hit]').count(), 1)
    const original = await center()
    const target = (await face.boundingBox())!
    const x = target.x + target.width / 2
    const y = target.y + target.height / 2
    await pet.mouse.move(x, y)
    await pet.mouse.down()
    await pet.mouse.move(x - 32, y)
    await pet.locator('.pet-root[data-dragging=true]').waitFor()
    await pet.mouse.up()
    await pet.locator('.pet-root[data-dragging=false]').waitFor()
    await pet.waitForFunction((initial) => {
      const rect = document.querySelector('.pet-face')!.getBoundingClientRect()
      return window.screenX + rect.x + rect.width / 2 < initial - 20
    }, original.x)
    assert.equal(await pet.locator('.pet-menu').count(), 0)
    const waitCenter = async (x: number, y: number) => {
      await pet.waitForFunction(
        ({ x, y }) => {
          const rect = document.querySelector('.pet-face')!.getBoundingClientRect()
          return (
            Math.abs(window.screenX + rect.x + rect.width / 2 - x) < 2 &&
            Math.abs(window.screenY + rect.y + rect.height / 2 - y) < 2
          )
        },
        { x, y }
      )
    }
    const drop = async (x: number, y: number) => {
      const from = await center()
      await pet.evaluate(({ dx, dy }) => window.cartonDesktop!.movePet({ phase: 'drop', dx, dy }), {
        dx: x - from.x,
        dy: y - from.y
      })
      await waitCenter(x, y)
    }
    // Start on the face. Playwright coordinates are window-relative, so
    // recompute them after the window follows the pointer to the opposite corner.
    for (const left of [true, false]) {
      const target = (await face.boundingBox())!
      await pet.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
      await pet.mouse.down()
      const corner = async () => {
        const origin = await pet.evaluate(() => ({ x: window.screenX, y: window.screenY }))
        await pet.mouse.move(
          area.x - origin.x + (left ? 0 : area.width - 1),
          area.y - origin.y + (left ? 0 : area.height - 1)
        )
      }
      const x = area.x + (left ? 62 : area.width - 62)
      const y = area.y + (left ? 62 : area.height - 62)
      await corner()
      await waitCenter(x, y)
      await corner()
      await pet.mouse.up()
      await pet.locator('.pet-root[data-dragging=false]').waitFor()
      await waitCenter(x, y)
    }
    // Simulate a display disappearing during a drag. The remaining work area
    // is shorter than the transparent window and excludes the starting point.
    const from = await center()
    await pet.evaluate(() => window.cartonDesktop!.movePet({ phase: 'move', dx: -180, dy: 0 }))
    await waitCenter(from.x - 180, from.y)
    await desktop.evaluate(({ screen }) => {
      const actual = screen.getDisplayNearestPoint
      const display = screen.getPrimaryDisplay()
      const workArea = { ...display.workArea, width: 320, height: 280 }
      try {
        screen.getDisplayNearestPoint = () => ({ ...display, workArea })
        screen.emit('display-removed', {}, display)
      } finally {
        screen.getDisplayNearestPoint = actual
      }
    })
    await pet.waitForFunction(() => innerHeight === 280 && innerWidth === 320)
    await face.press('Enter')
    assert.ok(
      await pet.locator('.pet-menu').evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const controls = el.querySelectorAll('.pet-heading, .pet-heading strong, .pet-restore, .pet-actions')
        return (
          rect.top >= 0 &&
          rect.bottom <= innerHeight &&
          Array.from(controls).every((control) => control.scrollWidth <= control.clientWidth)
        )
      })
    )
    await pet.keyboard.press('Escape')
    await pet.evaluate(() => window.cartonDesktop!.movePet({ phase: 'drop', dx: -180, dy: 0 }))
    await waitCenter(from.x - 180, from.y)
    await pet.waitForFunction(() => innerHeight === 352)
    const onScreen = () =>
      pet.locator('.pet-popover').evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const face = document.querySelector('.pet-face')!.getBoundingClientRect()
        return (
          rect.left >= 0 &&
          rect.top >= 0 &&
          rect.bottom <= innerHeight &&
          rect.right <= innerWidth &&
          (rect.bottom < face.top || rect.top > face.bottom)
        )
      })
    for (const left of [false, true]) {
      for (const top of [false, true]) {
        await drop(area.x + (left ? 62 : area.width - 62), area.y + (top ? 62 : area.height - 62))
        await face.press('Enter')
        await pet.locator('.pet-menu').waitFor()
        await pet
          .locator('.pet-menu')
          .evaluate((element) => Promise.all(element.getAnimations().map((item) => item.finished)))
        assert.ok(await onScreen())
        await pet.locator('.pet-heading button:focus').waitFor()
        assert.ok(await pet.locator('.pet-heading .pet-restore').isVisible())
        await pet.keyboard.press('Escape')
        await pet.locator('.pet-face:focus').waitFor()
      }
    }
    await drop(area.x + 75, area.y + 80)
    assert.equal(await pet.locator('.pet-root').getAttribute('data-edge'), null)
    await pet.evaluate(() => window.cartonDesktop!.test('success'))
    await pet.locator('.pet-bubble').waitFor()
    await pet
      .locator('.pet-bubble')
      .evaluate((element) => Promise.all(element.getAnimations().map((item) => item.finished)))
    assert.ok(await onScreen())
    await pet.locator('.pet-dismiss').click()
    // Install before docking so even the first idle timeout uses the test clock.
    await pet.clock.install()
    await drop(area.x + 62, area.y + area.height - 62)
    const prefs = JSON.parse(readFileSync(join(profile, 'desktop.json'), 'utf8'))
    assert.deepEqual({ x: prefs.centerX, y: prefs.centerY }, { x: area.x + 62, y: area.y + area.height - 62 })
    await pet.locator('.pet-root[data-edge=left]').waitFor()
    await pet.mouse.move(30, 290)
    await pet.mouse.move(225, 40)
    // Let React commit the pointer exit and arm its timeout before jumping ahead.
    await pet.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    )
    await pet.clock.fastForward(15500)
    await pet.locator('.pet-root[data-tucked=true]').waitFor()
    await pet.mouse.move(27, 290)
    await pet.locator('.pet-root[data-tucked=false]').waitFor()
    await pet.clock.resume()
    await face.click()
    await pet.locator('.pet-menu').waitFor()
    const closed = pet.waitForEvent('close')
    await pet.getByRole('button', { name: 'Back to workspace', exact: true }).click()
    await closed
    await workspace.locator('.app.ink nav button.active').filter({ hasText: 'Workspace' }).waitFor()
    assert.ok(await workspace.evaluate(() => !!sessionStorage.getItem('carton.access')))
    assert.ok(
      await desktop.evaluate(({ BrowserWindow }) => {
        const windows = BrowserWindow.getAllWindows()
        return windows.length === 1 && windows[0].isVisible() && !windows[0].isAlwaysOnTop()
      })
    )
    console.log(
      'Companion launch, face drag, corner menus, bubble placement, edge tuck and workspace restore passed'
    )
  } finally {
    await desktop.close()
  }
}

async function checkDemo(app: string, home: string) {
  mkdirSync(home)
  // Even evaluating these modules or settings would abort launch.
  writeFileSync(join(app, 'build/team/index.js'), "throw Error('UNEXPECTED_TEAM_IMPORT')")
  const desktop = await _electron.launch({
    cwd: app,
    args: [app, '--demo', '--agents', '--template', '--user-data-dir=' + join(home, 'profile')],
    env: {
      ...isolatedEnvironment(home),
      CARTON_REGISTRY: join(home, 'missing.json'),
      CARTON_AI_URL: 'invalid'
    },
    timeout: 30_000
  })
  try {
    const page = await desktop.firstWindow({ timeout: 20_000 })
    await page.locator('.demo-banner button').click({ timeout: 10_000 })
    await page.locator('.flow-guide').waitFor({ timeout: 10_000 })
    assert.equal(await page.locator('.rule-list em').count(), 4)
    assert(!existsSync(join(home, '.carton-bot')))
    console.log('Isolated desktop demo skips team modules, personal settings and managed agents')
  } finally {
    await desktop.close()
  }
}

async function main() {
  const directory = mkdtempSync(join(tmpdir(), 'carton-smoke-'))
  try {
    const app = join(directory, 'app')
    prepareApp(app)
    await checkDesktop(app, join(directory, 'simulator'), true)
    await checkDesktop(app, join(directory, 'workspace'), false)
    await checkPetStartup(app, join(directory, 'companion'))
    await checkDemo(app, join(directory, 'demo'))
  } finally {
    rmSync(directory, { force: true, recursive: true, maxRetries: 5 })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
