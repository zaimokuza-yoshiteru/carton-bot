import type { Locale } from '../src/i18n'
import zh from '../src/locales/zh/service'
import en from '../src/locales/en/service'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Executor, type ExecutionResult, type ErrorCatalog } from '../executor'
import { findDiagnostic, diagnosticKeySchema } from './diagnostics'
import { InputError, type Monitor } from '../local/monitor'
import { isDirect, plan, type Model } from './planner'
import type { Conversation, Turn, Field } from './contracts'
import type { AutomationRun } from '../src/core/automation'

function fields(input: Record<string, unknown>): Field[] {
  const required = new Set(Array.isArray(input.required) ? input.required : [])
  return Object.entries(input.properties ?? {}).map(([name, schema]) => {
    const kind = schema.type
    return {
      name,
      required: required.has(name),
      label: typeof schema.description === 'string' ? schema.description : undefined,
      kind:
        kind === 'string' || kind === 'integer' || kind === 'boolean' || kind === 'number' ? kind : 'json',
      options: kind === 'string' && Array.isArray(schema.enum) ? schema.enum : undefined
    }
  })
}

const state = z.strictObject({ sessionId: z.uuid() })
const ask = state.extend({
  question: z.string().trim().min(1).max(1600),
  expectedApprovalRequired: z.boolean().optional()
})
const approval = state.extend({ approvalRequired: z.boolean() })
const explain = z.union([state.extend({ traceId: z.uuid() }), state.extend({ event: diagnosticKeySchema })])
const decide = state.extend({ id: z.string().min(1).max(128), decision: z.enum(['approved', 'rejected']) })
type Session = { turns: Turn[]; busy: boolean; running?: Conversation['running']; lastSeen: number }
export type ApprovalNotice = { sessionId: string; taskId: string; expiresAt: number }
const errors = new Set([
  'INVALID_ARGUMENTS',
  'CAPABILITY_NOT_FOUND',
  'AI_UNAVAILABLE',
  'AI_TIMEOUT',
  'AI_INVALID_OUTPUT',
  'EXECUTION_FAILED'
])

// Translate host notices only. Leave model answers, tool results and consent previews verbatim.
function displayTurn(turn: Turn, language: Locale, catalog?: ErrorCatalog): Turn {
  if (language === 'zh') return turn
  const suffix = turn.text.includes('不会回滚') ? ' ' + en.priorWrites : ''
  const entry = catalog?.[turn.code]
  if (entry)
    return { ...turn, text: [entry.title.en, entry.suggestion?.en].filter(Boolean).join(' ') + suffix }
  if (!Object.hasOwn(en, turn.code)) return turn
  return { ...turn, text: en[turn.code as keyof typeof en] + suffix }
}

export function withChat(registry: ReturnType<Executor['registry']>) {
  return {
    v: 1,
    sources: [...registry.sources, { id: 'chat_entry', name: '工作台对话' }],
    tools: [
      ...registry.tools,
      {
        id: 'carton_chat',
        name: zh.assistant,
        display: { en: { name: en.assistant } },
        role: 'insight',
        actions: [
          ['ask', zh.ask, 0, { display: { en: en.ask } }],
          ['plan', zh.plan, 2, { display: { en: en.plan } }],
          ['answer', zh.answer, 6, { display: { en: en.answer } }]
        ]
      }
    ]
  }
}

export class Assistant {
  private sessions = new Map<string, Session>()
  private controller = new AbortController()
  stop() {
    this.controller.abort()
  }
  constructor(
    private executor: Executor,
    private monitor: Monitor,
    private policy: {
      readonly errors?: ErrorCatalog
      readonly approvalRequired: boolean
      language(): Locale
      operations: ReadonlyMap<string, string>
      readonly dryRun: boolean
      setApproval(required: boolean): void
      findRun?(id: string): AutomationRun | undefined
    },
    private model?: Model,
    private onApproval?: (event: ApprovalNotice) => void
  ) {}

  // Only a real, session-bound confirmation can create a desktop review card.
  private review(sessionId: string, turn: Turn, expiresAt: number) {
    const taskId = this.monitor.tasks.get(turn.traceId)?.id
    if (!taskId || !this.onApproval) return
    try {
      this.onApproval({ sessionId, taskId, expiresAt })
    } catch {
      this.monitor.system('REVIEW_DELIVERY_FAILED', 'warn', { taskId })
    }
  }

