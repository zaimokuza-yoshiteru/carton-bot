import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { defineFlow, defineTool, type Context, type Role, type Tool } from '../executor'
import type { Monitor } from '../local/monitor'
import type { AutomationDefinition } from '../workspace/automation'

// The same revision is used for both observations, so an unrelated healthy deployment
// cannot satisfy a request. These fixtures are the only data sources.
const revisionByIssue = { 'DEMO-17': 'rev-17', 'DEMO-23': 'rev-23' } as const
const observations = {
  'rev-17': { errors: 'CLEAR', replicas: '3/3' },
  'rev-23': { errors: 'STARTUP_ERROR', replicas: '1/3' }
} as const
const issue = z.strictObject({ issue: z.enum(['DEMO-17', 'DEMO-23']) })
const revision = z.strictObject({ revision: z.enum(['rev-17', 'rev-23']) })
const evidence = z.strictObject({
  errors: z.enum(['CLEAR', 'STARTUP_ERROR']),
  replicas: z.enum(['3/3', '1/3'])
})

const services = {
  teams: { name: 'Teams', role: 'inbox' },
  outlook: { name: 'Outlook', role: 'inbox' },
  jira: { name: 'Jira', role: 'engineering' },
  kibana: { name: 'Kibana', role: 'observe' },
  openshift: { name: 'OpenShift', role: 'platform' }
} as const

function simulatedRead<S extends z.ZodObject>(step: {
  service: keyof typeof services
  action: string
  stage: Tool['carton']['stage']
  actionRole?: Role
  title: string
  en: string
  input: S
  read(params: z.output<S>, ctx: Context): string
}) {
  const { name, role } = services[step.service]
  const tool = 'demo_' + step.service
  return defineTool({
    name: tool + '_' + step.action,
    title: step.title,
    description: '[Demo] ' + step.en,
    input: step.input,
    level: 'read',
    automationOnly: true,
    carton: {
      tool,
      role,
      label: name + ' 演练',
      display: { en: { name: name + ' demo' } },
      action: step.action,
      actionDisplay: { en: step.en },
      actionRole: step.actionRole,
      stage: step.stage
    },
    async handler(params, ctx) {
      await sleep(600, undefined, { signal: ctx.signal })
      return step.read(params, ctx)
    }
  })
}

