import { workflows, type Workflow } from './workflows'

export type Capability = {
  id: string
  name: string
  kind: 'collector' | 'read' | 'analysis' | 'approval' | 'reply' | 'local'
  stage?: number
  intervalSeconds?: number
}

export const defaults = {
  inbox: { title: '消息收发', tone: '#428367', slot: 0 },
  insight: { title: '智能分析', tone: '#8964ae', slot: 1 },
  library: { title: '资料检索', tone: '#bc702d', slot: 2 },
  engineering: { title: '研发协作', tone: '#4679b6', slot: 3 },
  observe: { title: '日志监控', tone: '#ba5d58', slot: 4 },
  platform: { title: '容器平台', tone: '#268581', slot: 5 },
  batch: { title: '批量作业', tone: '#9b7616', slot: 6 },
  release: { title: '发布流程', tone: '#b95536', slot: 7 },
  quality: { title: '测试验证', tone: '#68833d', slot: 8 },
  data: { title: '数据服务', tone: '#6570ab', slot: 9 }
}

export type Role = keyof typeof defaults | `custom_${string}`
export const presets = Object.values(defaults)
type RoleProfile = { title: string; slot: number; tone: string }
export let roles: Record<Role, RoleProfile> = { ...defaults }
export let roleIds = Object.keys(roles) as Role[]

export type Connector = {
  id: string
  name: string
  icon?: string
  description: string
  role?: Role
  group?: string[]
  observed?: boolean
  planned?: boolean
  workflow?: Workflow
  capabilities: Capability[]
}

export function defineConnector(spec: Connector): Connector {
  return spec
}

const original: Connector[] = [
  defineConnector({
    id: 'teams',
    name: 'Teams',
    role: 'inbox',
    description: '接收提及，关联会话并引用原消息回复。',
    capabilities: [
      { id: 'mentions', name: '采集 @ 消息', kind: 'collector', intervalSeconds: 5 },
      { id: 'thread', name: '读取会话上下文', kind: 'read' },
      { id: 'reply', name: '引用回复', kind: 'reply' }
    ]
  }),
  defineConnector({
    id: 'outlook',
    name: 'Outlook',
    role: 'inbox',
    description: '读取新邮件及同一主题的往来记录。',
    capabilities: [
      { id: 'inbox', name: '采集收件箱', kind: 'collector', intervalSeconds: 30 },
      { id: 'thread', name: '读取邮件往来', kind: 'read' }
    ]
  }),
  defineConnector({
    id: 'jira',
    name: 'Jira',
    role: 'engineering',
    description: '识别新分配的问题，关联项目资料。',
    capabilities: [
      { id: 'assigned', name: '采集指派事件', kind: 'collector', intervalSeconds: 60 },
      { id: 'issue', name: '读取问题', kind: 'read' }
    ]
  }),
  defineConnector({
    id: 'devin',
    name: 'Devin CLI',
    role: 'insight',
    description: '推理适配器占位。模拟器返回固定分析结果，未启动 CLI。',
    capabilities: [
      { id: 'classify', name: '分析请求', kind: 'analysis' },
      { id: 'summarize', name: '整理摘要', kind: 'analysis' }
    ]
  }),
  defineConnector({
    id: 'bitbucket',
    name: 'Bitbucket',
    role: 'engineering',
    description: '读取 PR、检查提交版本、模拟批准并回读结果。',
    capabilities: [
      { id: 'pr', name: '读取 PR 变更', kind: 'read' },
      { id: 'approve', name: '确认后批准', kind: 'approval' },
      { id: 'verify', name: '核验审批状态', kind: 'read' }
    ]
  }),
  defineConnector({
    id: 'confluence',
    name: 'Confluence',
    role: 'library',
    description: '按权限检索项目规范和关联文档。',
    capabilities: [{ id: 'search', name: '检索文档', kind: 'read' }]
  }),
  defineConnector({
    id: 'memory',
    name: '知识库',
    role: 'library',
    planned: true,
    description: 'Phase 3 · 可追溯的项目文档检索与知识引用。',
    capabilities: []
  }),
  defineConnector({
    id: 'skills',
    name: 'Skills',
    role: 'insight',
    planned: true,
    description: 'Phase 4 · 离线复盘，候选经验经回测和人工审核后发布。',
    capabilities: []
  }),
  ...workflows
]

