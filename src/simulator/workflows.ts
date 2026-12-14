import type { Connector, Role } from '../core/catalog'

export type FlowStep = {
  op: string
  stage: number
  title: string
  summary: string
}

export type Workflow = {
  steps: FlowStep[]
  result: string
  confirmation?: { title: string; scope: string }
}

function flow(
  role: Role,
  id: string,
  name: string,
  description: string,
  workflow: Workflow
): Connector & { workflow: Workflow } {
  return {
    role,
    id,
    name,
    description,
    workflow,
    icon: 'bot',
    capabilities: [{ id: 'prepare', name: '准备流程参数', kind: 'local' }]
  }
}

export const flows = {
  deploy: flow(
    'release',
    'app-rollout',
    '应用部署',
    '将示例服务发布到测试环境，检查接口与日志，最后回复发起人。',
    {
      confirmation: { title: '确认模拟部署示例服务？', scope: 'staging · demo-service · v2.8.1' },
      steps: [
        { op: 'teams.mentions', stage: 0, title: '接收发布请求', summary: '收到示例服务测试环境发布申请' },
        {
          op: 'app-rollout.prepare',
          stage: 1,
          title: '核对发布清单',
          summary: '核对目标环境、制品版本和验收项目'
        },
        { op: 'devin.classify', stage: 2, title: '识别发布范围', summary: '仅限 staging 的示例服务' },
        { op: 'bot.confirm', stage: 3, title: '等待部署确认', summary: '需确认目标环境和制品版本' },
        {
          op: 'openshift.rollout',
          stage: 4,
          title: '模拟容器部署',
          summary: '在 staging 模拟滚动发布 v2.8.1'
        },
        { op: 'smoke.check', stage: 5, title: '运行冒烟测试', summary: '检查健康状态与通知回调，3 项通过' },
        { op: 'kibana.search', stage: 5, title: '检查发布后日志', summary: '新版本未出现新增异常' },
        { op: 'teams.reply', stage: 6, title: '反馈部署结果', summary: '引用申请，回复测试环境验收结果' }
      ],
      result: '示例服务 v2.8.1 已模拟部署到 staging，接口与日志检查通过。'
    }
  ),
  batch: flow('batch', 'nightly', '每日同步', '准备同步批次，确认后模拟跑批、校验并归档。', {
    confirmation: { title: '确认模拟运行同步批次？', scope: 'staging · 每日同步 · SYNC-01' },
    steps: [
      { op: 'outlook.inbox', stage: 0, title: '收到跑批申请', summary: '收到 staging 每日同步申请' },
      {
        op: 'nightly.prepare',
        stage: 1,
        title: '检查批次依赖',
        summary: '输入文件就绪，批次 SYNC-01 尚未运行'
      },
      { op: 'bot.confirm', stage: 3, title: '等待跑批确认', summary: '请核对环境与批次' },
      {
        op: 'batch-runner.run',
        stage: 4,
        title: '模拟运行 Batch',
        summary: '模拟运行 SYNC-01，处理 1,248 条'
      },
      { op: 'reconcile.compare', stage: 5, title: '核对同步结果', summary: '输入输出各 1,248 条，差异为 0' },
      { op: 'bot.result', stage: 6, title: '归档批次结果', summary: '保存本地校验报告' }
    ],
    result: '每日同步模拟完成，1,248 条校验一致。'
  }),
  logs: flow('observe', 'incident', '异常排查', '根据请求编号关联日志，生成故障摘要。', {
    steps: [
      { op: 'jira.assigned', stage: 0, title: '收到超时工单', summary: '通知回调超时，需要排查原因' },
      {
        op: 'incident.prepare',
        stage: 1,
        title: '提取请求编号',
        summary: '提取样例请求编号 DEMO-028 与近 15 分钟时间窗'
      },
      { op: 'kibana.search', stage: 1, title: '检索 Kibana', summary: '关联到 3 条下游超时记录' },
      { op: 'devin.summarize', stage: 2, title: '归纳异常原因', summary: '按调用时间线整理异常片段' },
      { op: 'bot.result', stage: 6, title: '保存排查报告', summary: '保存脱敏后的示例摘要' }
    ],
    result: '示例请求 DEMO-028 出现下游超时，建议核对依赖服务延迟。'
  })
}