export function inquiryDemos(getMonitor: () => Monitor) {
  const jira = simulatedRead({
    service: 'jira',
    action: 'issue',
    stage: 1,
    title: '定位 Jira 版本',
    en: 'Find the revision in Jira',
    input: issue,
    read: ({ issue }) => revisionByIssue[issue]
  })
  const kibana = simulatedRead({
    service: 'kibana',
    action: 'errors',
    stage: 4,
    title: '查 Kibana 错误',
    en: 'Check Kibana errors in the last 5 minutes',
    input: revision,
    read: ({ revision }) => observations[revision].errors
  })
  const openshift = simulatedRead({
    service: 'openshift',
    action: 'replicas',
    stage: 5,
    title: '核对 OpenShift 副本',
    en: 'Check ready replicas in OpenShift',
    input: revision,
    read: ({ revision }) => observations[revision].replicas
  })

  function conclude(
    { errors, replicas }: z.output<typeof evidence>,
    { traceId }: Context,
    readyCode: 'DEMO_THREAD_REPLIED' | 'DEMO_DRAFT_READY'
  ) {
    const healthy = errors === 'CLEAR' && replicas === '3/3'
    const code = healthy ? readyCode : 'DEMO_ROLLOUT_STALLED'
    const monitor = getMonitor()
    monitor.recordUsage(
      traceId,
      'executor',
      healthy
        ? { inputTokens: 512, outputTokens: 128, amount: 0.1, unit: 'Credits' }
        : { inputTokens: 640, outputTokens: 160, amount: 0.2, unit: 'Credits' },
      true
    )
    monitor.system(code, healthy ? 'info' : 'warn', { traceId, taskId: monitor.tasks.get(traceId)?.id })
    return code
  }

  const thread = z.strictObject({ ref: z.literal('thread-17') })
  const mail = z.strictObject({ ref: z.literal('mail-23') })
  const message = simulatedRead({
    service: 'teams',
    action: 'message',
    stage: 0,
    title: '读取 Teams 提问',
    en: 'Read the question in Teams',
    input: thread,
    read: () => 'DEMO-17'
  })
  const email = simulatedRead({
    service: 'outlook',
    action: 'read',
    stage: 0,
    title: '读取 Outlook 发布请求',
    en: 'Read the release request in Outlook',
    input: mail,
    read: () => 'DEMO-23'
  })
  const reply = simulatedRead({
    service: 'teams',
    action: 'reply',
    stage: 6,
    actionRole: 'feedback',
    title: '模拟回复原会话',
    en: 'Simulate a reply in the original thread',
    input: thread.extend(evidence.shape),
    read: (params, ctx) => conclude(params, ctx, 'DEMO_THREAD_REPLIED')
  })
  const draft = simulatedRead({
    service: 'outlook',
    action: 'draft',
    stage: 6,
    actionRole: 'feedback',
    title: '核对发布条件并拟定回复',
    en: 'Check release readiness and draft a reply',
    input: mail.extend(evidence.shape),
    read: (params, ctx) => conclude(params, ctx, 'DEMO_DRAFT_READY')
  })

  function investigation(
    name: string,
    title: string,
    input: typeof thread | typeof mail,
    start: Tool,
    end: Tool
  ) {
    return defineFlow({
      name,
      title,
      description: '本机模拟，仅读取示例数据，不向外发送消息。',
      input,
      steps: [
        { id: 'request', tool: start.name, args: (params) => params },
        { id: 'issue', tool: jira.name, args: (_, results) => ({ issue: results.request }) },
        { id: 'errors', tool: kibana.name, args: (_, results) => ({ revision: results.issue }) },
        { id: 'replicas', tool: openshift.name, args: (_, results) => ({ revision: results.issue }) },
        {
          id: 'conclusion',
          tool: end.name,
          args: ({ ref }, { errors, replicas }) => ({ ref, errors, replicas }),
          verify: (result) => result === 'DEMO_THREAD_REPLIED' || result === 'DEMO_DRAFT_READY'
        }
      ]
    })
  }
  const teams = investigation('demo_teams', 'Teams 恢复确认', thread, message, reply)
  const outlook = investigation('demo_outlook', 'Outlook 发布受阻', mail, email, draft)
  const automations: AutomationDefinition[] = [
    {
      id: teams.name,
      type: 'flow',
      name: teams.name,
      demo: true,
      feedback: true,
      event: { source: 'demo_teams', code: 'MESSAGE_SEEN' },
      defaultSchedule: { kind: 'event' },
      collection: {
        groups: [
          { id: 'ops', title: { zh: '运维群', en: 'Operations' } },
          { id: 'design', title: { zh: '设计群', en: 'Design' } }
        ]
      },
      title: { zh: teams.title, en: 'Teams recovery check' },
      description: {
        zh: '从聊天中的 Jira 工单查 Kibana 日志和 OpenShift 副本，约 3 秒。',
        en: 'Follow a Jira issue from chat to Kibana logs and OpenShift replicas in about 3 seconds.'
      },
      guide: {
        input: { zh: 'DEMO-17 发布后服务恢复了吗？', en: 'Has the service recovered after release DEMO-17?' },
        expected: {
          zh: '近 5 分钟无新增错误，3/3 副本可用。在原会话模拟回复已恢复。',
          en: 'No new errors in 5 minutes and 3/3 replicas ready. A simulated reply confirms recovery in the thread.'
        }
      },
      args: () => ({ ref: 'thread-17' })
    },
    {
      id: outlook.name,
      type: 'flow',
      name: outlook.name,
      demo: true,
      title: { zh: outlook.title, en: 'Outlook release blocked' },
      description: {
        zh: '根据邮件中的 Jira 工单核对日志和副本，模拟发布前检查，约 3 秒。',
        en: 'Use a Jira issue from an email to check logs and replicas before release in about 3 seconds.'
      },
      guide: {
        input: { zh: 'DEMO-23 可以继续发布吗？', en: 'Can release DEMO-23 proceed?' },
        expected: {
          zh: '仅 1/3 副本可用，发布受阻。查日志 DEMO_ROLLOUT_STALLED，先排查启动错误。邮件未发送。',
          en: 'Only 1/3 replicas ready. Release blocked. Find DEMO_ROLLOUT_STALLED and investigate startup errors. No email sent.'
        }
      },
      args: () => ({ ref: 'mail-23' })
    }
  ]
  return {
    tools: [message, email, jira, kibana, openshift, reply, draft],
    flows: [teams, outlook],
    automations
  }
}
