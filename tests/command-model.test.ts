import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createCommandModel } from '../workspace/command-model'
import { plan, type Model } from '../workspace/planner'

function fixture(t: TestContext, script: string, timeoutMs?: number) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'carton model 测试 ')))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const prompts: string[] = []
  writeFileSync(join(cwd, 'model.cjs'), script)
  const model = createCommandModel({
    command: process.execPath,
    cwd,
    profile: cwd,
    args: (file) => {
      assert(prompts.every((previous) => !existsSync(previous)))
      prompts.push(file)
      return ['model.cjs', 'one argument', file]
    },
    timeoutMs
  })
  return { cwd, prompts, model }
}

test('命令模型只使用可信的绝对路径', () => {
  const options = { command: process.execPath, cwd: tmpdir(), args: (file: string) => [file] }
  assert.throws(() => createCommandModel({ ...options, command: 'relative' }))
  assert.throws(() => createCommandModel({ ...options, cwd: '.' }))
  assert.throws(() => createCommandModel({ ...options, profile: 'user' }))
  assert.throws(() => createCommandModel({ ...options, timeoutMs: 0 }))
  if (process.platform === 'win32') assert.throws(() => createCommandModel({ ...options, cwd: '/tmp' }))
})

test('未指定模型配置目录时只用临时目录，接受刚好 64 KiB 的响应', async () => {
  let prompt = ''
  const model = createCommandModel({
    command: process.execPath,
    cwd: tmpdir(),
    args: (file) => {
      prompt = file
      return [
        '-e',
        `
          const dir = require('node:path').dirname(process.argv[1])
          const assert = require('node:assert/strict')
          for (const key of ['HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR']) assert.equal(process.env[key], dir)
          process.stdout.write(JSON.stringify({type:'answer',text:'ok'}).padEnd(65536))
        `,
        file
      ]
    }
  })
  assert.deepEqual(await plan('自由输入', [], [], () => true, model), { type: 'answer', text: 'ok' })
  assert(prompt && !existsSync(prompt))
})

test('命令模型仅在适配器明确解析可信响应元数据时报告 ACU', async () => {
  const envelope = { metrics: { units: 0.025 }, result: { type: 'answer', text: 'ACU 999' } }
  const options = {
    command: process.execPath,
    cwd: tmpdir(),
    args: () => ['-e', 'console.log(JSON.stringify(' + JSON.stringify(envelope) + '))']
  }
  const model = createCommandModel({
    ...options,
    parseResponse(response, reportUsage) {
      const { metrics, result } = response as typeof envelope
      reportUsage({ acu: metrics.units })
      return result
    }
  })
  const meters: unknown[] = []
  const run = (adapter: Model) =>
    plan(
      '自由问题',
      [],
      [],
      () => true,
      adapter,
      undefined,
      'zh',
      (u) => meters.push(u)
    )
  assert.deepEqual(await run(model), envelope.result)
  assert.deepEqual(meters, [{ acu: 0.025 }])
  await assert.rejects(run(createCommandModel(options)), /AI_INVALID_OUTPUT/)
  assert.deepEqual(meters, [{ acu: 0.025 }])
})

test('命令不存在时回收文件，错误只含固定码', async (t) => {
  let prompt = ''
  const cwd = mkdtempSync(join(tmpdir(), 'carton-empty-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const model = createCommandModel({
    command: join(cwd, 'missing-executable'),
    cwd,
    args: (file) => {
      prompt = file
      return [file]
    }
  })
  await assert.rejects(
    model({ question: '自由输入', history: [], catalog: [], retry: false }, new AbortController().signal),
    { message: 'AI_UNAVAILABLE' }
  )
  assert(prompt && !existsSync(prompt))
})

