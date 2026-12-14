import { catalog, stages } from '../core/catalog'
import { flows, type FlowStep, type Workflow } from '../simulator/workflows'

export type Step = FlowStep & {
  fault?: 'conflict' | 'timeout' | 'offline' | 'delivery'
}

const workflowScenarios = Object.fromEntries(
  Object.entries(flows).map(([key, tool]) => [key, [tool.name, tool.description, tool.id]])
) as Record<keyof typeof flows, [string, string, string]>

export const scenarios = {
  ...workflowScenarios,
  pr: ['Teams · PR 审批', '等待你确认后模拟批准并引用回复。', 'teams'],
  mail: ['Outlook · 邮件摘要', '归纳邮件往来，生成本地摘要。', 'outlook'],
  issue: ['Jira · 新指派问题', '关联 Confluence 资料，生成排查建议。', 'jira'],
  changed: ['PR 提交已变更', '模拟确认后版本变化，审批必须停止。', 'bitbucket'],
  reply: ['Teams 回复失败', '审批核验通过，单独重试引用回复。', 'teams'],
  timeout: ['AI 分析超时', '保留上下文，从失败的推理步骤恢复。', 'devin'],
  offline: ['采集器离线', '模拟收件箱会话过期与重新连接。', 'outlook'],
  skill: ['Skill 候选生成', '模拟复盘和生成草稿，不会发布。', 'skills']
} as const

export type Scenario = keyof typeof scenarios
export type Launch = Scenario | 'parallel' | 'workflows'
export const repo = 'demo-service'
export const revision = 'a12bc34'

export function plan(scenario: Scenario, number: number) {
  const pr = '#' + number
  const steps: Step[] = []
  function add(op: string, stage: number, title: string, summary: string, fault?: Step['fault']) {
    const binding = catalog.get(op)
    if (!binding || binding.connector.planned || !stages[stage]) throw Error('未注册的步骤：' + op)
    steps.push({ op, stage, title, summary, fault })
  }
  let name: string
  let result: string
  let confirmation: Workflow['confirmation']
  if (Object.hasOwn(flows, scenario)) {
    const tool = flows[scenario as keyof typeof flows]
    const workflow = tool.workflow
    name = tool.name + ' · ' + number
    result = workflow.result
    confirmation = workflow.confirmation
    if (!workflow.steps.some((step) => step.op === tool.id + '.prepare'))
      throw Error('缺少流程入口：' + tool.id)
    for (const step of workflow.steps) {
      const requiresGrant = catalog.get(step.op)?.capability.kind === 'approval'
      if (requiresGrant && (!confirmation || steps.at(-1)?.op !== 'bot.confirm'))
        throw Error('缺少操作确认：' + step.op)
      add(step.op, step.stage, step.title, step.summary)
    }
    if (
      steps.some(
        (step, index) =>
          step.op === 'bot.confirm' && catalog.get(steps[index + 1]?.op)?.capability.kind !== 'approval'
      )
    ) {
      throw Error('确认必须绑定下一次操作：' + tool.id)
    }
  } else if (scenario === 'mail' || scenario === 'offline') {
    name = '汇总项目周报邮件'
    add(
      'outlook.inbox',
      0,
      '接收新邮件',
      '收到「本周迭代进展」',
      scenario === 'offline' ? 'offline' : undefined
    )
    add('outlook.thread', 1, '读取邮件往来', '关联同主题的 4 封邮件')
    add('devin.summarize', 2, '生成邮件摘要', '提取里程碑与后续行动')
    add('bot.result', 6, '保存摘要', '只保存到本地，不发送邮件')
    result = '周报摘要：接口联调完成，周五前需补充回归报告。'
  } else if (scenario === 'issue') {
    name = '分析 Jira 问题 DEMO-' + number
    add('jira.assigned', 0, '接收指派事件', '收到新的通知模块问题')
    add('jira.issue', 1, '查看问题详情', '读取复现步骤及关联工单')
    add('confluence.search', 1, '检索项目文档', '匹配《通知回调排查指南》')
    add('devin.summarize', 2, '生成排查建议', '整理回调状态与排查顺序')
    add('bot.result', 6, '保存建议', '未修改 Jira 工单')
    result = '建议先核对请求编号，再对照回调时间线。'
  } else if (scenario === 'skill') {
    name = '复盘 PR 处理经验'
    add('bot.result', 1, '载入示例轨迹', '读取 3 条模拟审批记录')
    add('devin.summarize', 2, '提取重复步骤', '识别回复失败的共同处理方法')
    add('bot.draft', 6, '生成候选 Skill', '不改变权限，不自动发布')
    result = '候选草稿：已核验批准时，仅重试回复。未发布。'
  } else {
    name = '审批 PR ' + pr
    add('teams.mentions', 0, '收到 Teams 提及', '示例用户：@我 请看一下 PR ' + pr)
    add('teams.thread', 1, '构建上下文', '合并 10 秒内补充内容，关联 15 分钟内的 8 条消息')
    add(
      'devin.classify',
      2,
      '识别审批请求',
      '识别为 PR 审批请求，不代表已通过代码审查',
      scenario === 'timeout' ? 'timeout' : undefined
    )
    add('bitbucket.pr', 2, '读取 PR 变更', repo + ' · ' + pr + ' · ' + revision)
    add('bot.confirm', 3, '等待人工确认', '请确认是否模拟批准 ' + pr + ' 的当前提交')
    add(
      'bitbucket.approve',
      4,
      '校验版本并批准',
      '核对确认范围及提交版本 ' + revision,
      scenario === 'changed' ? 'conflict' : undefined
    )
    add('bitbucket.verify', 5, '核验审批状态', '回读 ' + pr + ' 的审批状态')
    add(
      'teams.reply',
      6,
      '引用原消息回复',
      '已核验批准，准备回复 Approved。',
      scenario === 'reply' ? 'delivery' : undefined
    )
    result = pr + ' 已模拟批准并引用回复 Approved。'
  }
  return { name, result, steps, confirmation }
}
