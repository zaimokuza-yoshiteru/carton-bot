import type { UsageSummary } from './activity'

export type DailyTotals = {
  completed: number
  failed: number
  blocked: number
  rejected: number
  usage: UsageSummary
}

export type DailyGroup = DailyTotals & { id: string }

export type DailyReport = DailyTotals & {
  date: string
  today: string
  coverageStart?: number
  demo?: boolean
  tools: DailyGroup[]
  sources: DailyGroup[]
}
