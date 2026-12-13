import { z } from 'zod'
import { defineFlow, defineTool, type Context, type Role } from '../executor'
import type { Monitor } from '../local/monitor'
import type { AutomationDefinition } from './automation'

// Synthetic tools model the passage of time only. No credentials, network, writes or external delivery.
export function demoAutomation(getMonitor: () => Monitor) {
  const input = z.strictObject({
    startedAt: z.int().nonnegative(),
    reference: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
  })
  function step(
    action: string,
    title: string,
    en: string,
    stage: 0 | 1 | 2 | 3 | 4 | 5 | 6,
    role: Role,
    handler: (params: z.output<typeof input>, ctx: Context) => string
  ) {
    return defineTool({
      name: 'demo_release_' + action,
      title,
      description: '[Demo] ' + en,
      input,
      level: 'read',
      automationOnly: true,
      carton: {
        tool: 'demo_pipeline',
        label: '模拟流水线',
        display: { en: { name: 'Demo pipeline' } },
        action,
        actionDisplay: { en },
        stage,
        role: 'engineering',
        actionRole: role
      },
      handler
    })
  }
  const after =
    (ms: number) =>
    ({ startedAt }: z.output<typeof input>) =>
      Date.now() - startedAt >= ms ? 'READY' : 'PENDING'
  const ticket = step('ticket', '接收工单', 'Receive issue', 0, 'inbox', () => 'DEMO-42')
  const pipeline = step('start', '模拟构建', 'Simulate build', 2, 'engineering', () => 'BUILD_OK')
  const sit = step('sit', '检查 SIT 进度', 'Check SIT progress', 3, 'quality', after(2500))
  const release = step('gate', '等待放行', 'Wait for release', 4, 'release', after(5000))
  const uat = step('uat', '检查 UAT 进度', 'Check UAT progress', 5, 'quality', after(7500))
  const feedback = step(
    'receipt',
    '模拟回执',
    'Simulate reply',
    6,
    'feedback',
    ({ reference }, { traceId }) => {
      const monitor = getMonitor()
      monitor.recordUsage(
        traceId,
        'executor',
        { inputTokens: 1024, outputTokens: 256, amount: 0.25, unit: 'ACU' },
        true
      )
      monitor.recordUsage(traceId, 'executor', { amount: 12.5, unit: 'Credits' }, true)
      // A real adapter resolves the reference locally and verifies who owns the original request.
      return reference ? 'DEMO_RECEIPT_READY' : 'NO_REFERENCE'
    }
  )
  const wait = { everyMs: 500, timeoutMs: 60_000, until: (state: string) => state === 'READY' }
  const same = (params: z.output<typeof input>) => params
  const flow = defineFlow({
    name: 'demo_release',
    title: '模拟工单流转',
    description: 'DEMO-42 · 只读模拟，无实际发布或发送。',
    input,
    steps: [
      { id: 'ticket', tool: ticket.name, args: same },
      { id: 'pipeline', tool: pipeline.name, args: same, verify: (text) => text === 'BUILD_OK' },
      { id: 'sit', tool: sit.name, args: same, wait },
      { id: 'release', tool: release.name, args: same, wait },
      { id: 'uat', tool: uat.name, args: same, wait },
      { id: 'receipt', tool: feedback.name, args: same, verify: (text) => text === 'DEMO_RECEIPT_READY' }
    ]
  })
  const log = defineTool({
    name: 'demo_log',
    title: '生成示例日志',
    description: '记录一次模拟查询延迟。',
    input: z.strictObject({}),
    level: 'read',
    automationOnly: true,
    carton: {
      tool: 'demo_pipeline',
      label: '模拟流水线',
      action: 'log',
      role: 'engineering',
      actionRole: 'observe',
      actionDisplay: { en: 'Sample log' },
      stage: 1
    },
    handler(_, { traceId }) {
      getMonitor().system('DEMO_SLOW_LOOKUP', 'warn', {
        traceId,
        taskId: getMonitor().tasks.get(traceId)?.id
      })
      return 'DEMO_SLOW_LOOKUP'
    }
  })
  const automations: AutomationDefinition[] = [
    {
      id: 'demo_release',
      type: 'flow',
      name: flow.name,
      demo: true,
      feedback: true,
      title: { zh: '工单发布演练', en: 'Release rehearsal' },
      description: {
        zh: 'DEMO-42 · 流水线 → SIT → 放行 → UAT → 模拟回执，约 8 秒。',
        en: 'DEMO-42 · Pipeline → SIT → gate → UAT → simulated reply in about 8 seconds.'
      },
      event: { source: 'demo_tracker', code: 'RELEASE_READY' },
      args: ({ eventId, startedAt }) => ({ reference: eventId, startedAt })
    },
    {
      id: 'demo_log',
      type: 'tool',
      name: log.name,
      demo: true,
      title: { zh: '诊断日志示例', en: 'Sample diagnostic' },
      description: {
        zh: '写入一条 DEMO_SLOW_LOOKUP 警告，可在诊断日志按任务查询。',
        en: 'Record a DEMO_SLOW_LOOKUP warning. Search for the task in diagnostics.'
      }
    }
  ]
  return { tools: [ticket, pipeline, sit, release, uat, feedback, log], flows: [flow], automations }
}
