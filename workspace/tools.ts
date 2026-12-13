import { z } from 'zod'
import { defineFlow, defineTool } from '../executor'
import type { Monitor } from '../local/monitor'
import { healthStatus } from '../src/core/health'

import zh from '../src/locales/zh/service'
import en from '../src/locales/en/service'
import type { Locale } from '../src/i18n'
const empty = z.strictObject({})
export function workspaceTools(getMonitor: () => Monitor, language: () => Locale = () => 'zh') {
  const status = defineTool({
    name: 'source_status',
    title: zh.source_status,
    description: zh.source_status_help,
    input: empty,
    level: 'read',
    carton: {
      tool: 'carton_health',
      label: zh.health,
      display: { en: { name: en.health } },
      actionDisplay: { en: en.source_status },
      role: 'observe',
      action: 'sources',
      stage: 1
    },
    handler() {
      const words = language() === 'en' ? en : zh
      const { sources: all, startedAt } = getMonitor().diagnostics()
      const sources = all.filter((s) => !['chat_entry', 'executor'].includes(s.id))
      if (!sources.length) return words.empty
      return sources
        .map((source) => {
          const state = healthStatus(source, startedAt)
          const separator = language() === 'en' ? ' ' : ''
          return (
            source.name +
            ' · ' +
            words[state] +
            ' · ' +
            source.polls +
            ' ' +
            words.polls +
            separator +
            source.errors +
            ' ' +
            words.errors
          )
        })
        .join('\n')
    }
  })
  const errors = defineTool({
    name: 'recent_failures',
    title: zh.recent_failures,
    description: zh.recent_failures_help,
    input: empty,
    level: 'read',
    carton: {
      tool: 'carton_logs',
      label: zh.logs,
      display: { en: { name: en.logs } },
      actionDisplay: { en: en.recent_failures },
      role: 'data',
      action: 'recent',
      stage: 5
    },
    handler() {
      const rows = getMonitor()
        .diagnostics()
        .rows.filter((row) => row.level === 'error' || row.level === 'warn')
        .slice(0, 5)
      return (
        rows.map((row) => [row.taskId, row.source, row.code].filter(Boolean).join(' · ')).join('\n') ||
        (language() === 'en' ? en.clean : zh.clean)
      )
    }
  })
  const check = defineFlow({
    name: 'workspace_check',
    title: zh.workspace_check,
    description: zh.workspace_check_help,
    input: empty,
    steps: [
      { id: 'sources', tool: status.name, args: () => ({}) },
      { id: 'errors', tool: errors.name, args: () => ({}) }
    ]
  })
  return { tools: [status, errors], flows: [check] }
}
