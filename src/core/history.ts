import type { Task } from './runtime'
import zh from '../locales/zh/core'

export const historyPageSize = 20

export type HistoryQuery = {
  q?: string
  traceId?: string
  date?: string
  tool?: string
  source?: string
  offset?: number
}

export type HistoryPage = { tasks: Task[]; total: number; sync?: 'importing' | 'partial' | 'interrupted' }

// Use the same fallback copy in the live timeline and replay. The UI localizes expiry.
export function traceSummary(code: string, source: string, durationMs?: number) {
  if (source === 'system' && code === 'TRACE_EXPIRED') return zh.stale
  return [code, source, durationMs === undefined ? '' : durationMs + ' ms'].filter(Boolean).join(' · ')
}
