import assert from 'node:assert/strict'
import { cpSync, chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { readAgents, restartDelay, supervise } from '../desktop/agents'
import { runtimeFiles, root, writePublicTeam } from '../scripts/release'

test('托管仅接受本人配置的绝对路径和独立参数，拒绝重复项和内联凭据', () => {
  const home = mkdtempSync(join(tmpdir(), 'carton-agent-config-'))
  const path = join(home, 'agents.json')
  const agent = { id: 'sample', command: process.execPath }
  const save = (...agents: unknown[]) =>
    writeFileSync(path, JSON.stringify({ v: 1, agents }), { mode: 0o600 })
  save(agent)
  assert.deepEqual(readAgents(home), [{ ...agent, args: [] }])
  save(agent, agent)
  assert.throws(() => readAgents(home), /重复/)
  save({ ...agent, command: 'example' })
  assert.throws(() => readAgents(home), /绝对路径/)
  save({ ...agent, env: { TOKEN: 'sample' } })
  assert.throws(() => readAgents(home))
  if (process.platform !== 'win32') {
    save(agent)
    chmodSync(path, 0o644)
    assert.throws(() => readAgents(home), /0600/)
  }
})

test('执行器异常退出按 5 秒起退避，连续第六次失败停止', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(restartDelay), [5000, 10000, 20000, 40000, 80000, null])
})

async function waitFor(condition: () => boolean) {
  for (let tick = 0; tick < 100; tick++) {
    if (condition()) return
    await sleep(50)
  }
  assert.fail('未收到执行器启动或退出信号')
}

test('托管传递本机地址，隔离上级环境，停止时回收子进程', async () => {
  const home = mkdtempSync(join(tmpdir(), 'carton-agent-run-'))
  const file = join(home, 'started.json')
  const sample = `
    require('node:fs').writeFileSync('started.json', JSON.stringify({
      pid: process.pid, url:process.env.CARTON_URL, token:process.env.CARTON_TEST_SECRET
    }))
    setInterval(() => {}, 500)
  `
  const url = 'http://127.0.0.1:4397'
  const seen: string[] = []
  const secret = process.env.CARTON_TEST_SECRET
  process.env.CARTON_TEST_SECRET = 'private'
  const stop = supervise(
    [{ id: 'sample', command: process.execPath, args: ['-e', sample], cwd: home }],
    url,
    (code) => seen.push(code)
  )
  try {
    await waitFor(() => existsSync(file) && readFileSync(file, 'utf8').endsWith('}'))
  } finally {
    if (secret === undefined) delete process.env.CARTON_TEST_SECRET
    else process.env.CARTON_TEST_SECRET = secret
    await stop()
  }
  const result = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(result.url, url)
  assert.equal(result.token, undefined)
  assert.throws(() => process.kill(result.pid, 0), { code: 'ESRCH' })
  assert.deepEqual(seen, ['AGENT_STARTED', 'AGENT_STOPPED'])
})

test('停止期间取消退避，不再拉起退出的执行器', async () => {
  const seen: string[] = []
  const stop = supervise(
    [{ id: 'fixture', command: process.execPath, args: ['-e', 'process.exit(1)'] }],
    'http://127.0.0.1:4397',
    (code) => seen.push(code)
  )
  try {
    await waitFor(() => seen.includes('AGENT_RESTARTING'))
  } finally {
    await stop()
  }
  assert.deepEqual(seen, ['AGENT_STARTED', 'AGENT_RESTARTING'])
})

test('离线包和桌面共享发布白名单，保留工作台、执行器和 Zod CJS', () => {
  const files = runtimeFiles()
  for (const path of [
    'build/workspace/start.js',
    'build/executor/index.js',
    'build/local/server.js',
    'node_modules/zod/index.cjs',
    'node_modules/zod/LICENSE'
  ]) {
    assert(files.includes(path))
  }
  assert.deepEqual(
    files.filter((path) => path.endsWith('.json')),
    ['integrations/registry.json', 'node_modules/zod/package.json']
  )
  assert(!files.some((path) => path.startsWith('build/team/')))
  assert(!files.some((path) => /\.local\.|\.test\.|\.token$/.test(path)))
})

test('白名单中的编译文件能脱离源码目录加载工作台和执行器', () => {
  const stage = mkdtempSync(join(tmpdir(), 'carton-dist-'))
  for (const path of runtimeFiles()) {
    if (path.startsWith('dist/')) continue
    cpSync(join(root, path), join(stage, path))
  }
  const entry = writePublicTeam(stage)
  const load = createRequire(join(stage, 'package.json'))
  assert.deepEqual(load('./' + entry), { team: { levels: ['read'] } })
  assert.equal(typeof load('./build/workspace/start.js').startWorkspace, 'function')
  assert.equal(typeof load('./build/executor/index.js').Executor, 'function')
})
