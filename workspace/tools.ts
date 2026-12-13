import { z } from 'zod'
import { defineFlow, defineTool } from '../executor'
import type { Monitor } from '../local/monitor'
import { healthStatus } from '../src/core/health'

const empty = z.strictObject({})
export function workspaceTools(getMonitor: () => Monitor) {
  const status = defineTool({
    name: 'source_status',
    title: '检查接入状态',
    description: '读取本机采集来源的轮询统计和最近心跳。',
    input: empty,
    level: 'read',
    carton: { tool: 'carton_health', label: '采集状态', role: 'observe', action: 'sources', stage: 1 },
    handler() {
      const { sources: all, startedAt } = getMonitor().diagnostics()
      const sources = all.filter((s) => !['chat_entry', 'executor'].includes(s.id))
      if (!sources.length) return '还没有外部来源。可在团队或个人注册表中声明来源，然后重启服务。'
      return sources
        .map((source) => {
          const state = healthStatus(source, startedAt)
          return source.name + ' · ' + state + ' · ' + source.polls + ' 次轮询，' + source.errors + ' 次错误'
        })
        .join('\n')
    }
  })
  const errors = defineTool({
    name: 'recent_failures',
    title: '查看最近失败',
    description: '列出最近 5 条已记录的警告或错误及其任务编号。',
    input: empty,
    level: 'read',
    carton: { tool: 'carton_logs', label: '诊断日志', role: 'data', action: 'recent', stage: 5 },
    handler() {
      const rows = getMonitor()
        .diagnostics()
        .rows.filter((row) => row.level === 'error' || row.level === 'warn')
        .slice(0, 5)
      return (
        rows.map((row) => [row.taskId, row.source, row.code].filter(Boolean).join(' · ')).join('\n') ||
        '最近的诊断记录中没有警告或错误。'
      )
    }
  })
  const check = defineFlow({
    name: 'workspace_check',
    title: '运行工作台巡检',
    description: '依次检查采集来源和近期诊断记录。',
    input: empty,
    steps: [
      { id: 'sources', tool: status.name, args: () => ({}) },
      { id: 'errors', tool: errors.name, args: () => ({}) }
    ]
  })
  return { tools: [status, errors], flows: [check] }
}
