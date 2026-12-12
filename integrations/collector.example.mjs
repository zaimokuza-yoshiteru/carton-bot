import { createReporter } from './client.mjs'

export function connectCollector(source, onDiagnosticFailure) {
  let reporter
  return async function observePoll({count,durationMs,failureCode}) {
    try {
      reporter??=createReporter(source)
      await reporter.report({kind:'poll',count,durationMs,level:failureCode?'error':'info',code:failureCode??'POLL_OK'})
    } catch {
      reporter=undefined
      onDiagnosticFailure('CARTON_POLL_UNAVAILABLE')
    }
  }
}

export function observeAction(source, onDiagnosticFailure) {
  let reporter
  return async function reportStep({traceId,seq,op,status,code,durationMs,eventId}) {
    try {
      reporter??=createReporter(source)
      await reporter.report({kind:'step',traceId,seq,op,status,code,durationMs,...(eventId?{eventId}:{})})
    } catch(error) {
      reporter=undefined
      onDiagnosticFailure(/^[A-Z_]+$/.test(error.message)?error.message:'CARTON_STEP_UNAVAILABLE')
    }
  }
}