export type FlowId = keyof typeof flows
export const scenarioForFlow = new Map((Object.keys(flows) as FlowId[]).map((key) => [flows[key].id, key]))

function reserve(role: Role, group: string, entries: [string, string, string][]): Connector[] {
  return entries.map(([id, name, description]) => ({
    role,
    id,
    name,
    description,
    group: group.split('/'),
    planned: true,
    capabilities: []
  }))
}

export const workflows: Connector[] = [
  {
    id: 'kibana',
    name: 'Kibana',
    role: 'observe',
    icon: 'read',
    description: '按请求编号、服务和时间范围检索示例日志。',
    capabilities: [{ id: 'search', name: '检索服务日志', kind: 'read' }]
  },
  {
    id: 'openshift',
    name: 'OpenShift',
    role: 'platform',
    description: '确认目标环境和制品后模拟容器部署。',
    capabilities: [{ id: 'rollout', name: '滚动发布', kind: 'approval' }]
  },
  {
    id: 'batch-runner',
    name: 'Batch',
    role: 'batch',
    icon: 'local',
    description: '对指定环境和批次模拟执行一次批处理。',
    capabilities: [{ id: 'run', name: '运行批次', kind: 'approval' }]
  },
  {
    id: 'smoke',
    name: '冒烟测试',
    role: 'quality',
    icon: 'verify',
    description: '核验新版本核心接口的模拟测试结果。',
    capabilities: [{ id: 'check', name: '检查接口结果', kind: 'read' }]
  },
  {
    id: 'reconcile',
    name: '数据校验',
    role: 'data',
    icon: 'verify',
    description: '比较批次输入、输出条数与差异。',
    capabilities: [{ id: 'compare', name: '比对数据记录', kind: 'read' }]
  },
  ...Object.values(flows),
  ...reserve('inbox', '消息渠道', [
    ['webhook', 'Webhook', '接收第三方服务回调'],
    ['im', '即时消息', '汇集多渠道即时消息'],
    ['calendar', '会议日历', '查找会议和邀请'],
    ['mailbox', '共享邮箱', '区分团队来件与个人来件']
  ]),
  ...reserve('inbox', '通知管理', [
    ['digest', '每日简报', '汇总当日重要通知'],
    ['duty', '值班通知', '按值班表筛选提醒'],
    ['pending', '待回复', '汇总尚未处理的提及'],
    ['receipt', '回执追踪', '核对消息送达情况']
  ]),
  ...reserve('insight', '理解请求', [
    ['intent', '意图识别', '区分查询、审批和执行请求'],
    ['entities', '参数提取', '识别版本号、环境和工单号'],
    ['priority', '优先级', '归纳请求紧急程度'],
    ['similar', '相似事件', '比较近期相似请求']
  ]),
  ...reserve('insight', '辅助决策', [
    ['planner', '计划生成', '拟定步骤与核验条件'],
    ['risk', '变更评估', '列出变更影响和未知项'],
    ['summary', '会话摘要', '整理跨频道的上下文'],
    ['postmortem', '故障复盘', '整理时间线与改进项']
  ]),
  ...reserve('library', '文档索引', [
    ['sharepoint', 'SharePoint', '按文档权限检索团队资料'],
    ['wiki', '项目 Wiki', '查询项目知识页'],
    ['api-docs', '接口文档', '按路径查询接口约定'],
    ['runbooks', '运维手册', '检索值班处置流程']
  ]),
  ...reserve('library', '项目目录', [
    ['services', '服务目录', '查询服务及其归属'],
    ['owners', '负责人', '查找应用负责人'],
    ['policies', '变更规范', '查找对应环境的发布制度'],
    ['decisions', '决策记录', '查阅技术决策背景']
  ]),
  ...reserve('engineering', '代码协作', [
    ['gitlab', 'GitLab', '查看合并请求与提交'],
    ['diff', '变更对比', '比对两个制品的代码变化'],
    ['review', '审查清单', '整理未解决的审查项'],
    ['branch', '分支状态', '查看分支与主线的差异']
  ]),
  ...reserve('engineering', '交付跟踪', [
    ['jenkins', 'Jenkins', '查看构建进度与结果'],
    ['artifacts', '制品库', '按版本定位构建产物'],
    ['sprint', '迭代看板', '汇总迭代工单进度'],
    ['dependencies', '依赖清单', '列出服务依赖版本']
  ]),
  ...reserve('observe', '可观测性', [
    ['grafana', 'Grafana', '定位应用监控面板'],
    ['prometheus', 'Prometheus', '查看核心时间序列'],
    ['traces', '链路追踪', '串联跨服务调用'],
    ['loki', 'Loki', '按标签查找容器日志']
  ]),
  ...reserve('observe', '告警管理', [
    ['alerts', '告警聚合', '按服务聚合同类告警'],
    ['error-rate', '错误率', '比较发布前后的错误率'],
    ['latency', '延迟分析', '查看响应时间分位数'],
    ['slo', 'SLO 报告', '汇总可用性与目标差异']
  ]),
  ...reserve('platform', '集群资源', [
    ['kubernetes', 'Kubernetes', '查询集群资源状态'],
    ['pods', 'Pod 状态', '查看副本就绪情况'],
    ['quota', '资源配额', '查看项目配额与用量'],
    ['routes', '路由状态', '核对服务路由目标'],
    ['volumes', '存储卷', '检查存储卷容量']
  ]),
  ...reserve('platform', '应用运维', [
    ['images', '镜像仓库', '查询镜像与版本摘要'],
    ['helm', 'Helm', '查看应用发布记录'],
    ['scaling', '弹性伸缩', '查看副本伸缩历史'],
    ['events', '集群事件', '查询应用相关事件']
  ]),
  ...reserve('batch', '作业调度', [
    ['control-m', 'Control-M', '查询作业日历'],
    ['airflow', 'Airflow', '查询流程依赖与历史状态'],
    ['cron', '定时计划', '查看下次调度时间'],
    ['job-queue', '作业队列', '查找阻塞中的作业']
  ]),
  ...reserve('batch', '业务批次', [
    ['month-end', '月度汇总', '核对月末批次前置条件'],
    ['backfill', '历史补数', '整理待补数据日期'],
    ['file-check', '到件检查', '检查批次输入文件完整性'],
    ['rerun', '批次补跑', '准备失败批次补跑申请']
  ]),
  ...reserve('release', '发布申请', [
    ['change', '变更工单', '查询发布申请状态'],
    ['windows', '发布窗口', '匹配允许的变更时间'],
    ['manifest', '发布清单', '对照制品、配置和环境'],
    ['signoff', '会签进度', '查询各方确认情况']
  ]),
  ...reserve('release', '业务流程/自定义部署', [
    ['order-deploy', '订单部署', '订单服务分阶段发布'],
    ['report-deploy', '报表部署', '报表服务与模板同步'],
    ['canary', '灰度发布', '按流量阶段跟踪验收指标'],
    ['rollback', '版本回退', '准备回退版本与验证项'],
    ['release-notes', '发布公告', '根据变更记录整理通知草稿']
  ]),
  ...reserve('quality', '功能验证', [
    ['regression', '回归测试', '读取回归套件结果'],
    ['api-test', '接口测试', '检查接口用例结果'],
    ['playwright', 'Playwright', '查看浏览器用例报告'],
    ['contract', '契约测试', '比较上下游接口约定'],
    ['fixtures', '测试数据', '查询测试数据集版本']
  ]),
  ...reserve('quality', '质量报告', [
    ['coverage', '覆盖率', '查询变更覆盖率'],
    ['sonar', 'SonarQube', '查看代码质量门禁结果'],
    ['load-test', '性能报告', '比较压测与历史基线'],
    ['acceptance', '验收报告', '整理用例和缺陷结论']
  ]),
  ...reserve('data', '数据来源', [
    ['oracle', 'Oracle', '查看数据字典'],
    ['postgres', 'PostgreSQL', '查询表结构元数据'],
    ['redis', 'Redis', '汇总缓存指标'],
    ['kafka', 'Kafka', '查看消息积压量'],
    ['warehouse', '数据仓库', '检索已授权的数据集']
  ]),
  ...reserve('data', '数据治理', [
    ['lineage', '数据血缘', '追踪数据上下游关系'],
    ['freshness', '数据时效', '核验分区更新时间'],
    ['consistency', '一致性', '比较跨系统的汇总结果'],
    ['data-report', '数据报表', '整理脱敏后的统计报表']
  ])
]
