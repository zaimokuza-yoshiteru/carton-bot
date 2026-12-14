import type { Connector } from '../core/catalog'
import { workflows } from './workflows'

// Display data for the simulator. These entries do not register executable tools.
export const simulatedConnectors: Connector[] = [
  {
    id: 'teams',
    name: 'Teams',
    role: 'inbox',
    description: '接收提及，关联会话并引用原消息回复。',
    capabilities: [
      { id: 'mentions', name: '采集 @ 消息', kind: 'collector', intervalSeconds: 5 },
      { id: 'thread', name: '读取会话上下文', kind: 'read' },
      { id: 'reply', name: '引用回复', kind: 'reply', role: 'feedback' }
    ]
  },
  {
    id: 'outlook',
    name: 'Outlook',
    role: 'inbox',
    description: '读取新邮件及同一主题的往来记录。',
    capabilities: [
      { id: 'inbox', name: '采集收件箱', kind: 'collector', intervalSeconds: 30 },
      { id: 'thread', name: '读取邮件往来', kind: 'read' }
    ]
  },
  {
    id: 'jira',
    name: 'Jira',
    role: 'engineering',
    description: '识别新分配的问题，关联项目资料。',
    capabilities: [
      { id: 'assigned', name: '采集指派事件', kind: 'collector', intervalSeconds: 60 },
      { id: 'issue', name: '读取问题', kind: 'read' }
    ]
  },
  {
    id: 'devin',
    name: 'Devin CLI',
    role: 'insight',
    description: '推理适配器占位。模拟器返回固定分析结果，未启动 CLI。',
    capabilities: [
      { id: 'classify', name: '分析请求', kind: 'analysis' },
      { id: 'summarize', name: '整理摘要', kind: 'analysis' }
    ]
  },
  {
    id: 'bitbucket',
    name: 'Bitbucket',
    role: 'engineering',
    description: '读取 PR、检查提交版本、模拟批准并回读结果。',
    capabilities: [
      { id: 'pr', name: '读取 PR 变更', kind: 'read' },
      { id: 'approve', name: '确认后批准', kind: 'approval' },
      { id: 'verify', name: '核验审批状态', kind: 'read' }
    ]
  },
  {
    id: 'confluence',
    name: 'Confluence',
    role: 'library',
    description: '按权限检索项目规范和关联文档。',
    capabilities: [{ id: 'search', name: '检索文档', kind: 'read' }]
  },
  {
    id: 'memory',
    name: '知识库',
    role: 'library',
    planned: true,
    description: 'Phase 3 · 可追溯的项目文档检索与知识引用。',
    capabilities: []
  },
  {
    id: 'skills',
    name: 'Skills',
    role: 'insight',
    planned: true,
    description: 'Phase 4 · 离线复盘，候选经验经回测和人工审核后发布。',
    capabilities: []
  },
  ...workflows
]
