import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright-core'

// Record a synthetic canvas in memory. No camera, microphone or external files.
async function sampleWebM(page: Page) {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 48
    const pen = canvas.getContext('2d')!
    const stream = canvas.captureStream(20)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
    const parts: Blob[] = []
    recorder.ondataavailable = (event) => parts.push(event.data)
    const done = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => resolve()
      recorder.onerror = () => reject(Error('Sample WebM unavailable'))
    })
    recorder.start()
    for (let i = 0; i < 6; i++) {
      pen.fillStyle = i % 2 ? '#f8f6f0' : '#428367'
      pen.fillRect(0, 0, 48, 48)
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    recorder.stop()
    await done
    stream.getTracks().forEach((track) => track.stop())
    return Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()))
  })
  return { mimeType: 'video/webm', buffer: Buffer.from(bytes) }
}

export async function checkClips(browser: Browser, url: string) {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  page.setDefaultTimeout(7000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const setup = page.locator('.pet-setup')
  const button = (name: string) => setup.getByRole('button', { name, exact: true })
  const avatar = page.locator('.network .picker')
  const open = async (edit = false) => {
    await avatar.click()
    await page.locator(edit ? '.pet-option .square' : '.pet-option > button:first-child').click()
    await setup.waitFor()
  }
  try {
    await page.goto(url)
    await open()
    const idle = setup.getByLabel('默认动作', { exact: true })
    assert.ok(await button('保存并使用').isDisabled())
    const invalid = { mimeType: 'video/webm', buffer: Buffer.from('invalid') }
    await idle.setInputFiles({ ...invalid, name: 'sample.txt' })
    await setup.getByRole('alert').filter({ hasText: '.webm' }).waitFor()
    await idle.setInputFiles({ ...invalid, name: 'sample.webm' })
    await setup.getByRole('alert').filter({ hasText: '画面' }).waitFor()
    const sample = await sampleWebM(page)
    const name = 'sample-'.repeat(12) + 'idle.webm'
    await idle.setInputFiles({ ...sample, name })
    await setup.locator('video').waitFor()
    await button('预览工作中').press('Enter')
    await setup
      .locator('.pet-preview')
      .getByText(/沿用默认动作/)
      .waitFor()
    await setup.getByLabel('工作中', { exact: true }).setInputFiles({ ...sample, name: 'working.webm' })
    await button('移除工作中').waitFor()
    await button('保存并使用').click()
    await avatar.locator('video').waitFor()
    await page.reload()
    await avatar.locator('video').waitFor()
    await open(true)
    await button('移除工作中').click()
    await button('取消').click()
    await page.locator('.language-toggle').click()
    await page.locator('.theme-toggle').click()
    await page.setViewportSize({ width: 320, height: 650 })
    await open(true)
    await setup.getByText(name, { exact: true }).waitFor()
    await setup.getByText('working.webm', { exact: true }).waitFor()
    assert.doesNotMatch(await setup.innerText(), /\p{Script=Han}/u)
    assert.ok(await page.locator('dialog .modal').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await button('Remove all').click()
    await button('Keep clips').waitFor()
    await page.keyboard.press('Escape')
    await button('Remove all').click()
    await button('Remove clips').click()
    await setup.waitFor({ state: 'hidden' })
    await page.reload()
    await open()
    assert.ok(await button('Save and use').isDisabled())
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
