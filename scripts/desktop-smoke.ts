import assert from 'node:assert/strict'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'
import { root, runtimeFiles } from './release'

function prepareApp(app: string) {
  const files = [
    ...runtimeFiles(),
    'package.json',
    'build/desktop/main.js',
    'build/desktop/preload.js',
    'build/desktop/agents.js',
    'desktop/icons/carton.ico',
    'src/avatars/assistant.png'
  ]
  // Never run a developer's team module, even when starting the simulator.
  for (const file of files) cpSync(join(root, file), join(app, file))
  mkdirSync(join(app, 'build/team'))
  writeFileSync(
    join(app, 'build/team/index.js'),
    `exports.team = { levels: ['read'], model: async ({ question }) => ({ type: 'answer', text: '团队回复 · ' + question }) }`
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
    await page.locator('dialog .diagnostic').waitFor()
    console.log('Desktop simulator, preload bridge, icon, dark theme and settings passed')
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
  } finally {
    rmSync(directory, { force: true, recursive: true, maxRetries: 5 })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
