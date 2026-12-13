import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Notice, Usage } from '../src/core/activity'

export type { Usage }

export type Step = {
  traceId: string
  seq: number
  op: string
  status: 'running' | 'waiting' | 'completed' | 'failed' | 'blocked' | 'rejected'
  code: string
  durationMs?: number
  eventId?: string
  usage?: Usage
  count?: number
}

type Level = 'info' | 'warn' | 'error'
type NoticeOptions = { count?: number; eventId?: string }
type LogFields = { op?: string; traceId?: string; durationMs?: number; eventId?: string }
type Event =
  | ({ kind: 'log'; level: Level; code: string } & LogFields)
  | ({ kind: 'step' } & Step)
  | ({ kind: 'notify'; traceId: string; level: Notice['level']; code: string } & NoticeOptions)
  | { kind: 'usage'; traceId: string; code: string; usage: Usage; eventId?: string }
  | { kind: 'poll'; count: number; level: Level; code: string; durationMs?: number; eventId?: string }
type Receipt = { duplicate: boolean; taskId?: string }
type Options = { port?: string | number; home?: string }

export function createReporter(
  source: string,
  { port, home = join(homedir(), '.carton-bot') }: Options = {}
) {
  const target = Number(port ?? (process.env.CARTON_URL ? new URL(process.env.CARTON_URL).port : 4397))
  if (!Number.isInteger(target) || target < 1 || target > 65535) throw Error('INVALID_PORT')
  const token = readFileSync(join(home, 'ingest.token'), 'utf8').trim()
  async function report(fields: Event): Promise<Receipt> {
    const body = JSON.stringify({ ...fields, eventId: fields.eventId ?? randomUUID(), v: 1, source })
    for (let attempt = 0; ; attempt++) {
      let response: Response
      try {
        response = await fetch('http://127.0.0.1:' + target + '/v1/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          redirect: 'error',
          signal: AbortSignal.timeout(2500),
          body
        })
      } catch {
        if (!attempt) continue
        throw Error('MONITOR_UNAVAILABLE')
      }
      const result = (await response.json()) as Receipt & { code?: string }
      if (!response.ok) throw Error(result.code ?? 'MONITOR_REJECTED')
      return result
    }
  }
  return {
    report,
    poll: (count: number, durationMs?: number) =>
      report({ kind: 'poll', count, level: 'info', code: 'POLL_OK', durationMs }),
    step: (
      traceId: string,
      seq: number,
      op: string,
      status: Step['status'],
      code: string,
      durationMs?: number,
      usage?: Usage
    ) => report({ kind: 'step', traceId, seq, op, status, code, durationMs, usage }),
    notify: (traceId: string, level: Notice['level'], code: string, options: NoticeOptions = {}) =>
      report({ ...options, kind: 'notify', traceId, level, code }),
    usage: (traceId: string, usage: Usage, eventId?: string) =>
      report({ kind: 'usage', traceId, code: 'USAGE_REPORTED', usage, eventId }),
    log: (level: Level, code: string, fields: LogFields = {}) =>
      report({ ...fields, kind: 'log', level, code })
  }
}