test('模型通过独立临时文件接收提示，过滤环境和历史，修正后仅返回合规意图', async (t) => {
  const { cwd, prompts, model } = fixture(
    t,
    `
    const fs = require('node:fs')
    const path = require('node:path')
    const assert = require('node:assert/strict')
    const file = process.argv[3]
    assert.equal(process.argv[2], 'one argument')
    assert.equal(process.argv.length, 4)
    assert(!process.argv.join(' ').includes('PRIVATE_QUESTION'))
    assert(!process.env.CARTON_MODEL_TEST_TOKEN)
    assert.equal(process.env.HOME, process.cwd())
    assert.equal(process.env.USERPROFILE, process.cwd())
    assert.equal(process.env.XDG_CONFIG_HOME, path.join(process.cwd(), '.config'))
    assert.equal(process.env.APPDATA, path.join(process.cwd(), 'AppData', 'Roaming'))
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o077, 0)
      assert.equal(fs.statSync(path.dirname(file)).mode & 0o077, 0)
    }
    const prompt = fs.readFileSync(file, 'utf8')
    assert(prompt.includes('PRIVATE_QUESTION'))
    assert(prompt.includes('earlier-question'))
    assert(!prompt.includes('unrelated'))
    assert(prompt.includes('source_status'))
    const retry = prompt.includes('前一次格式')
    console.log(JSON.stringify({type:'tool',name:retry?'source_status':'unknown',args:{}}))
  `
  )
  const original = process.env.CARTON_MODEL_TEST_TOKEN
  process.env.CARTON_MODEL_TEST_TOKEN = 'test-only'
  try {
    const catalog = [
      { type: 'tool', name: 'source_status', description: '检查', title: '检查', level: 'read', input: {} }
    ] as const
    const allowed = (action: { name: string }) => action.name === 'source_status'
    const expected = { type: 'tool', name: 'source_status', args: {} }
    assert.deepEqual(await plan('检查接入状态', [], [...catalog], allowed, model), expected)
    assert.equal(prompts.length, 0)
    const turn = {
      at: 0,
      traceId: 'one',
      code: 'AI_CLARIFY',
      question: 'earlier-question',
      text: 'more?',
      status: 'completed'
    } as const
    assert.deepEqual(
      await plan(
        'PRIVATE_QUESTION',
        [turn, { ...turn, action: 'unrelated', text: 'unrelated' }],
        [...catalog],
        allowed,
        model
      ),
      expected
    )
    assert.equal(new Set(prompts).size, 2)
    assert(prompts.every((file) => !existsSync(file)))
    assert(existsSync(cwd))
  } finally {
    if (original === undefined) delete process.env.CARTON_MODEL_TEST_TOKEN
    else process.env.CARTON_MODEL_TEST_TOKEN = original
  }
})

test('命令输出必须是限额内的单个 JSON，异常退出不暴露原始错误或重试', async (t) => {
  for (const [source, failed] of [
    ['console.log(\'log {"type":"answer","text":"ok"}\')', false],
    ['console.log(\'{"type":"answer","text":"ok"} {}\')', false],
    [`process.stdout.write(Buffer.from('{"type":"answer","text":"ÿ"}','latin1'))`, false],
    ['process.stdout.write(" ".repeat(65536) + JSON.stringify({type:"answer",text:"ok"}))', false],
    [
      'console.error("PRIVATE_ERROR");console.log(JSON.stringify({type:"answer",text:"ok"}));process.exitCode=1',
      true
    ]
  ] as const) {
    const { prompts, model } = fixture(t, source)
    await assert.rejects(
      plan('自由输入', [], [], () => true, model),
      { message: failed ? 'AI_UNAVAILABLE' : 'AI_INVALID_OUTPUT' }
    )
    assert.equal(prompts.length, failed ? 1 : 2)
    assert(prompts.every((file) => !existsSync(file)))
  }
})

test('命令模型超时重试会等前一次清理完毕，关闭时回收提示文件', async (t) => {
  const { prompts, model } = fixture(t, 'setInterval(()=>{},500)', process.platform === 'win32' ? 5500 : 1250)
  await assert.rejects(
    plan('自由输入', [], [], () => true, model),
    { message: 'AI_TIMEOUT' }
  )
  await model.drain?.()
  assert.equal(prompts.length, 2)
  assert(prompts.every((file) => !existsSync(file)))
})

test('取消推理会停止模型及其子进程，迟到的回复不会被采纳', async (t) => {
  const { cwd, prompts, model } = fixture(
    t,
    `
    const {spawn} = require('node:child_process')
    const fs = require('node:fs')
    const worker = spawn(process.execPath,['-e','setInterval(()=>{},500)'],{stdio:'ignore'})
    worker.once('spawn',()=>{
      fs.writeFileSync('pids.tmp',JSON.stringify([process.pid,worker.pid]))
      fs.renameSync('pids.tmp','pids.json')
    })
    setInterval(()=>{},500)
  `
  )
  const controller = new AbortController()
  const run = plan('自由输入', [], [], () => true, model, controller.signal)
  const path = join(cwd, 'pids.json')
  for (let i = 0; i < 100 && !existsSync(path); i++) await sleep(50)
  try {
    // A drain for another request must leave this live request running.
    await model.drain?.()
    assert(existsSync(prompts[0]))
  } finally {
    controller.abort()
  }
  await assert.rejects(run, { message: 'AI_UNAVAILABLE' })
  await model.drain?.()
  assert.equal(prompts.length, 1)
  assert(!existsSync(prompts[0]))
  for (const pid of JSON.parse(readFileSync(path, 'utf8'))) {
    for (let i = 0; i < 50; i++) {
      try {
        process.kill(pid, 0)
      } catch {
        break
      }
      await sleep(20)
    }
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  }
})
