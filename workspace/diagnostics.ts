import { z } from 'zod'
import { isSafeDiagnosticLine } from '../executor/errors'
import { InputError, type Monitor } from '../local/monitor'
import {
  taskDiagnostics,
  type DiagnosticKey,
  type DiagnosticDetail,
  type DiagnosticRow
} from '../src/core/diagnosis'
import type { Locale } from '../src/i18n'

export interface DiagnosticProvider {
  getDetail(
    event: DiagnosticKey & {
      op?: string
      language: Locale
      signal: AbortSignal
    }
  ): Promise<DiagnosticDetail | undefined>
}

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
export const diagnosticKeySchema = z.strictObject({
  source: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),
  eventId: identifier,
  traceId: identifier,
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,47}$/)
})

// Never forward an arbitrary browser-supplied reference to a plugin. Require a matching
// journal entry or retained step, including the original source and business code.
export function findDiagnostic(monitor: Monitor, key: DiagnosticKey) {
  const match = (row: DiagnosticRow) =>
    row.traceId === key.traceId &&
    row.source === key.source &&
    row.eventId === key.eventId &&
    row.code === key.code
  const recent = monitor.journal.recent.find(match)
  if (recent) return recent
  const task = monitor.tasks.get(key.traceId) ?? monitor.history?.get(key.traceId)
  return task && taskDiagnostics(task).find(match)
}

// Providers must redact at the source. Reject common accidental credentials, links and
// stack traces as a second check. No raw errors or data from unknown keys are returned.
const line = z.string().refine(isSafeDiagnosticLine).trim()
const detail = z.strictObject({ summary: line, suggestion: line.optional() })

export async function readDetail(
  monitor: Monitor,
  input: unknown,
  provider: DiagnosticProvider | undefined,
  language: Locale
) {
  const parsed = diagnosticKeySchema.safeParse(input)
  if (!parsed.success) throw new InputError('INVALID_REQUEST')
  const row = findDiagnostic(monitor, parsed.data)
  if (!row) throw new InputError('DIAGNOSTIC_EXPIRED', 404)
  if (!provider) return null
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      provider.getDetail({ ...parsed.data, op: row.op, language, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          // Settle the race before an abort listener can resolve with stale data.
          reject(new Error())
          controller.abort()
        }, 3000)
      })
    ])
    if (result === undefined) return null
    return detail.parse(result)
  } catch {
    throw new InputError('DETAIL_UNAVAILABLE', 503)
  } finally {
    clearTimeout(timer)
  }
}
