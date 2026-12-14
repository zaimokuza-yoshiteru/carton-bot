import { z } from 'zod'
import { defineFlow, defineTool, type Context, type Role } from '../executor'
import { digest } from '../executor/store'
import type { AutomationDefinition } from '../workspace/automation'

type Stage = 'sit' | 'uat'
type Reference = Readonly<{ source: string; eventId: string }>
type Target = Reference & Readonly<{ revision: string }>
type Job = Target & Readonly<{ idempotencyKey: string }>
type State = 'missing' | 'running' | 'succeeded' | 'failed' | 'unknown'

/** All network access belongs to the registered adapter. Respect ctx.signal and the original event owner. */
export interface ReleaseAdapter {
  id: string
  source: string
  code: string
  version: string
  /** Opt into receiving registered events at startup. A personal stop still wins. */
  defaultSchedule?: { kind: 'event' } | { kind: 'manual' }
  credentials?: readonly string[]
  /** Skip the submission tool entirely for these stages, including on missing records. */
  trackOnly?: readonly Stage[]
  everyMs?: number
  timeoutMs?: number
  /** Check the authoritative event, owner and permitted target. Return an immutable revision or deny. */
  resolve(ref: Reference, ctx: Context): Promise<string | undefined>
  /** Only a verified absence is 'missing'. Errors, stale reads and ambiguities must never return 'missing'. */
  state(job: Job, stage: Stage, ctx: Context): Promise<State>
  /** Atomically accept this exact revision once per job key, including a last check of release gates. */
  submit?(job: Job, stage: Stage, ctx: Context): Promise<void>
  gate(target: Target, ctx: Context): Promise<'waiting' | 'approved' | 'rejected'>
  receipt?(job: Job, ctx: Context): Promise<'missing' | 'sent' | 'unknown'>
  /** Issue one success receipt to the original thread using the job key. */
  send?(job: Job, ctx: Context): Promise<void>
}

const token = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
const input = z.strictObject({ eventId: token })
const target = input.extend({ revision: token })
type Params = z.output<typeof target>
const args = ({ eventId }: z.output<typeof input>, results: Readonly<Record<string, string>>) => ({
  eventId,
  revision: results.ticket
})

