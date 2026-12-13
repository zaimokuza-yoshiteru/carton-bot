import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { createReporter } from './client'

async function main() {
  const traceId = randomUUID()
  const collector = createReporter('teams_feed')
  const runner = createReporter('tool_runner')
  console.log('仅上报联调样例，无外部操作。traceId = ' + traceId)
  await collector.poll(1, 42)
  console.log(await collector.step(traceId, 1, 'teams.teams_get_activity', 'running', 'SAMPLE_ACTIVITY', 42))
  await pause(2300)
  await runner.step(traceId, 2, 'kibana.search', 'running', 'SAMPLE_LOOKUP')
  await runner.log('warn', 'SAMPLE_SLOW_LOOKUP', { traceId, op: 'kibana.search', durationMs: 1640 })
  await pause(2300)
  await runner.step(traceId, 3, 'outlook.outlook_search', 'completed', 'SAMPLE_DONE', 105)
  console.log('联调结束，请在「设置 → 诊断日志」中搜索上面的 traceId。')
}

main().catch((error) => {
  console.error('联调失败，请确认已使用 --template 启动服务。', error.message)
  process.exitCode = 1
})
