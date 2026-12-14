import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { startDemo } from '../workspace/start'

test('独立演练跳过个人插件、环境与账户，事件客户端仅命中指定实例，运行中退出释放临时文件', async (t) => {
  // The test runner starts this file in its own process.
  const teamPath = require.resolve('../team')
  assert(!require.cache[teamPath])
  const saved = { ...process.env }
  t.after(() => {
    process.env = saved
  })
  process.env.CARTON_REGISTRY = join(tmpdir(), 'missing-demo-registry.json')
  process.env.CARTON_TEMPLATE = 'invalid'
  process.env.CARTON_AI_URL = 'invalid'
  process.env.CARTON_URL = 'invalid'
  const first = await startDemo()
  t.after(() => first.close())
  const other = await startDemo()
  t.after(() => other.close())
  assert(!require.cache[teamPath])
  assert.notEqual(first.demoId, other.demoId)
  assert.notEqual(first.url, other.url)
  assert.equal(first.monitor.options.registryOrigin, 'extension')
  assert.match(await (await fetch(first.url)).text(), /name="carton-demo"/)
  const path = join(tmpdir(), first.demoId)
  assert(existsSync(join(path, 'trigger.token')))
  const result = await fetch(first.url + '/api/assistant/automation', {
    method: 'POST',
    headers: {
      Origin: first.url,
      'X-Carton-Client': 'dashboard',
      Authorization: 'Bearer ' + new URL(first.launchUrl).hash.slice('#access='.length),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ type: 'configure', id: 'demo_release', schedule: { kind: 'event' } })
  })
  assert.equal(result.status, 200)
  await result.json()
  const script = join(__dirname, '../integrations/automation.example.js')
  const send = () =>
    promisify(execFile)(process.execPath, [
      script,
      'same-event',
      '--demo',
      new URL(first.url).port,
      first.demoId
    ])
  assert.match((await send()).stdout, /duplicate: false/)
  assert.match((await send()).stdout, /duplicate: true/)
  assert.equal(first.monitor.tasks.size, 1)
  assert.equal(other.monitor.tasks.size, 0)
  await Promise.all([first.close(), first.close()])
  assert(!existsSync(path))
  assert(existsSync(join(tmpdir(), other.demoId, 'trigger.token')))
})
