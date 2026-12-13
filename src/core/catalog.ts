import type { ActionDisplay, ToolDisplay, RegisteredTool } from '../../executor/display'
import { locale, messages, type Locale } from '../i18n'
import zh from '../locales/zh/core'
import en from '../locales/en/core'
import { exampleText } from './examples'
import { workflows, type Workflow } from './workflows'

const t = messages(zh, en)
const labels = { zh, en }

export type Capability = {
  role?: Role
  display?: ActionDisplay
  id: string
  name: string
  kind: 'collector' | 'read' | 'analysis' | 'approval' | 'reply' | 'local'
  stage?: number
  intervalSeconds?: number
}

export const defaults = {
  inbox: { title: zh.inbox, tone: '#428367', slot: 0 },
  insight: { title: zh.insight, tone: '#8964ae', slot: 1 },
  library: { title: zh.library, tone: '#bc702d', slot: 2 },
  engineering: { title: zh.engineering, tone: '#4679b6', slot: 3 },
  observe: { title: zh.observe, tone: '#ba5d58', slot: 4 },
  platform: { title: zh.platform, tone: '#268581', slot: 5 },
  batch: { title: zh.batch, tone: '#9b7616', slot: 6 },
  release: { title: zh.release, tone: '#b95536', slot: 7 },
  quality: { title: zh.quality, tone: '#68833d', slot: 8 },
  data: { title: zh.data, tone: '#6570ab', slot: 9 },
  feedback: { title: zh.feedback, tone: '#008783', slot: 0 }
}

export type Role = keyof typeof defaults | `custom_${string}`
export const presets = Object.values(defaults).slice(0, 10)
type RoleProfile = { title: string; slot: number; tone: string }
export let roles: Record<Role, RoleProfile> = { ...defaults }
export let roleIds = Object.keys(roles) as Role[]

