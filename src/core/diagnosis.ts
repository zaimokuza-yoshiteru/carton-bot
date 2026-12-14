import type { Status, Task } from './runtime'

export type DiagnosticKey = { source: string; eventId: string; traceId: string; code: string }
export type DiagnosticDetail = { summary: string; suggestion?: string }
export type DiagnosticRow = {
  time: number
  kind: string
  status?: Status
  source: string
  level: string
  code: string
  taskId?: string
  op?: string
  durationMs?: number
  traceId?: string
  eventId?: string
  polls?: number
  items?: number
  errors?: number
}

export function diagnosticKey(row: DiagnosticRow): DiagnosticKey | undefined {
  const { source, eventId, traceId, code } = row
  return eventId && traceId ? { source, eventId, traceId, code } : undefined
}

// The monitor prefixes step IDs with the source. The reporting client uses the original ID.
export function taskDiagnostics(task: Task): DiagnosticRow[] {
  return task.events.flatMap((event) => {
    if (!event.code || !event.source || !event.eventId.startsWith(event.source + ':')) return []
    return [
      {
        eventId: event.eventId.slice(event.source.length + 1),
        status: event.status,
        time: event.timestamp,
        op: event.op,
        kind: 'step',
        code: event.code,
        level: ['failed', 'blocked'].includes(event.status) ? 'error' : 'info',
        durationMs: event.durationMs,
        source: event.source,
        taskId: task.id,
        traceId: task.traceId
      }
    ]
  })
}