export const hub = defineConnector({
  id: 'bot',
  name: 'Carton Bot',
  description: '编排任务、收集确认并保存结果。',
  capabilities: [
    { id: 'confirm', name: '等待人工确认', kind: 'local' },
    { id: 'result', name: '保存本地结果', kind: 'local' },
    { id: 'draft', name: '生成候选经验', kind: 'local' }
  ]
})

export function makeCatalog(specs: Connector[]) {
  const registry = new Map<string, { connector: Connector; capability: Capability }>()
  const ids = new Set<string>()
  const valid = /^[a-z][a-z0-9_-]*$/
  for (const connector of specs) {
    if (ids.has(connector.id) || !valid.test(connector.id)) throw Error('无效或重复的节点：' + connector.id)
    ids.add(connector.id)
    for (const capability of connector.capabilities) {
      const key = connector.id + '.' + capability.id
      if (registry.has(key) || !valid.test(capability.id)) throw Error('无效或重复的能力：' + key)
      registry.set(key, { connector, capability })
    }
  }
  return registry
}

let baselineTools = original
let allowPlaceholders = true
export let connectors = original
export const catalog = makeCatalog([hub, ...original])
export const roleOf = (tool: Connector): Role => tool.role ?? 'engineering'
export let roleByNode = new Map(connectors.map((tool) => [tool.id, roleOf(tool)]))
export let names = new Map([hub, ...connectors].map((item) => [item.id, item.name]))
export const stages = [
  '消息采集',
  '上下文',
  '智能分析',
  '策略确认',
  '工具执行',
  '结果核验',
  '反馈归档'
] as const
export const toolsFor = (role: Role) => connectors.filter((tool) => roleOf(tool) === role)
export let matrixColumns = Math.max(...roleIds.map((role) => toolsFor(role).length))

export type ToolEntry = Pick<Connector, 'id' | 'name' | 'description'>
export type Kit = { id: string; name: string; tools: ToolEntry[] }
export type Group = { id: Role; title: string; slot: number; kits: Kit[] }

export const fixedTools = new Set(original.filter((tool) => !tool.planned).map((tool) => tool.id))

export function defaultGroups(): Group[] {
  return (Object.keys(defaults) as (keyof typeof defaults)[]).map((id) => {
    const kitMap = new Map<string, Kit>()
    const { title, slot } = defaults[id]
    for (const tool of baselineTools.filter((item) => roleOf(item) === id)) {
      const name = tool.group?.join('/') ?? '常用工具'
      if (!kitMap.has(name)) kitMap.set(name, { name, id: id + '_' + kitMap.size, tools: [] })
      kitMap.get(name)!.tools.push({ id: tool.id, name: tool.name, description: tool.description })
    }
    return { id, title, slot, kits: [...kitMap.values()] }
  })
}

function checkedName(raw: string, used: Set<string>, kind: string) {
  const name = raw.trim()
  if (!name) throw Error('请填写' + kind + '名称')
  if (used.has(name.toLowerCase())) throw Error(kind + '名称重复，请修改「' + name + '」')
  used.add(name.toLowerCase())
  return name
}

