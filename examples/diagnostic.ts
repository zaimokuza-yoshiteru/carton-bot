import { z } from 'zod'
import { defineTool } from '../executor'
import type { Monitor } from '../local/monitor'
import type { AutomationDefinition } from '../workspace/automation'

export function diagnosticDemo(getMonitor: () => Monitor) {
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
      const monitor = getMonitor()
      monitor.system('DEMO_SLOW_LOOKUP', 'warn', {
        traceId,
        taskId: monitor.tasks.get(traceId)?.id
      })
      return 'DEMO_SLOW_LOOKUP'
    }
  })
  const automations: AutomationDefinition[] = [
    {
      id: 'demo_log',
      type: 'tool',
      name: log.name,
      demo: true,
      title: { zh: '诊断日志示例', en: 'Sample diagnostic' },
      description: {
        zh: '通过任务编号在诊断日志中定位一次慢查询。',
        en: 'Use a task ID to find a slow lookup in diagnostics.'
      },
      guide: {
        input: {
          zh: '查询耗时超过预警阈值，最终返回结果。',
          en: 'A lookup exceeds its warning threshold but returns a result.'
        },
        expected: {
          zh: '任务成功，日志中有一条关联该任务的 DEMO_SLOW_LOOKUP 警告。',
          en: 'The task succeeds with one DEMO_SLOW_LOOKUP warning linked to the same task.'
        }
      }
    }
  ]
  return { tools: [log], flows: [], automations }
}
