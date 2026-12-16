import type { Status } from './runtime'

export type AutomationSchedule =
  | { kind: 'manual' }
  | { kind: 'interval'; minutes: number }
  | { kind: 'daily'; time: string }
  | { kind: 'event' }

export type AutomationTrigger = {
  type: 'trigger'
  source: string
  code: string
  eventId: string
  group?: string
}

export type AutomationCommand =
  | { type: 'list' }
  | { type: 'run'; id: string }
  | { type: 'configure'; id: string; schedule: AutomationSchedule }
  | { type: 'setGroups'; id: string; groups: string[]; expected: string[] }
  | { type: 'resetSchedule'; id: string }
  | { type: 'decide'; traceId: string; approvalId: string; decision: 'approved' | 'rejected' }
  | AutomationTrigger

type Label = { zh: string; en: string }
export type CollectionGroup = { id: string; title: Label }
export type AutomationRule = {
  id: string
  title: Label
  description: Label
  event?: { source: string; code: string }
  collection?: { groups: readonly CollectionGroup[]; selected: string[] }
  demo?: boolean
  guide?: { input: Label; expected: Label }
  needsReview?: boolean
  eventOnly?: boolean
  schedule: AutomationSchedule
  defaultSchedule?: AutomationSchedule
  followsDefault?: boolean
  nextAt?: number
  active: number
}

export type AutomationRun = {
  id: string
  traceId: string
  taskId?: string
  source: string
  trigger: AutomationSchedule['kind']
  startedAt: number
  endedAt?: number
  status: Status
  code: string
  op?: string
  path?: string[]
  usage?: import('./activity').UsageSummary
  wait?: { polls: number; elapsedMs: number }
  pending?: { id: string; expiresAt: number; details: string[] }
  feedback?: 'sent' | 'failed' | 'unknown'
}
export type AutomationSnapshot = {
  rules: AutomationRule[]
  runs: AutomationRun[]
  receipt?: { traceId: string; duplicate: boolean; status: Status; code: string }
}
