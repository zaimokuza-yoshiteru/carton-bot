import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Executor, type ExecutionResult } from '../executor'
import { InputError, type Monitor } from '../local/monitor'
import { isDirect, plan, type Model } from './planner'
import type { Conversation, Turn, Field } from './contracts'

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
const decide = state.extend({ id: z.string().min(1).max(128), decision: z.enum(['approved', 'rejected']) })
type Session = { turns: Turn[]; busy: boolean; running?: Conversation['running']; lastSeen: number }
const messages: Record<string, string> = {
  INVALID_ARGUMENTS: '参数不符合工具定义。请从可用能力中检查字段，再提交。',
  CAPABILITY_NOT_FOUND: '当前没有这个能力或尚未获得授权。',
  AI_UNAVAILABLE: '模型不可用，请检查适配器配置和登录状态。本机指令仍可使用。',
  AI_TIMEOUT: '模型响应超时，本轮没有调用工具。',
  AI_INVALID_OUTPUT: '模型未给出可验证的操作，本轮没有调用工具。',
  EXECUTION_FAILED: '未能确认执行结果，请先查看轨迹和审计记录。'
}

export function withChat(registry: ReturnType<Executor['registry']>) {
  return {
    v: 1,
    sources: [...registry.sources, { id: 'chat_entry', name: '工作台对话' }],
    tools: [
      ...registry.tools,
      {
        id: 'carton_chat',
        name: '对话助手',
        role: 'insight',
        actions: [
          ['ask', '接收问题', 0],
          ['plan', '选择能力', 2],
          ['answer', '回应问题', 6]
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
      readonly approvalRequired: boolean
      readonly dryRun: boolean
      setApproval(required: boolean): void
    },
    private model?: Model
  ) {}

  private view(session: Session): Conversation {
    return {
      turns: session.turns,
      model: !!this.model,
      dryRun: this.policy.dryRun,
      approvalRequired: this.policy.approvalRequired,
      busy: session.busy,
      running: session.running,
      capabilities: this.executor.catalog().map(({ input, ...cap }) => ({ ...cap, fields: fields(input) }))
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
        turn.pending = undefined
        turn.status = 'rejected'
        turn.text = '确认已过期，当前步骤未执行。已完成的步骤不会回滚，请先核对记录。'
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
      waiting.pending = undefined
      waiting.text = '正在处理确认结果…'
      action = this.executor
        .decide(data.data.id, data.data.decision, sessionId)
        .then((result) => this.apply(waiting, result))
        .catch(() =>
          this.apply(waiting, {
            traceId: waiting.traceId,
            status: 'failed',
            text: messages.EXECUTION_FAILED,
            code: 'EXECUTION_FAILED'
          })
        )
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

  private async run(sessionId: string, session: Session, question: string) {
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
        session.turns,
        this.executor.catalog(),
        (entry) => this.executor.validate(entry),
        this.model,
        this.controller.signal
      )
      if (intent.type === 'answer' || intent.type === 'clarify') {
        turn.text = intent.type === 'answer' ? intent.text : intent.question
        turn.options = intent.type === 'clarify' ? intent.options : undefined
        turn.code = intent.type === 'answer' ? 'AI_ANSWER' : 'AI_CLARIFY'
        step('answer', turn.code, 'completed')
      } else {
        if (!this.executor.validate(intent)) throw Error('CAPABILITY_NOT_FOUND')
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
        !turn.action && error instanceof Error && Object.hasOwn(messages, error.message)
          ? error.message
          : 'EXECUTION_FAILED'
      turn.text = messages[turn.code]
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