/** Add the returned tools, flows and automations to a trusted workspace plugin. */
export function defineReleaseAutomation(adapter: ReleaseAdapter) {
  const { id, source, code, credentials, everyMs = 60_000, timeoutMs = 6 * 3600_000 } = adapter
  if (!/^[a-z][a-z0-9_]{0,23}$/.test(id) || !adapter.version.trim()) throw Error('发布流程标识或版本无效')
  const trackOnly = new Set(adapter.trackOnly ?? [])
  if ([...trackOnly].some((stage) => stage !== 'sit' && stage !== 'uat')) throw Error('未知的发布阶段')
  const submitJob = adapter.submit?.bind(adapter)
  const send = adapter.send?.bind(adapter)
  const checkReceipt = adapter.receipt?.bind(adapter)
  if (!!send !== !!checkReceipt) throw Error('发送回执需同时提供 send 和 receipt')
  const wait = { everyMs, timeoutMs }
  // Bind recovery and personally enabled triggers to the exact delivery and submission capabilities.
  const version = digest([adapter.version, [...trackOnly].sort(), !!send, credentials ?? [], wait])
  function meta(
    action: string,
    title: string,
    en: string,
    stage: 0 | 1 | 2 | 3 | 4 | 5 | 6,
    actionRole: Role
  ) {
    return {
      name: id + '_' + action,
      title,
      description: title,
      version,
      credentials,
      automationOnly: true,
      carton: {
        tool: id,
        label: '发布 · ' + id,
        display: { en: { name: 'Release · ' + id } },
        role: 'release' as const,
        action,
        actionDisplay: { en },
        stage,
        actionRole
      }
    }
  }
  function job({ eventId, revision }: Params, action: Stage | 'receipt'): Job {
    return { source, eventId, revision, idempotencyKey: digest([source, code, eventId, revision, action]) }
  }
  async function verifyOwner({ eventId, revision }: Params, ctx: Context) {
    if ((await adapter.resolve({ source, eventId }, ctx)) !== revision) throw Error('工单已变更')
  }
  const ticket = defineTool({
    ...meta('ticket', '核实工单', 'Verify issue', 0, 'inbox'),
    input,
    level: 'read',
    async handler({ eventId }, ctx) {
      return token.parse(await adapter.resolve({ source, eventId }, ctx))
    }
  })
  function deployment(stage: Stage) {
    const sit = stage === 'sit'
    const label = stage.toUpperCase()
    const state = (params: Params, ctx: Context) => adapter.state(job(params, stage), stage, ctx)
    const started = (status: State) => status === 'running' || status === 'succeeded'
    const inspect = defineTool({
      ...meta('check_' + stage, '核对 ' + label + ' 进度', 'Check ' + label, sit ? 2 : 5, 'quality'),
      input: target,
      level: 'read',
      handler: state
    })
    const observe = {
      id: 'check_' + stage,
      tool: inspect.name,
      args,
      wait: { ...wait, until: (s: string) => s === 'succeeded' || s === 'failed' },
      verify: (s: string) => s === 'succeeded'
    }
    if (trackOnly.has(stage)) return { tools: [inspect], steps: [observe] }
    if (!submitJob) throw Error('发起部署需要 submit')
    const submit = defineTool({
      ...meta('start_' + stage, '发起或跟踪 ' + label, 'Start or track ' + label, sit ? 1 : 4, 'engineering'),
      input: target,
      level: 'write',
      resources: [id],
      confirm: ({ eventId, revision }) => ['发起或跟踪 ' + label, source, eventId, revision],
      async handler(params, ctx) {
        await verifyOwner(params, ctx)
        if (
          !sit &&
          ((await adapter.state(job(params, 'sit'), 'sit', ctx)) !== 'succeeded' ||
            (await adapter.gate({ source, ...params }, ctx)) !== 'approved')
        )
          throw Error('尚未放行')
        const current = await state(params, ctx)
        if (started(current)) return 'TRACKING'
        if (current !== 'missing') throw Error('无法确定是否已发起')
        ctx.signal.throwIfAborted()
        await submitJob(job(params, stage), stage, ctx)
        return 'TRACKING'
      },
      async reconcile(params, ctx) {
        await verifyOwner(params, ctx)
        return started(await state(params, ctx)) ? 'TRACKING' : undefined
      }
    })
    return {
      tools: [submit, inspect],
      steps: [{ id: 'start_' + stage, tool: submit.name, args }, observe]
    }
  }
  const sit = deployment('sit')
  const gate = defineTool({
    ...meta('gate', '核对放行状态', 'Check release gate', 3, 'release'),
    input: target,
    level: 'read',
    handler: (params, ctx) => adapter.gate({ source, ...params }, ctx)
  })
  const uat = deployment('uat')
  const receipt =
    send && checkReceipt
      ? defineTool({
          ...meta('receipt', '发送完成回执', 'Send receipt', 6, 'feedback'),
          input: target,
          level: 'send',
          resources: [id],
          confirm: ({ eventId, revision }) => ['向原工单发送完成回执', source, eventId, revision],
          async handler(params, ctx) {
            await verifyOwner(params, ctx)
            const ref = job(params, 'receipt')
            const current = await checkReceipt(ref, ctx)
            if (current === 'sent') return 'SENT'
            if (
              current !== 'missing' ||
              (await adapter.state(job(params, 'uat'), 'uat', ctx)) !== 'succeeded'
            )
              throw Error('回执或发布记录无法核实')
            ctx.signal.throwIfAborted()
            await send(ref, ctx)
            return (await checkReceipt(ref, ctx)) === 'sent' ? 'SENT' : 'UNKNOWN'
          },
          async reconcile(params, ctx) {
            await verifyOwner(params, ctx)
            return (await checkReceipt(job(params, 'receipt'), ctx)) === 'sent' ? 'SENT' : undefined
          }
        })
      : undefined
  const action = (stage: Stage) => (trackOnly.has(stage) ? '跟踪' : '发起或跟踪')
  const label = (stage: Stage) => (trackOnly.has(stage) ? 'Track' : 'Start or track')
  const flow = defineFlow({
    name: id,
    title: '工单发布 · ' + id,
    description:
      action('sit') + ' SIT → 等待放行 → ' + action('uat') + ' UAT' + (receipt ? ' → 发送回执。' : '。'),
    input,
    version,
    steps: [
      { id: 'ticket', tool: ticket.name, args: (params) => params },
      ...sit.steps,
      {
        id: 'gate',
        tool: gate.name,
        args,
        wait: { ...wait, until: (s) => s === 'approved' || s === 'rejected' },
        verify: (s) => s === 'approved'
      },
      ...uat.steps,
      ...(receipt ? [{ id: 'receipt', tool: receipt.name, args, verify: (s: string) => s === 'SENT' }] : [])
    ]
  })
  const automations: AutomationDefinition[] = [
    {
      id,
      type: 'flow',
      name: flow.name,
      version,
      eventOnly: true,
      event: { source, code },
      defaultSchedule: adapter.defaultSchedule,
      feedback: !!receipt,
      title: { zh: flow.title, en: 'Release · ' + id },
      description: {
        zh: flow.description,
        en:
          label('sit') +
          ' SIT → Wait for release → ' +
          label('uat') +
          ' UAT' +
          (receipt ? ' → Send receipt.' : '.')
      },
      args: ({ eventId }) => ({ eventId })
    }
  ]
  return {
    tools: [ticket, ...sit.tools, gate, ...uat.tools, ...(receipt ? [receipt] : [])],
    flows: [flow],
    automations
  }
}