export function buildWorkspace(input: Group[]) {
  const groups = input.map(({ id, title, slot, kits }) => ({
    id,
    title,
    slot,
    kits: kits.map((kit) => ({
      id: kit.id,
      name: kit.name,
      tools: kit.tools.map(({ id, name, description }) => ({ id, name, description }))
    }))
  }))
  const profiles = {} as Record<Role, RoleProfile>
  const entries: Connector[] = []
  const groupNames = new Set<string>()
  const baseline = new Map(baselineTools.map((item) => [item.id, item]))
  for (const group of groups) {
    if (
      (!Object.hasOwn(defaults, group.id) && !/^custom_[a-z0-9-]+$/.test(group.id)) ||
      profiles[group.id] ||
      !Number.isInteger(group.slot) ||
      !presets[group.slot]
    )
      throw Error('无效的分组或形象')
    group.title = checkedName(group.title, groupNames, '分组')
    profiles[group.id] = { title: group.title, slot: group.slot, tone: presets[group.slot].tone }
    const kitNames = new Set<string>()
    const kitKeys = new Set<string>()
    const tools = new Set<string>()
    for (const kit of group.kits) {
      if (typeof kit.id !== 'string' || !/^[a-z0-9_-]+$/.test(kit.id) || kitKeys.has(kit.id))
        throw Error('分组内的工具包 ID 必须唯一')
      kitKeys.add(kit.id)
      kit.name = checkedName(
        kit.name
          .split('/')
          .map((part) => part.trim())
          .filter(Boolean)
          .join('/'),
        kitNames,
        '工具包'
      )
      for (const entry of kit.tools) {
        entry.name = checkedName(entry.name, tools, '组内工具')
        entry.description = entry.description.trim()
        const base = baseline.get(entry.id)
        if (base && roleOf(base) !== group.id) throw Error('内置工具不能跨分组移动')
        if (!base && !/^local_[a-z0-9-]+$/.test(entry.id)) throw Error('无效的自定义工具')
        if (!base && !allowPlaceholders) throw Error('示例模板已关闭，请先在注册表或执行器中定义工具')
        entries.push({
          ...(base ?? { planned: true, capabilities: [] }),
          id: entry.id,
          name: entry.name,
          description: entry.description || '自定义工具，待绑定操作。',
          role: group.id,
          group: kit.name === '常用工具' ? undefined : kit.name.split('/')
        })
      }
    }
  }
  if (Object.keys(defaults).some((id) => !Object.hasOwn(profiles, id))) throw Error('缺少内置分组')
  if ([...fixedTools].some((id) => !entries.some((tool) => tool.id === id)))
    throw Error('已绑定操作的工具不能删除')
  makeCatalog([hub, ...entries])
  return { groups, profiles, entries }
}

export function installWorkspace(workspace: ReturnType<typeof buildWorkspace>) {
  roles = workspace.profiles
  roleIds = workspace.groups.map((item) => item.id)
  connectors = workspace.entries
  roleByNode = new Map(connectors.map((tool) => [tool.id, roleOf(tool)]))
  names = new Map([hub, ...connectors].map((tool) => [tool.id, tool.name]))
  matrixColumns = Math.max(...roleIds.map((role) => toolsFor(role).length))
}
export type Registration = {
  id: string
  name: string
  role: Role
  group?: string
  actions: [string, string, number][]
}

export function registerObservers(registrations: Registration[], template = false) {
  const known = new Set(registrations.map((tool) => tool.id))
  const observed = registrations.map(
    ({ id, name, role, group, actions }): Connector => ({
      id,
      name,
      role,
      observed: true,
      group: group?.split('/'),
      description: '此处展示已注册的操作。可通过对话调用的能力由执行器单独授权。',
      capabilities: actions.map(([id, name, stage]) => ({ id, name, stage, kind: 'local' }))
    })
  )
  const rest = original
    .filter(
      (tool) =>
        !known.has(tool.id) &&
        !observed.some(
          (item) =>
            item.role === tool.role && item.name.trim().toLowerCase() === tool.name.trim().toLowerCase()
        )
    )
    .map((tool) => ({
      ...tool,
      planned: true,
      workflow: undefined,
      capabilities: [],
      description: '预留工具，可在本机服务的注册表中声明操作。'
    }))
  makeCatalog([hub, ...observed])
  baselineTools = template ? [...observed, ...rest] : observed
  allowPlaceholders = template
  fixedTools.clear()
  for (const id of known) fixedTools.add(id)
}