export type Connector = {
  // Only secondary views have a toolId. Events and commands always use the registered tool ID.
  toolId?: string
  kitId?: string
  display?: ToolDisplay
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
      { id: 'reply', name: '引用回复', kind: 'reply', role: 'feedback' }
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
    if (ids.has(connector.id) || !valid.test(connector.id)) throw Error(t('badNode', { id: connector.id }))
    ids.add(connector.id)
    for (const capability of connector.capabilities) {
      const key = connector.id + '.' + capability.id
      if (registry.has(key) || !valid.test(capability.id)) throw Error(t('badCapability', { id: key }))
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
function stageNames() {
  const words = labels[locale()]
  return [words.stage0, words.stage1, words.stage2, words.stage3, words.stage4, words.stage5, words.stage6]
}
export let stages = stageNames()
const nodesByOperation = new Map<string, string>()
export const actionTitles = new Map<string, string>()
export function nodeFor(event: { op: string; nodeId: string }) {
  return nodesByOperation.get(event.op) ?? event.nodeId
}
export function toolCount(entries: Connector[]) {
  return new Set(entries.map((tool) => tool.toolId ?? tool.id)).size
}

export const toolsFor = (role: Role) => connectors.filter((tool) => roleOf(tool) === role)
export let matrixColumns = Math.max(...roleIds.map((role) => toolsFor(role).length))

// Explicit edits remain local even when they match another language's default.
type Named = { customName?: boolean }
export type ToolEntry = Named &
  Pick<Connector, 'id' | 'name' | 'description'> & { customDescription?: boolean }
export type Kit = Named & { id: string; name: string; tools: ToolEntry[] }
export type Group = Named & { id: Role; title: string; slot: number; kits: Kit[] }

export const fixedTools = new Set(original.filter((tool) => !tool.planned).map((tool) => tool.id))

// The kit identity comes from the original path. A label cannot regroup tools.
// Conflicting translations fall back to distinct original paths in this role.
function kitLabels(lang: Locale) {
  const result = new Map<string, string>()
  for (const role of Object.keys(defaults)) {
    const kits = new Map<string, { base: string; titles: Set<string>; ids: string[] }>()
    for (const tool of baselineTools) {
      if (roleOf(tool) !== role) continue
      const path = tool.group?.join('/') ?? tool.display?.zh?.group ?? tool.display?.en?.group ?? zh.common
      const base = path
        .split('/')
        .map((part) => part.trim())
        .join('/')
      const key = base.toLowerCase()
      const kit = kits.get(key) ?? { base, titles: new Set<string>(), ids: [] as string[] }
      const label = tool.display?.[lang]?.group
      if (label)
        kit.titles.add(
          label
            .split('/')
            .map((part) => part.trim())
            .join('/')
        )
      else if (!tool.group && !tool.display?.zh?.group && !tool.display?.en?.group)
        kit.titles.add(labels[lang].common)
      else if (!tool.observed && tool.group)
        kit.titles.add(tool.group.map((part) => exampleText(part, lang)).join('/'))
      kit.ids.push(tool.id)
      kits.set(key, kit)
    }
    const paths = [...kits.values()].map((kit) => ({
      ...kit,
      title: kit.titles.size === 1 ? [...kit.titles][0] : kit.base
    }))
    const collisions = new Set(paths.map((path) => path.title.toLowerCase())).size !== paths.length
    for (const path of paths) for (const id of path.ids) result.set(id, collisions ? path.base : path.title)
  }
  return result
}
function textFor(tool: Connector, lang: Locale) {
  const override = tool.display?.[lang]
  return {
    name: (override?.name ?? (tool.observed ? tool.name : exampleText(tool.name, lang))).trim(),
    description: (
      override?.description ??
      (tool.observed
        ? labels[lang].registered
        : tool.description === zh.reserved
          ? labels[lang].reserved
          : exampleText(tool.description, lang))
    ).trim()
  }
}

// Only translate defaults still owned by the registry. Custom labels stay untouched.
export function translateGroups(groups: Group[], from: Locale, to: Locale): Group[] {
  if (from === to) return groups
  const tools = new Map(baselineTools.map((tool) => [tool.id, tool]))
  // Match the original kit by ID, even when it is empty or its tools have moved.
  const source = defaultGroups(from)
  const target = defaultGroups(to)
  return groups.map((group) => {
    const before = source.find((item) => item.id === group.id)
    const after = target.find((item) => item.id === group.id)
    const title =
      !group.customName && before && after && group.title === before.title ? after.title : group.title
    const kits = group.kits.map((kit) => {
      const oldKit = before?.kits.find((item) => item.id === kit.id)
      const nextKit = after?.kits.find((item) => item.id === kit.id)
      const name = !kit.customName && oldKit && nextKit && kit.name === oldKit.name ? nextKit.name : kit.name
      const entries = kit.tools.map((entry) => {
        const tool = tools.get(entry.id)
        if (!tool) return entry
        const old = textFor(tool, from)
        const next = textFor(tool, to)
        return {
          ...entry,
          name: !entry.customName && entry.name === old.name ? next.name : entry.name,
          description:
            !entry.customDescription && entry.description === old.description
              ? next.description
              : entry.description
        }
      })
      return { ...kit, name, tools: entries }
    })
    return { ...group, title, kits }
  })
}

export function defaultGroups(lang = locale()): Group[] {
  const names = kitLabels(lang)
  return (Object.keys(defaults) as (keyof typeof defaults)[]).map((id) => {
    const kitMap = new Map<string, Kit>()
    const { slot } = defaults[id]
    const title = labels[lang][id]
    for (const tool of baselineTools.filter((item) => roleOf(item) === id)) {
      const { name: toolName, description } = textFor(tool, lang)
      const name = names.get(tool.id)!
      if (!kitMap.has(name)) kitMap.set(name, { name, id: id + '_' + kitMap.size, tools: [] })
      kitMap.get(name)!.tools.push({ id: tool.id, name: toolName, description })
    }
    return { id, title, slot, kits: [...kitMap.values()] }
  })
}

function checkedName(raw: string, used: Set<string>, kind: string) {
  const name = raw.trim()
  if (!name) throw Error(t('empty', { kind }))
  if (used.has(name.toLowerCase())) throw Error(t('duplicate', { kind, name }))
  used.add(name.toLowerCase())
  return name
}

export function buildWorkspace(input: Group[]) {
  const groups = input.map(({ id, title, slot, kits, customName }) => ({
    ...(customName === true && { customName }),
    id,
    title,
    slot,
    kits: kits.map((kit) => ({
      id: kit.id,
      name: kit.name,
      ...(kit.customName === true && { customName: true }),
      tools: kit.tools.map(({ id, name, description, customName, customDescription }) => ({
        id,
        name,
        description,
        ...(customName === true && { customName }),
        ...(customDescription === true && { customDescription })
      }))
    }))
  }))
  // Older exports predate the feedback role.
  if (!groups.some((g) => g.id === 'feedback'))
    groups.push({ id: 'feedback', title: t('feedback'), slot: defaults.feedback.slot, kits: [] })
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
      throw Error(t('invalidGroup'))
    group.title = checkedName(group.title, groupNames, t('group'))
    profiles[group.id] = {
      title: group.title,
      slot: group.slot,
      tone:
        group.id === 'feedback' && group.slot === defaults.feedback.slot
          ? defaults.feedback.tone
          : presets[group.slot].tone
    }
    const kitNames = new Set<string>()
    const kitKeys = new Set<string>()
    const tools = new Set<string>()
    for (const kit of group.kits) {
      if (typeof kit.id !== 'string' || !/^[a-z0-9_-]+$/.test(kit.id) || kitKeys.has(kit.id))
        throw Error(t('duplicateKit'))
      kitKeys.add(kit.id)
      kit.name = checkedName(
        kit.name
          .split('/')
          .map((part) => part.trim())
          .filter(Boolean)
          .join('/'),
        kitNames,
        t('kit')
      )
      for (const entry of kit.tools) {
        entry.name = checkedName(entry.name, tools, t('tool'))
        entry.description = entry.description.trim()
        const base = baseline.get(entry.id)
        if (base && roleOf(base) !== group.id) throw Error(t('locked'))
        if (!base && !/^local_[a-z0-9-]+$/.test(entry.id)) throw Error(t('badTool'))
        if (!base && !allowPlaceholders) throw Error(t('noTemplate'))
        entries.push({
          ...(base ?? { planned: true, capabilities: [] }),
          id: entry.id,
          name: entry.name,
          description: entry.description || t('placeholder'),
          role: group.id,
          kitId: group.id + ':' + kit.id,
          group: kit.name === t('common') ? undefined : kit.name.split('/')
        })
      }
    }
  }
  if (Object.keys(defaults).some((id) => !Object.hasOwn(profiles, id))) throw Error(t('missingGroup'))
  if ([...fixedTools].some((id) => !entries.some((tool) => tool.id === id))) throw Error(t('bound'))
  makeCatalog([hub, ...entries])
  const views = projectTools(entries)
  return { groups, profiles, entries, views }
}

// A view groups only this role's actions. Never register it as another executable tool.
function projectTools(entries: Connector[]) {
  const used = new Map<Role, Set<string>>()
  const views: Connector[] = []
  for (const tool of entries) {
    const primary = roleOf(tool)
    const buckets = new Map<Role, Capability[]>()
    if (!tool.capabilities.length) buckets.set(primary, [])
    for (const cap of tool.capabilities) {
      const role = cap.role ?? primary
      const bucket = buckets.get(role) ?? []
      bucket.push({
        ...cap,
        name: cap.display?.[locale()] ?? (tool.observed ? cap.name : exampleText(cap.name, locale()))
      })
      buckets.set(role, bucket)
    }
    for (const [role, capabilities] of buckets) {
      const names = used.get(role) ?? new Set<string>()
      checkedName(tool.name, names, t('tool'))
      used.set(role, names)
      const alias = role === primary ? {} : { id: tool.id + '@' + role, toolId: tool.id }
      views.push({ ...tool, ...alias, role, capabilities })
    }
  }
  return views
}

export function validateGroupChanges(input: Group[]) {
  const workspace = buildWorkspace(input)
  buildWorkspace(translateGroups(workspace.groups, locale(), locale() === 'zh' ? 'en' : 'zh'))
  return workspace
}

export function installWorkspace(workspace: ReturnType<typeof buildWorkspace>) {
  roles = workspace.profiles
  roleIds = workspace.groups.map((item) => item.id)
  stages = stageNames()
  connectors = workspace.views
  nodesByOperation.clear()
  actionTitles.clear()
  for (const tool of connectors)
    for (const cap of tool.capabilities) {
      const op = (tool.toolId ?? tool.id) + '.' + cap.id
      nodesByOperation.set(op, tool.id)
      actionTitles.set(op, cap.name)
    }
  roleByNode = new Map(connectors.map((tool) => [tool.id, roleOf(tool)]))
  names = new Map([hub, ...workspace.entries, ...connectors].map((tool) => [tool.id, tool.name]))
  matrixColumns = Math.max(...roleIds.map((role) => toolsFor(role).length))
}
export type Registration = RegisteredTool<Role>

export function registerObservers(registrations: Registration[], template = false) {
  const known = new Set(registrations.map((tool) => tool.id))
  const observed = registrations.map(
    ({ id, name, role, group, actions, display }): Connector => ({
      display,
      id,
      name,
      role,
      observed: true,
      group: group?.split('/'),
      description: zh.registered,
      capabilities: actions.map(([id, name, stage, options]) => ({
        id,
        name,
        stage,
        kind: 'local',
        ...options
      }))
    })
  )
  const rest = original
    .filter(
      (tool) =>
        !known.has(tool.id) &&
        !observed.some(
          (item) =>
            (item.role === tool.role || item.capabilities.some((cap) => cap.role === tool.role)) &&
            (['zh', 'en'] as const).some(
              (lang) =>
                textFor(item, lang).name.trim().toLowerCase() ===
                textFor(tool, lang).name.trim().toLowerCase()
            )
        )
    )
    .map((tool) => ({
      ...tool,
      planned: true,
      workflow: undefined,
      capabilities: [],
      description: zh.reserved
    }))
  makeCatalog([hub, ...observed])
  baselineTools = template ? [...observed, ...rest] : observed
  allowPlaceholders = template
  fixedTools.clear()
  for (const id of known) fixedTools.add(id)
}
