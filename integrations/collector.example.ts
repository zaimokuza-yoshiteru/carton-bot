import { createReporter, type Step } from './client'

type OnFailure = (code: string) => void
type Poll = { count: number; durationMs?: number; failureCode?: string }

export function connectCollector(source: string, onDiagnosticFailure: OnFailure) {
  let reporter: ReturnType<typeof createReporter> | undefined
  return async function observePoll({ count, durationMs, failureCode }: Poll) {
    try {
      reporter ??= createReporter(source)
      await reporter.report({
        kind: 'poll',
        count,
        durationMs,
        level: failureCode ? 'error' : 'info',
        code: failureCode ?? 'POLL_OK'
      })
    } catch {
      reporter = undefined
      onDiagnosticFailure('CARTON_POLL_UNAVAILABLE')
    }
  }
}

export function observeAction(source: string, onDiagnosticFailure: OnFailure) {
  let reporter: ReturnType<typeof createReporter> | undefined
  return async function reportStep({ traceId, seq, op, status, code, durationMs, eventId }: Step) {
    try {
      reporter ??= createReporter(source)
      await reporter.report({ kind: 'step', traceId, seq, op, status, code, durationMs, eventId })
    } catch (error) {
      reporter = undefined
      onDiagnosticFailure(
        error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'CARTON_STEP_UNAVAILABLE'
      )
    }
  }
}
