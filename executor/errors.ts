import { z } from 'zod'

type Label = { zh: string; en: string }
export type ErrorCatalog = Record<string, { title: Label; suggestion?: Label; retryable?: boolean }>

// The same catalog labels execution checkpoints and host diagnostics in the UI.
// Plugins must not relabel a successful checkpoint or a host event as a business error.
const reserved = new Set([
  'TOOL_STARTED',
  'TOOL_COMPLETED',
  'TOOL_FAILED',
  'STEP_COMPLETED',
  'WAIT_CONDITION',
  'WAIT_TIMEOUT',
  'CONFIRMED',
  'CONFIRM_REQUIRED',
  'CONFIRM_REJECTED',
  'CONFIRM_EXPIRED',
  'CONFIRM_INVALID',
  'CONFIRM_INTERRUPTED',
  'CONFIRM_SKIPPED',
  'APPROVAL_CHANGED',
  'APPROVAL_DISABLED',
  'APPROVAL_ENABLED',
  'APPROVAL_SAVE_FAILED',
  'INVALID_CONFIRMATION',
  'REVIEW_DELIVERY_FAILED',
  'WRITE_VERIFIED',
  'VERIFY_FAILED',
  'TARGET_CHANGED',
  'NEEDS_HUMAN',
  'SHADOW_ONLY',
  'NOT_ALLOWED',
  'INVALID_INPUT',
  'RESOURCE_BUSY',
  'CREDENTIAL_MISSING',
  'HOST_STOPPED',
  'EXECUTION_FAILED',
  'TRACE_CONFLICT',
  'TRACE_CLOSED',
  'TRACE_EXPIRED',
  'INVALID_TRACE',
  'UNKNOWN_TRACE',
  'MONITOR_STARTED',
  'POLL_SUMMARY',
  'USAGE_STORE_FAILED',
  'HISTORY_UNAVAILABLE',
  'HISTORY_INVALID_PROVIDER',
  'HISTORY_INVALID_PAGE',
  'HISTORY_STORE_FAILED',
  'HISTORY_IMPORT_COMPLETE',
  'HISTORY_IMPORT_FAILED',
  'HISTORY_IMPORT_TIMEOUT',
  'HISTORY_IMPORT_LIMIT',
  'AGENT_PROCESS_ERROR',
  'AGENT_HOST_ERROR',
  'AGENT_STARTED',
  'AGENT_STOPPED',
  'AGENT_DISABLED',
  'AGENT_RESTARTING',
  'WEB_ERROR',
  'ASYNC_ERROR',
  'STORAGE_ERROR',
  'REGISTRY_RESET',
  'RUN_EXPIRED',
  'AUTOMATION_RUN',
  'AUTOMATION_STARTED',
  'AUTOMATION_RESUMED',
  'AUTOMATION_FINISHED',
  'AUTOMATION_STOPPED',
  'AUTOMATION_SKIPPED',
  'AUTOMATION_REVIEW_REQUIRED',
  'AUTOMATION_BUSY',
  'AUTOMATION_CLOSED',
  'AUTOMATION_STORE_FAILED',
  'AUTOMATION_TICK_FAILED',
  'TRIGGER_DISABLED',
  'GROUP_NOT_ALLOWED',
  'GROUPS_CHANGED',
  'CHAT_ASK',
  'CHAT_PLAN',
  'AI_ANSWER',
  'AI_CLARIFY',
  'AI_INVALID_OUTPUT',
  'AI_TIMEOUT',
  'AI_UNAVAILABLE',
  'INVALID_ARGUMENTS',
  'CAPABILITY_NOT_FOUND',
  'INTERNAL_ERROR'
])

const control = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/
const link = /(?:[a-z][\w+.-]*:\/\/|\b(?:file|data|javascript|mailto):\S|\bwww\.|(?:^|\s)\/\/\S)/i
const credential =
  /(?:\bbearer\s+|\bbasic\s+[a-z0-9+/]{12,}|-----BEGIN |(?:password|passwd|pwd|secret|token|authorization|cookie|api[ _-]?key|access[ _-]?key|private[ _-]?key|密码|密钥|口令|令牌)["']?\s*[:=])/i
const token =
  /\b(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{12,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/i
const stack =
  /(?:\bat\s+.+:\d+:\d+|\bat\s+[\w$.]+\(.+:\d+\)|traceback\s*\(most recent call last\)|\bfile\s+["'].+["'],\s*line\s+\d+)/i

/** Secondary check for accidental disclosure. The provider still has to redact at the source. */
export function isSafeDiagnosticLine(value: string): boolean {
  if (typeof value !== 'string' || value.length > 500 || !value.trim() || control.test(value)) return false
  const text = value.normalize('NFKC')
  return !link.test(text) && !credential.test(text) && !token.test(text) && !stack.test(text)
}

function label(limit: number) {
  const line = z.string().max(limit).refine(isSafeDiagnosticLine).trim()
  return z.strictObject({ zh: line, en: line })
}
const entry = z.strictObject({
  title: label(80),
  suggestion: label(240).optional(),
  retryable: z.boolean().optional()
})

/** Validate before opening a store and copy static text so later edits cannot change a running host. */
export function validateErrorCatalog(errors: ErrorCatalog = {}): ErrorCatalog {
  if (
    !errors ||
    typeof errors !== 'object' ||
    (Object.getPrototypeOf(errors) !== Object.prototype && Object.getPrototypeOf(errors) !== null)
  )
    throw Error('业务错误目录必须是普通对象')
  const catalog: ErrorCatalog = {}
  for (const [code, value] of Object.entries(errors)) {
    if (!/^[A-Z][A-Z0-9_]{0,47}$/.test(code) || reserved.has(code))
      throw Error('业务错误码格式无效或与系统保留码冲突')
    const parsed = entry.safeParse(value)
    if (!parsed.success) throw Error('业务错误说明无效 ' + code)
    catalog[code] = parsed.data
  }
  return catalog
}

// Never inspect arbitrary thrown values for names, messages, stack traces or a similarly named code.
const codes = new WeakMap<object, string>()
export class ToolError extends Error {
  constructor(readonly code: string) {
    super('ToolError')
    this.name = 'ToolError'
    codes.set(this, code)
  }
}

export function registeredCode(error: unknown, catalog: ErrorCatalog) {
  if (!error || typeof error !== 'object') return
  const code = codes.get(error)
  if (typeof code === 'string' && Object.hasOwn(catalog, code)) return code
}
