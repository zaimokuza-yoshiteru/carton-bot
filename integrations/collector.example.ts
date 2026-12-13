import type { TriggerReceipt } from './trigger'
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
  return async function reportStep({
    traceId,
    seq,
    op,
    status,
    code,
    durationMs,
    eventId,
    usage,
    count
  }: Step) {
    try {
      reporter ??= createReporter(source)
      await reporter.report({
        kind: 'step',
        traceId,
        seq,
        op,
        status,
        code,
        durationMs,
        eventId,
        usage,
        count
      })
    } catch (error) {
      reporter = undefined
      onDiagnosticFailure(
        error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'CARTON_STEP_UNAVAILABLE'
      )
    }
  }
}

// Poll a single ordered page. The adapter validates each transition and stores its
// opaque reference-to-target mapping before returning any event IDs.
type Page = { next: string; eventIds: readonly string[] }
export function createTransitionPoller(adapter: {
  loadCursor(): Promise<string | undefined>
  readPage(cursor: string | undefined, signal: AbortSignal): Promise<Page>
  trigger(eventId: string): Promise<TriggerReceipt>
  commit(cursor: string, receipts: ReadonlyArray<{ eventId: string; receipt: TriggerReceipt }>): Promise<void>
  observe(poll: Poll): Promise<void>
}) {
  let reading = false
  return async function poll(signal: AbortSignal) {
    if (reading) return 'busy'
    reading = true
    const start = Date.now()
    let count = 0
    let failureCode: string | undefined
    try {
      signal.throwIfAborted()
      const page = await adapter.readPage(await adapter.loadCursor(), signal)
      const receipts = []
      for (const eventId of new Set(page.eventIds)) {
        signal.throwIfAborted()
        const receipt = await adapter.trigger(eventId)
        if (!receipt.duplicate) count++
        receipts.push({ eventId, receipt })
      }
      // Store the cursor and the receipts in a single transaction. A failed page
      // can be retried from its original cursor with exactly the same event IDs.
      signal.throwIfAborted()
      await adapter.commit(page.next, receipts)
      return 'saved'
    } catch (error) {
      failureCode = signal.aborted ? 'POLL_INTERRUPTED' : 'POLL_INCOMPLETE'
      throw error
    } finally {
      try {
        await adapter.observe({ count, durationMs: Date.now() - start, failureCode })
      } catch {
        // Diagnostics must not change the cursor or cause a resubmission.
      } finally {
        reading = false
      }
    }
  }
}
