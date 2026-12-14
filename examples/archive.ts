import type { WorkspacePlugin } from '../workspace/settings'

// Only the isolated demo imports this completed task. A stable cursor and event IDs
// make the example safe to load twice. No synthetic notices, debits or tool calls.
export function archiveExample(now = Date.now()): WorkspacePlugin {
  const end = now - 60 * 60_000
  const step = { source: 'executor', op: 'demo_pipeline.log' }
  return {
    history: {
      id: 'sample_archive',
      async load({ cursor }) {
        return {
          next: '1',
          tasks: cursor
            ? []
            : [
                {
                  traceId: '67434ba4-3ca2-4cca-8170-82fc3b3a70b9',
                  steps: [
                    {
                      ...step,
                      eventId: 'sample_start',
                      seq: 1,
                      timestamp: end - 30000,
                      status: 'running',
                      code: 'TOOL_STARTED'
                    },
                    {
                      ...step,
                      eventId: 'sample_end',
                      seq: 2,
                      timestamp: end,
                      status: 'failed',
                      code: 'DEMO_LOOKUP_TIMEOUT',
                      durationMs: 30000
                    }
                  ]
                }
              ]
        }
      }
    },
    errors: {
      DEMO_LOOKUP_TIMEOUT: {
        title: { zh: '示例查询超时', en: 'Sample lookup timed out' },
        suggestion: {
          zh: '检查索引状态，再缩短查询的时间范围。',
          en: 'Check the index status, then narrow the time range.'
        },
        retryable: true
      },
      DEMO_ROLLOUT_STALLED: {
        title: { zh: '发布进度停滞', en: 'Rollout stalled' },
        suggestion: {
          zh: '核对当前版本的启动日志与就绪副本数。',
          en: 'Check startup logs and ready replicas for the current revision.'
        }
      },
      DEMO_SLOW_LOOKUP: {
        title: { zh: '示例查询较慢', en: 'Slow sample lookup' },
        suggestion: { zh: '缩短时间范围并复查耗时。', en: 'Narrow the time range and compare the duration.' }
      }
    },
    diagnostics: {
      async getDetail({ code, language }) {
        const summaries: Record<string, { zh: string; en: string }> = {
          DEMO_LOOKUP_TIMEOUT: {
            zh: '历史演练中，等待索引就绪超过了 30 秒。',
            en: 'In this archived example, the index did not become ready within 30 seconds.'
          },
          DEMO_ROLLOUT_STALLED: {
            zh: '演练发现启动错误，3 个副本中只有 1 个就绪，已停止生成回复。',
            en: 'The rehearsal found a startup error. Only 1 of 3 replicas was ready, so no reply was drafted.'
          },
          DEMO_SLOW_LOOKUP: {
            zh: '演练查询超过预警阈值，最终成功返回。',
            en: 'The sample lookup crossed the warning threshold and succeeded.'
          }
        }
        if (summaries[code]) return { summary: summaries[code][language] }
      }
    }
  }
}
