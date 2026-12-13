import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'
import { root } from './release'

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'carton-smoke-'))
  try {
    const desktop = await _electron.launch({
      args: [root, '--simulator', '--user-data-dir=' + profile],
      timeout: 30000
    })
    try {
      const page = await desktop.firstWindow({ timeout: 20000 })
      page.setDefaultTimeout(10000)
      await page.locator('.drawing').waitFor()
      assert.ok(await page.evaluate(() => 'carton' in window), 'Missing simulator preload bridge')
      const icon = process.platform === 'win32' ? 'desktop/icons/carton.ico' : 'src/avatars/assistant.png'
      const loaded = await desktop.evaluate(
        ({ nativeImage }, path) => !nativeImage.createFromPath(path).isEmpty(),
        join(root, icon)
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
  } finally {
    rmSync(profile, { force: true, recursive: true, maxRetries: 5 })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