  private view(session: Session): Conversation {
    const language = this.policy.language()
    const words = language === 'en' ? en : zh
    return {
      turns: session.turns.map((turn) => displayTurn(turn, language, this.policy.errors)),
      model: !!this.model,
      dryRun: this.policy.dryRun,
      approvalRequired: this.policy.approvalRequired,
      busy: session.busy,
      running: session.running,
      capabilities: this.executor.catalog().map(({ input, ...cap }) => {
        const op = this.policy.operations.get(cap.name)
        const action = op && this.monitor.registry.operations.get(op)
        const builtin =
          cap.name === 'workspace_check' || cap.name === 'source_status' || cap.name === 'recent_failures'
            ? cap.name
            : undefined
        return {
          ...cap,
          fields: fields(input),
          title: (action && action.display?.[language]) || (builtin ? words[builtin] : cap.title),
          description: builtin ? words[`${builtin}_help`] : cap.description
        }
      })
    }
  }

  async handle(path: string, input: unknown) {
    const parsed = state.passthrough().safeParse(input)
    if (!parsed.success) throw new InputError('INVALID_REQUEST')
    const { sessionId } = parsed.data
    const now = Date.now()
    for (const [key, session] of this.sessions) {
      if (
        !session.busy &&
        now - session.lastSeen > 3600_000 &&
        !session.turns.some((t) => t.pending && t.pending.expiresAt > now)
      )
        this.sessions.delete(key)
    }
    const session: Session = this.sessions.get(sessionId) ?? { turns: [], busy: false, lastSeen: now }
    session.lastSeen = now
    for (const turn of session.turns) {
      if (!session.busy && turn.pending && turn.pending.expiresAt <= now) {
        this.review(sessionId, turn, 0)
        turn.pending = undefined
        turn.status = 'rejected'
        turn.text = zh.CONFIRM_EXPIRED + zh.priorWrites
        turn.code = 'CONFIRM_EXPIRED'
      }
    }
    if (path === '/api/assistant/state' && state.safeParse(input).success) return this.view(session)
    if (path === '/api/assistant/approval') {
      const data = approval.safeParse(input)
      if (!data.success) throw new InputError('INVALID_REQUEST')
      const { approvalRequired } = data.data
      if (this.policy.approvalRequired !== approvalRequired) {
        try {
          this.policy.setApproval(approvalRequired)
        } catch {
          throw new InputError('APPROVAL_SAVE_FAILED', 500)
        }
        this.monitor.system(approvalRequired ? 'APPROVAL_ENABLED' : 'APPROVAL_DISABLED')
      }
      return this.view(session)
    }
    if (session.busy) throw new InputError('SESSION_BUSY', 409)
    const waiting = session.turns.find((turn) => turn.pending)
    if (path === '/api/assistant/clear' && state.safeParse(input).success) {
      if (waiting) throw new InputError('CONFIRM_REQUIRED', 409)
      session.turns = []
      this.sessions.delete(sessionId)
      return this.view(session)
    }
    let action: Promise<void>
    if (path === '/api/assistant/decide') {
      const data = decide.safeParse(input)
      if (!data.success || !waiting?.pending || waiting.pending.id !== data.data.id)
        throw new InputError('INVALID_CONFIRMATION', 409)
      this.review(sessionId, waiting, 0)
      waiting.pending = undefined
      waiting.text = zh.processing
      action = this.executor
        .decide(data.data.id, data.data.decision, sessionId)
        .then((result) => this.apply(waiting, result))
        .catch(() =>
          this.apply(waiting, {
            traceId: waiting.traceId,
            status: 'failed',
            text: zh.EXECUTION_FAILED,
            code: 'EXECUTION_FAILED'
          })
        )
    } else if (path === '/api/assistant/explain') {
      const data = explain.safeParse(input)
      if (!data.success) throw new InputError('INVALID_REQUEST')
      if (!this.model) throw new InputError('AI_UNAVAILABLE', 409)
      if (waiting) throw new InputError('CONFIRM_REQUIRED', 409)
      const event = 'event' in data.data ? findDiagnostic(this.monitor, data.data.event) : undefined
      const run =
        'traceId' in data.data
          ? this.policy.findRun?.(data.data.traceId)
          : event && { status: event.status ?? event.level, code: event.code, op: event.op, wait: undefined }
      if (!run) throw new InputError('RUN_EXPIRED', 409)
      if (this.sessions.size >= 32 && !this.sessions.has(sessionId))
        throw new InputError('SESSION_LIMIT', 429)
      // Only trusted status fields, never a reporter's message, target, approval details or credentials.
      const facts = JSON.stringify({
        status: run.status,
        code: run.code,
        op: run.op,
        polls: run.wait?.polls,
        elapsedMs: run.wait?.elapsedMs
      })
      const prompt =
        this.policy.language() === 'en'
          ? 'Explain this status and suggest read-only checks. Separate known facts from guesses. No actions. '
          : '请解释以下状态，区分已知事实和推测，建议下一步只读检查。不要执行操作。'
      this.sessions.set(sessionId, session)
      action = this.run(sessionId, session, prompt + facts, true)
    } else if (path === '/api/assistant/ask') {
      const data = ask.safeParse(input)
      if (!data.success) throw new InputError('INVALID_REQUEST')
      // A stale tab may still promise a confirmation card. Never run under an unexpected policy.
      const expected = data.data.expectedApprovalRequired
      if (expected !== undefined && expected !== this.policy.approvalRequired)
        throw new InputError('APPROVAL_CHANGED', 409)
      if (waiting) throw new InputError('CONFIRM_REQUIRED', 409)
      if (this.sessions.size >= 32 && !this.sessions.has(sessionId))
        throw new InputError('SESSION_LIMIT', 429)
      this.sessions.set(sessionId, session)
      action = this.run(sessionId, session, data.data.question)
    } else throw new InputError('INVALID_REQUEST')
    // Long calls continue server-side. Clients poll state, never replay the original POST.
    session.busy = true
    let timer: NodeJS.Timeout | undefined
    const done = action.finally(() => {
      session.busy = false
      session.running = undefined
      session.lastSeen = Date.now()
      const turn = session.turns.at(-1)
      if (turn?.pending) this.review(sessionId, turn, turn.pending.expiresAt)
    })
    try {
      await Promise.race([
        done,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 250)
        })
      ])
    } finally {
      clearTimeout(timer)
    }
    return this.view(session)
  }

  private apply(turn: Turn, result: ExecutionResult) {
    turn.status = result.status
    turn.pending = result.pending
    turn.code = result.code
    turn.text = result.text
  }

  private async run(sessionId: string, session: Session, question: string, explainOnly = false) {
    const traceId = randomUUID()
    let seq = 0
    const step = (action: string, code: string, status = 'running') =>
      this.monitor.accept({
        v: 1,
        kind: 'step',
        source: 'chat_entry',
        op: 'carton_chat.' + action,
        code,
        traceId,
        seq: ++seq,
        status,
        eventId: randomUUID()
      })
    step('ask', 'CHAT_ASK')
    step('plan', 'CHAT_PLAN')
    session.running = { traceId, question }
    const turn: Turn = { traceId, at: Date.now(), question, text: '', code: '', status: 'completed' }
    try {
      const intent = await plan(
        question,
        explainOnly ? [] : session.turns,
        explainOnly ? [] : this.executor.catalog(),
        (entry) => !explainOnly && this.executor.validate(entry),
        this.model,
        this.controller.signal,
        this.policy.language(),
        (usage) => this.monitor.recordUsage(traceId, 'chat_entry', usage)
      )
      if (intent.type === 'answer' || intent.type === 'clarify') {
        turn.text = intent.type === 'answer' ? intent.text : intent.question
        turn.options = intent.type === 'clarify' ? intent.options : undefined
        turn.code = intent.type === 'answer' ? 'AI_ANSWER' : 'AI_CLARIFY'
        step('answer', turn.code, 'completed')
      } else {
        if (explainOnly || !this.executor.validate(intent)) throw Error('CAPABILITY_NOT_FOUND')
        turn.action = intent.name
        this.apply(
          turn,
          await this.executor.invoke(intent, {
            traceId,
            sessionId,
            entry: 'chat',
            startSeq: seq,
            actor: !this.model || isDirect(question) ? 'human' : 'ai'
          })
        )
      }
    } catch (error) {
      turn.status = 'failed'
      turn.code =
        !turn.action && error instanceof Error && errors.has(error.message)
          ? error.message
          : 'EXECUTION_FAILED'
      turn.text = zh[turn.code as keyof typeof zh]
      const last = this.monitor.tasks.get(traceId)?.events.at(-1)
      if (last?.status === 'running' || last?.status === 'waiting') {
        seq = last.sequence
        step('answer', turn.code, 'failed')
      }
    }
    session.turns.push(turn)
    if (session.turns.length > 40) session.turns.shift()
  }
}
