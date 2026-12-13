import { test } from 'node:test'
import assert from 'node:assert/strict'
import { configuredModel, plan, selectModel } from '../workspace/planner'
import { healthStatus } from '../src/core/health'

test('显式模型优先于插件，null 停用，只有两者都省略时才解析环境变量', () => {
  const explicit = async () => ({ type: 'answer', text: 'A' })
  const plugin = async () => ({ type: 'answer', text: 'B' })
  const incomplete = { CARTON_AI_KEY: 'unavailable' }
  assert.equal(selectModel(explicit, plugin, incomplete), explicit)
  assert.equal(selectModel(explicit, null, incomplete), explicit)
  assert.equal(selectModel(null, plugin, incomplete), undefined)
  assert.equal(selectModel(undefined, plugin, incomplete), plugin)
  assert.equal(selectModel(undefined, null, incomplete), undefined)
  assert.throws(() => selectModel(undefined, undefined, incomplete), /CARTON_AI_URL/)
  assert.equal(selectModel(undefined, undefined, {}), undefined)
  assert.equal(
    typeof selectModel(undefined, undefined, {
      CARTON_AI_URL: 'https://model.invalid',
      CARTON_AI_MODEL: 'sample'
    }),
    'function'
  )
})

test('模型接口必须显式配置，远端需 HTTPS，且不接受内嵌密钥或查询参数', () => {
  assert.equal(configuredModel({}), undefined)
  assert.throws(() => configuredModel({ CARTON_AI_KEY: 'key' }))
  for (const url of [
    'http://model.invalid',
    'https://name:token@model.invalid',
    'https://model.invalid/#secret',
    'https://model.invalid/?key=value'
  ]) {
    assert.throws(() => configuredModel({ CARTON_AI_URL: url, CARTON_AI_MODEL: 'local' }))
  }
})

test('模型接口只接收允许的历史，限制返回大小。格式错误的指令也不发给模型', async () => {
  const url = 'http://127.0.0.1:9100/v1/chat/completions'
  let calls = 0
  const adapter = configuredModel(
    { CARTON_AI_URL: url, CARTON_AI_MODEL: 'local', CARTON_AI_KEY: 'private' },
    async (target, init) => {
      calls++
      assert.equal(String(target), url)
      assert.equal(init?.redirect, 'error')
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer private')
      const body = JSON.parse(String(init?.body))
      assert.equal(body.model, 'local')
      assert.deepEqual(JSON.parse(body.messages[1].content), { history: [], question: '今天怎么做' })
      assert.doesNotMatch(JSON.stringify(body), /private|excluded-history/)
      if (calls === 1) return new Response(' '.repeat(65537))
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ type: 'clarify', question: '想查哪个服务？' }) } }]
      })
    }
  )
  await assert.rejects(
    plan('/invalid.name excluded-history', [], [], () => true, adapter),
    /INVALID_ARGUMENTS/
  )
  assert.equal(calls, 0)
  const result = await plan(
    '今天怎么做',
    [
      {
        traceId: 'x',
        code: 'TOOL_COMPLETED',
        status: 'completed',
        at: 0,
        action: 'read',
        text: 'excluded-history',
        question: 'excluded-history'
      }
    ],
    [],
    () => true,
    adapter
  )
  assert.equal(calls, 2)
  assert.deepEqual(result, { type: 'clarify', question: '想查哪个服务？' })
})

test('回答中自报的计数和无效服务字段均不会形成用量，也不触发额外模型调用', async () => {
  let calls = 0
  const adapter = configuredModel(
    { CARTON_AI_URL: 'https://model.invalid/', CARTON_AI_MODEL: 'local' },
    async () => {
      calls++
      return Response.json({
        choices: [{ message: { content: '{"type":"answer","text":"ACU 30"}' } }],
        usage: { total_tokens: -1, acu: 300 }
      })
    }
  )
  const meters: unknown[] = []
  const reply = await plan(
    '自由问题',
    [],
    [],
    () => true,
    adapter,
    undefined,
    'zh',
    (u) => meters.push(u)
  )
  assert.deepEqual(reply, { type: 'answer', text: 'ACU 30' })
  assert.deepEqual(meters, [])
  assert.equal(calls, 1)
})

test('设置页和助手共享轮询状态，业务上报不掩盖轮询超时', () => {
  const source = { intervalSeconds: 5, lastSeen: 99000, lastPoll: 0, level: 'error' }
  assert.equal(healthStatus(source, 10, 89000), '启动中')
  assert.equal(healthStatus(source, 10, 91000), '待接入')
  assert.equal(healthStatus({ ...source, lastPoll: 20000 }, 10, 99000), '已超时')
  assert.equal(healthStatus({ ...source, lastPoll: 98000, pollLevel: 'warn' }, 10, 99000), '警告')
})

test('即使自定义模型忽略中断，也不会处理迟到的结果', async () => {
  const controller = new AbortController()
  let validated = false
  const result = plan(
    '运行',
    [],
    [],
    () => {
      validated = true
      return true
    },
    async () => {
      controller.abort()
      return { type: 'tool', name: 'inspect', args: {} }
    },
    controller.signal
  )
  await assert.rejects(result, /AI_UNAVAILABLE/)
  assert.equal(validated, false)
})
